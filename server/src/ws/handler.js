import { ACTION, EVENT, CONFIG, ERROR_CODE } from '../../../shared/protocol.js';
import { computeBotMove, chooseBotColor, chooseBotSwapTarget } from '../game/bot.js';
import { eventsFor } from '../game/visibility.js';
import { turnDelayMs } from '../game/state.js';

// 봇이 수를 두기 전 딜레이(ms) — "AI가 두는 게 보이게" + 봇 연쇄 턴 텀
const BOT_MIN_DELAY = 800;
const BOT_MAX_DELAY = 1500;
function botDelay() {
  return BOT_MIN_DELAY + Math.floor(Math.random() * (BOT_MAX_DELAY - BOT_MIN_DELAY));
}

// ── 연결 단위 rate limit ────────────────────────────────
// 토큰을 128bit로 올려도 초당 수천 건의 요청 자체가 무료 인스턴스엔 DoS다.
// 토큰 버킷: 평시 초당 MSG_PER_SEC, 순간 버스트는 MSG_BURST까지 허용
// (카드 연타·재연결 직후 몰림은 통과, 자동화 폭주는 차단).
const MSG_PER_SEC        = 20;
const MSG_BURST          = 40;
const RECONNECT_FAIL_MAX = 5;   // 토큰 오답 허용 횟수 → 초과 시 연결 종료

function allowMessage(ws) {
  const now = Date.now();
  if (ws._rlTokens === undefined) { ws._rlTokens = MSG_BURST; ws._rlAt = now; }
  ws._rlTokens = Math.min(MSG_BURST, ws._rlTokens + ((now - ws._rlAt) / 1000) * MSG_PER_SEC);
  ws._rlAt     = now;
  if (ws._rlTokens < 1) return false;
  ws._rlTokens -= 1;
  return true;
}

// 관전자가 보낼 수 있는 액션. 나머지(수 두기, 채팅, 방 만들기 등)는 막는다
const SPECTATOR_ACTIONS = new Set([ACTION.LEAVE_ROOM, ACTION.PING]);
const ROOM_CODE_RE      = /^[0-9A-F]{6}$/;

/** 이름 정규화 — 공백 축약 + 길이 제한. 초과분은 거절 대신 잘라서 수용. */
function cleanName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, CONFIG.NAME_MAX_LEN);
}

export function handleMessage(ws, rawData, rooms, clients) {
  if (!allowMessage(ws))
    return send(ws, EVENT.ERROR, { code: ERROR_CODE.RATE_LIMITED, message: '요청이 너무 많습니다' });

  let msg;
  try { msg = JSON.parse(rawData); }
  catch { return send(ws, EVENT.ERROR, { message: '잘못된 JSON' }); }
  const { action } = msg;
  const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
  if (clients.get(ws)?.spectator && !SPECTATOR_ACTIONS.has(action))
    return send(ws, EVENT.ERROR, { code: ERROR_CODE.SPECTATOR_READ_ONLY, message: '관전 중에는 할 수 없습니다' });
  switch (action) {
    case ACTION.CREATE_ROOM:  return onCreateRoom(ws, payload, rooms, clients);
    case ACTION.JOIN_ROOM:    return onJoinRoom(ws, payload, rooms, clients);
    case ACTION.START_GAME:   return onStartGame(ws, payload, rooms, clients);
    case ACTION.PLAY_CARD:    return onPlayCard(ws, payload, rooms, clients);
    case ACTION.DRAW_CARD:    return onDrawCard(ws, payload, rooms, clients);
    case ACTION.CHOOSE_COLOR: return onChooseColor(ws, payload, rooms, clients);
    case ACTION.CHOOSE_SWAP:  return onChooseSwap(ws, payload, rooms, clients);
    case ACTION.LEAVE_ROOM:   return onLeave(ws, rooms, clients);
    case ACTION.RECONNECT:    return onReconnect(ws, payload, rooms, clients);
    case ACTION.SPECTATE:     return onSpectate(ws, payload, rooms, clients);
    case ACTION.CHAT:         return onChat(ws, payload, rooms, clients);
    case ACTION.PING:         return send(ws, EVENT.PONG, {});
    default: send(ws, EVENT.ERROR, { message: `알 수 없는 액션: ${action}` });
  }
}

function onCreateRoom(ws, payload, rooms, clients) {
  const { maxPlayers = CONFIG.DEFAULT_PLAYERS, solo = false, botCount = 0 } = payload;
  const playerName = cleanName(payload.playerName);
  if (!playerName) return send(ws, EVENT.ERROR, { code: ERROR_CODE.INVALID_NAME, message: '이름을 입력해주세요' });

  // 받은 코드로 이미 누가 방을 만들었다 (worker 와 같은 응답)
  if (ws.roomCode && rooms.get(ws.roomCode))
    return send(ws, EVENT.ERROR, { code: ERROR_CODE.GAME_ALREADY_STARTED, message: '이미 사용 중인 방 코드입니다' });

  // ── 혼자 하기(AI 봇) ─────────────────────────────────────
  if (solo) return onCreateSolo(ws, playerName, botCount, rooms, clients);

  const playerId = genId();
  const room     = rooms.create(playerId, playerName, maxPlayers, ws.roomCode);
  const player   = room.playerById(playerId);
  clients.set(ws, { playerId, roomId: room.id });
  send(ws, EVENT.ROOM_CREATED, { roomId: room.id, playerId, token: player.token, isHost: true, players: room.players.map(lobbyPlayer), maxPlayers: room.maxPlayers });
}

/**
 * 혼자 하기: 방 생성 → 봇 N명 채움 → 로비 대기 없이 즉시 시작 → GameScreen 진입.
 */
function onCreateSolo(ws, playerName, botCount, rooms, clients) {
  const n     = Math.min(Math.max(Number(botCount) || 1, 1), CONFIG.MAX_PLAYERS - 1);
  const total = n + 1; // 사람 1 + 봇 n
  const playerId = genId();
  const room     = rooms.create(playerId, playerName, total, ws.roomCode);
  for (let i = 1; i <= n; i++) room.addBot(`AI ${i}`);

  const player = room.playerById(playerId);
  clients.set(ws, { playerId, roomId: room.id });
  send(ws, EVENT.ROOM_CREATED, { roomId: room.id, playerId, token: player.token, isHost: true, players: room.players.map(lobbyPlayer), maxPlayers: room.maxPlayers, solo: true });

  const started = room.startGame(playerId);
  if (!started.ok) return send(ws, EVENT.ERROR, { code: started.code, message: started.message });
  broadcastGameStart(room, clients);
  startTurnTimer(room, clients);
  driveBots(room, clients);
}

function onJoinRoom(ws, payload, rooms, clients) {
  const { roomId } = payload;
  const playerName = cleanName(payload.playerName);
  if (!playerName) return send(ws, EVENT.ERROR, { code: ERROR_CODE.INVALID_NAME, message: '이름을 입력해주세요' });
  const room = rooms.get(roomId?.toUpperCase());
  if (!room) return send(ws, EVENT.ERROR, { code: ERROR_CODE.ROOM_NOT_FOUND, message: '방을 찾을 수 없습니다' });
  const playerId = genId();
  const result   = room.join(playerId, playerName);
  if (!result.ok) return send(ws, EVENT.ERROR, { code: result.code });
  clients.set(ws, { playerId, roomId: room.id });
  send(ws, EVENT.ROOM_JOINED, { roomId, playerId, token: result.token, isHost: false, players: room.players.map(lobbyPlayer), maxPlayers: room.maxPlayers });
  broadcastRoom(ws, room, clients, EVENT.ROOM_UPDATED, roomInfo(room, clients));
  broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: 'system', name: '시스템', message: `${playerName}님이 입장했습니다.`, ts: Date.now(), system: true });
}

function onLeave(ws, rooms, clients) {
  const ctx = clients.get(ws);
  clients.delete(ws);
  const room = ctx && rooms.get(ctx.roomId);
  if (room && ctx.spectator) return broadcastRoomAll(room, clients, EVENT.ROOM_UPDATED, roomInfo(room, clients));
  const player = room?.playerById(ctx.playerId);
  if (!player) return;
  // 같은 자리에 붙은 다른 연결(다른 탭 등)도 함께 내보낸다. 남겨 두면 봇이 맡은 자리의 손패를 받고 수까지 둔다
  revokeSeat(room, ctx.playerId, clients, ws, '다른 연결에서 이 자리를 나갔습니다');
  if (!room.leave(ctx.playerId)) {
    // 사람이 다 나갔다. 봇끼리 계속 두지 않게 방을 치운다. 남은 관전자에게는 방이 닫혔다고 알린다
    room.game = null;
    rooms.remove(room.id);   // 턴, 봇, 만료 타이머를 함께 치운다
    for (const [cws, c] of clients) {
      if (c.roomId !== room.id) continue;
      send(cws, EVENT.ERROR, { code: ERROR_CODE.ROOM_CLOSED, message: '사람이 모두 나가 방이 닫혔습니다' });
      clients.delete(cws);
    }
    return;
  }
  broadcastRoomAll(room, clients, EVENT.ROOM_UPDATED, roomInfo(room, clients));
  broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: 'system', name: '시스템', message: `${player.name}님이 나갔습니다.`, ts: Date.now(), system: true });
  driveBots(room, clients);
}

function onStartGame(ws, payload, rooms, clients) {
  const ctx = clients.get(ws);
  if (!ctx) return;
  const room = rooms.get(ctx.roomId);
  if (!room) return;
  const result = room.startGame(ctx.playerId);
  if (!result.ok) return send(ws, EVENT.ERROR, { code: result.code, message: result.message });
  broadcastGameStart(room, clients);
  startTurnTimer(room, clients);
}

/**
 * 수를 둘 수 있는 연결인지. 자리를 나간 사람(gone)은 그 자리가 봇에게 넘어갔으므로 둘 수 없다.
 * 나갈 때와 재접속할 때 같은 자리의 다른 연결을 걷어내지만, 그것이 빠져도 여기서 한 번 더 막는다.
 */
function seatRoom(ws, rooms, clients) {
  const ctx  = clients.get(ws);
  const room = ctx && !ctx.spectator ? rooms.get(ctx.roomId) : null;
  const seat = room?.playerById(ctx.playerId);
  return seat && !seat.gone ? { ctx, room } : {};
}

/**
 * 같은 자리(playerId)에 붙어 있는 다른 연결을 걷어낸다. 걷힌 연결은 더 이상 손패도 받지 않고 수도 못 둔다.
 * 연결을 끊지는 않는다. 끊으면 화면이 재접속을 시도해 두 연결이 서로를 계속 밀어낸다.
 */
function revokeSeat(room, playerId, clients, exceptWs, message) {
  for (const [cws, c] of clients) {
    if (cws === exceptWs || c.spectator || c.roomId !== room.id || c.playerId !== playerId) continue;
    clients.delete(cws);
    send(cws, EVENT.ERROR, { code: ERROR_CODE.SEAT_REVOKED, message });
  }
}

function onPlayCard(ws, payload, rooms, clients) {
  const { ctx, room } = seatRoom(ws, rooms, clients);
  if (!room?.game) return;
  const result = room.game.playCard(ctx.playerId, payload.cardId, payload.chosenColor);
  if (!result.ok) return send(ws, EVENT.ERROR, result.error);
  afterAction(room, clients, result.events, ctx.playerId);
}

function onDrawCard(ws, payload, rooms, clients) {
  const { ctx, room } = seatRoom(ws, rooms, clients);
  if (!room?.game) return;
  const result = room.game.drawCard(ctx.playerId);
  if (!result.ok) return send(ws, EVENT.ERROR, result.error);
  afterAction(room, clients, result.events, ctx.playerId);
}

function onChooseColor(ws, payload, rooms, clients) {
  const { ctx, room } = seatRoom(ws, rooms, clients);
  if (!room?.game) return;
  const result = room.game.chooseColor(ctx.playerId, payload.color);
  if (!result.ok) return send(ws, EVENT.ERROR, result.error);
  afterAction(room, clients, result.events, ctx.playerId);
}

function onChooseSwap(ws, payload, rooms, clients) {
  const { ctx, room } = seatRoom(ws, rooms, clients);
  if (!room?.game) return;
  const result = room.game.chooseSwap(ctx.playerId, payload.targetId);
  if (!result.ok) return send(ws, EVENT.ERROR, result.error);
  afterAction(room, clients, result.events, ctx.playerId);
}

function onChat(ws, payload, rooms, clients) {
  const ctx = clients.get(ws);
  if (!ctx) return;
  const room = rooms.get(ctx.roomId);
  if (!room) return;
  const rawMsg = String(payload.message ?? '').trim();
  if (!rawMsg) return;
  const message = rawMsg.slice(0, CONFIG.CHAT_MAX_LEN);
  const player  = room.playerById(ctx.playerId);
  broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: ctx.playerId, name: player?.name ?? '???', message, ts: Date.now(), system: false });
}

function onReconnect(ws, payload, rooms, clients) {
  const { roomId, playerId, token } = payload;
  const room = rooms.get(roomId?.toUpperCase());
  if (!room || !room.verifyToken(playerId, token)) {
    // 토큰 추측 시도 차단: 같은 연결에서 반복 실패하면 끊는다.
    // (rate limit만으론 재연결로 리셋하며 계속 시도할 수 있음)
    ws._reconnectFails = (ws._reconnectFails ?? 0) + 1;
    send(ws, EVENT.ERROR, { code: ERROR_CODE.RECONNECT_FAILED, message: '재접속 실패' });
    if (ws._reconnectFails >= RECONNECT_FAIL_MAX) ws.close(4003, 'too many reconnect attempts');
    return;
  }
  ws._reconnectFails = 0;
  // 이전 연결은 자리 권한을 잃는다. 한 자리에 연결 두 개가 남으면 한쪽이 나가도 다른 쪽이 계속 둔다
  revokeSeat(room, playerId, clients, ws, '다른 연결에서 이 자리로 들어왔습니다');
  clients.set(ws, { playerId, roomId: room.id });
  room.setConnected(playerId, true);
  if (room.game) {
    send(ws, EVENT.RECONNECTED, { state: room.game.snapshot(playerId) });
  } else {
    send(ws, EVENT.ROOM_JOINED, { roomId: room.id, playerId, isHost: room.hostId === playerId, players: room.players.map(lobbyPlayer), maxPlayers: room.maxPlayers });
  }
}

/**
 * 관전. 방 코드만 알면 들어온다. 손패는 아무 것도 받지 않는다(snapshot(null), eventsFor(..., null)).
 * 진행 중인 판도 볼 수 있어 방 코드를 훑는 데 쓰일 수 있으므로, 없는 코드를 여러 번 대면 끊는다.
 */
function onSpectate(ws, payload, rooms, clients) {
  if (clients.has(ws))
    return send(ws, EVENT.ERROR, { code: ERROR_CODE.SPECTATOR_READ_ONLY, message: '이미 방에 들어와 있습니다' });
  const roomId = String(payload.roomId ?? ws.roomCode ?? '').trim().toUpperCase();
  const room   = ROOM_CODE_RE.test(roomId) ? rooms.get(roomId) : null;
  if (!room) {
    ws._spectateFails = (ws._spectateFails ?? 0) + 1;
    send(ws, EVENT.ERROR, { code: ERROR_CODE.ROOM_NOT_FOUND, message: '방을 찾을 수 없습니다' });
    if (ws._spectateFails >= CONFIG.SPECTATE_FAIL_MAX) ws.close(4003, 'too many spectate attempts');
    return;
  }
  if (spectatorCount(room, clients) >= CONFIG.MAX_SPECTATORS)
    return send(ws, EVENT.ERROR, { code: ERROR_CODE.SPECTATORS_FULL, message: `관전자는 ${CONFIG.MAX_SPECTATORS}명까지입니다` });

  clients.set(ws, { playerId: null, roomId: room.id, spectator: true });
  send(ws, EVENT.SPECTATE_JOINED, {
    roomId: room.id, status: room.status, maxPlayers: room.maxPlayers, ...roomInfo(room, clients),
    state: room.game ? room.game.snapshot(null) : null,
  });
  broadcastRoom(ws, room, clients, EVENT.ROOM_UPDATED, roomInfo(room, clients));
}

export function handleClose(ws, rooms, clients) {
  const ctx = clients.get(ws);
  if (ctx?.spectator) {
    clients.delete(ws);
    const room = rooms.get(ctx.roomId);
    if (room) broadcastRoomAll(room, clients, EVENT.ROOM_UPDATED, roomInfo(room, clients));
    return;
  }
  if (ctx) {
    const room = rooms.get(ctx.roomId);
    if (room) {
      room.setConnected(ctx.playerId, false);
      const player = room.playerById(ctx.playerId);
      if (player) broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: 'system', name: '시스템', message: `${player.name}님의 연결이 끊겼습니다.`, ts: Date.now(), system: true });
    }
  }
  clients.delete(ws);
}

function afterAction(room, clients, events = [], actorId) {
  if (!room.game) return;
  const isOver     = events.some(e => e.type === 'gameOver');
  const eliminated = events.find(e => e.type === 'eliminated');
  if (eliminated) {
    const ep = room.game.playerById(eliminated.playerId);
    broadcastRoomAll(room, clients, EVENT.PLAYER_ELIMINATED, { playerId: eliminated.playerId, name: ep?.name ?? '' });
    broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: 'system', name: '시스템', message: `💀 ${ep?.name}님이 탈락했습니다!`, ts: Date.now(), system: true });
  }
  for (const [ws, ctx] of clients) {
    if (ctx.roomId !== room.id) continue;
    // 손패는 보는 사람별로 거른다 (관전자는 playerId 가 null)
    send(ws, EVENT.STATE_SNAPSHOT, { state: room.game.snapshot(ctx.playerId), lastAction: { actorId, topCard: room.game.topCard, events: eventsFor(events, ctx.playerId, actorId) } });
  }
  if (isOver) {
    if (room._botTimer) { clearTimeout(room._botTimer); room._botTimer = null; }
    const winner = room.game.playerById(room.game.winnerId);
    broadcastRoomAll(room, clients, EVENT.GAME_OVER, { winnerId: room.game.winnerId, winnerName: winner?.name });
    broadcastRoomAll(room, clients, EVENT.CHAT_MESSAGE, { playerId: 'system', name: '시스템', message: `🏆 ${winner?.name}님이 승리했습니다!`, ts: Date.now(), system: true });
    room.status = 'ended';
  } else {
    startTurnTimer(room, clients);
    driveBots(room, clients);
  }
}

// ─────────────────────────────────────────────────────────
//  AI 봇 자동 턴 처리
// ─────────────────────────────────────────────────────────

/** 다음에 행동해야 할(봇일 수도 있는) 플레이어 id */
function pendingActorId(game) {
  if (!game) return null;
  // 룰렛은 공격받는 대상(다음 사람)이 색을 정한다
  if (game.waitingFor === 'roulette_color') return game.rouletteTargetId;
  return game.currentPlayer?.id ?? null;
}

/** 현재 행동 차례가 봇이면 딜레이 후 자동으로 수를 두도록 예약 */
function driveBots(room, clients) {
  const game = room.game;
  if (!game || game.status !== 'playing') return;
  const actorId = pendingActorId(game);
  if (!actorId) return;
  const actor = game.playerById(actorId);
  if (!actor || !actor.isBot || actor.eliminated) return;

  if (room._botTimer) clearTimeout(room._botTimer);
  room._botTimer = setTimeout(() => {
    room._botTimer = null;
    performBotAction(room, clients);
  }, botDelay());
}

/** 봇의 실제 수를 기존 GameState 함수로 실행하고 결과를 방송 */
function performBotAction(room, clients) {
  const game = room.game;
  if (!game || game.status !== 'playing') return;
  const actorId = pendingActorId(game);
  if (!actorId) return;
  const actor = game.playerById(actorId);
  if (!actor || !actor.isBot || actor.eliminated) return;

  let result;
  if (game.waitingFor === 'swap') {
    result = game.chooseSwap(actorId, chooseBotSwapTarget(game, actorId));
  } else if (game.waitingFor === 'color' || game.waitingFor === 'roulette_color') {
    result = game.chooseColor(actorId, chooseBotColor(actor.hand));
  } else {
    const move = computeBotMove(game, actorId);
    result = move.kind === 'play'
      ? game.playCard(actorId, move.cardId, move.chosenColor ?? null)
      : game.drawCard(actorId);
  }

  // 안전장치: 봇 수가 어떤 이유로 막히면 강제로 드로우해 턴을 넘겨 교착을 막는다.
  if (!result || !result.ok) {
    if (game.waitingFor) return; // 대기 상태에서 실패는 이론상 불가(유효 입력 보장)
    result = game.drawCard(actorId);
    if (!result || !result.ok) return;
  }
  afterAction(room, clients, result.events ?? [], actorId);
}

function broadcastGameStart(room, clients) {
  for (const [ws, ctx] of clients) {
    if (ctx.roomId !== room.id) continue;
    send(ws, EVENT.GAME_STARTED, { state: room.game.snapshot(ctx.playerId) });
  }
}

function broadcastRoom(senderWs, room, clients, event, data) {
  for (const [ws, ctx] of clients) {
    if (ctx.roomId === room.id && ws !== senderWs) send(ws, event, data);
  }
}

function broadcastRoomAll(room, clients, event, data) {
  for (const [ws, ctx] of clients) {
    if (ctx.roomId === room.id) send(ws, event, data);
  }
}

function startTurnTimer(room, clients) {
  if (room._turnTimer) clearTimeout(room._turnTimer);
  if (!room.game || room.game.status !== 'playing') return;
  const currentId = room.game.currentPlayer?.id;
  room._turnTimer = setTimeout(() => {
    if (!room.game || room.game.currentPlayer?.id !== currentId) return;
    const result = room.game.autoPass(currentId);
    if (result) afterAction(room, clients, result.events ?? [], currentId);
    if (room.game?.status === 'playing') startTurnTimer(room, clients);
  }, turnDelayMs(room.game));
}

function send(ws, event, data) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ event, data }));
}

function lobbyPlayer(p) { return { id: p.id, name: p.name }; }
function spectatorCount(room, clients) {
  let n = 0;
  for (const c of clients.values()) if (c.spectator && c.roomId === room.id) n++;
  return n;
}
function roomInfo(room, clients) {
  return { players: room.players.map(lobbyPlayer), hostId: room.hostId, spectators: spectatorCount(room, clients) };
}
function genId() { return Math.random().toString(36).slice(2, 10); }
