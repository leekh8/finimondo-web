import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleMessage } from './handler.js';
import { RoomManager } from '../game/room.js';
import { ACTION, EVENT, ERROR_CODE, CONFIG } from '../../../shared/protocol.js';

/** ws 스텁 — 실제 소켓 없이 handler만 검증 */
function mkWs() {
  return {
    readyState: 1,
    sent: [],
    closed: null,
    send(raw) { this.sent.push(JSON.parse(raw)); },
    close(code, reason) { this.closed = { code, reason }; this.readyState = 3; },
    lastEvent() { return this.sent[this.sent.length - 1]; },
    eventsOf(name) { return this.sent.filter(m => m.event === name); },
  };
}

function send(ws, rooms, clients, action, payload = {}) {
  handleMessage(ws, JSON.stringify({ action, payload }), rooms, clients);
}

describe('rate limit', () => {
  it('버스트를 넘는 요청은 RATE_LIMITED로 거절된다', () => {
    const rooms = new RoomManager(), clients = new Map(), ws = mkWs();
    for (let i = 0; i < 200; i++) send(ws, rooms, clients, ACTION.PING);

    const limited = ws.sent.filter(m => m.data?.code === ERROR_CODE.RATE_LIMITED);
    expect(limited.length).toBeGreaterThan(0);
    // 초반 정상 요청은 통과해야 한다(과잉 차단 방지)
    expect(ws.eventsOf(EVENT.PONG).length).toBeGreaterThanOrEqual(40);
  });
});

describe('재접속 토큰 추측 차단', () => {
  it('틀린 토큰을 반복하면 연결을 끊는다', () => {
    const rooms = new RoomManager(), clients = new Map();
    const host = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '호스트' });
    const created = host.eventsOf(EVENT.ROOM_CREATED)[0].data;

    const attacker = mkWs();
    for (let i = 0; i < 5; i++) {
      send(attacker, rooms, clients, ACTION.RECONNECT, {
        roomId: created.roomId, playerId: created.playerId, token: 'deadbeef',
      });
    }

    expect(attacker.eventsOf(EVENT.ERROR).length).toBe(5);
    expect(attacker.closed).not.toBeNull();
    expect(clients.has(attacker)).toBe(false); // 남의 자리를 차지하지 못함
  });

  it('올바른 토큰이면 정상 재접속된다', () => {
    const rooms = new RoomManager(), clients = new Map();
    const host = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '호스트' });
    const created = host.eventsOf(EVENT.ROOM_CREATED)[0].data;

    const again = mkWs();
    send(again, rooms, clients, ACTION.RECONNECT, {
      roomId: created.roomId, playerId: created.playerId, token: created.token,
    });

    expect(again.closed).toBeNull();
    expect(clients.get(again)).toEqual({ playerId: created.playerId, roomId: created.roomId });
  });
});

describe('플레이어 이름 검증', () => {
  it('긴 이름은 잘라서 수용한다', () => {
    const rooms = new RoomManager(), clients = new Map(), ws = mkWs();
    send(ws, rooms, clients, ACTION.CREATE_ROOM, { playerName: '가'.repeat(300) });

    const created = ws.eventsOf(EVENT.ROOM_CREATED)[0].data;
    expect(created.players[0].name.length).toBe(CONFIG.NAME_MAX_LEN);
  });

  it('공백뿐인 이름은 거절한다', () => {
    const rooms = new RoomManager(), clients = new Map(), ws = mkWs();
    send(ws, rooms, clients, ACTION.CREATE_ROOM, { playerName: '   ' });

    expect(ws.lastEvent().data.code).toBe(ERROR_CODE.INVALID_NAME);
    expect(ws.eventsOf(EVENT.ROOM_CREATED).length).toBe(0);
  });
});

describe('나가기', () => {
  function twoPlayers() {
    const rooms = new RoomManager(), clients = new Map(), host = mkWs(), guest = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 2 });
    const { roomId } = host.eventsOf(EVENT.ROOM_CREATED)[0].data;
    send(guest, rooms, clients, ACTION.JOIN_ROOM, { playerName: '나', roomId });
    return { rooms, clients, host, guest, roomId, room: rooms.get(roomId) };
  }

  it('대기실에서 나가면 자리가 비고, 방장이 나가면 다음 사람이 방장이다', () => {
    const { rooms, clients, host, guest, roomId, room } = twoPlayers();
    send(host, rooms, clients, ACTION.LEAVE_ROOM);
    const guestId = guest.eventsOf(EVENT.ROOM_JOINED)[0].data.playerId;
    expect(guest.eventsOf(EVENT.ROOM_UPDATED).at(-1).data).toMatchObject({ hostId: guestId, players: [{ id: guestId }] });
    send(host, rooms, clients, ACTION.JOIN_ROOM, { playerName: '가', roomId });
    expect(room.players.map(p => p.name)).toEqual(['나', '가']);
  });

  it('게임 중에 나가면 봇이 이어 두고, 사람이 다 나가면 방이 없어진다', () => {
    const { rooms, clients, host, guest, roomId, room } = twoPlayers();
    send(host, rooms, clients, ACTION.START_GAME);
    const id = room.game.currentPlayer.id;
    const [first, second] = clients.get(host).playerId === id ? [host, guest] : [guest, host];
    send(first, rooms, clients, ACTION.LEAVE_ROOM);
    expect(room.game.playerById(id).isBot).toBe(true);
    expect(room._botTimer).toBeTruthy();
    send(second, rooms, clients, ACTION.LEAVE_ROOM);
    expect(rooms.get(roomId)).toBeUndefined();
    expect(room.game).toBeNull();
  });
});

describe('고르지 않고 시간이 다 되면', () => {
  it.each([['roulette_color', 1], ['color', 0], ['swap', 0]])('%s 대기가 풀리고 차례가 넘어간다', (waitingFor, who) => {
    const rooms = new RoomManager(), room = rooms.create('a', '가', 3);
    room.join('b', '나'); room.join('c', '다');
    room.startGame('a');
    const g = room.game;
    g.direction = 1;
    g.turnIndex = 0;
    const ids = g.activePlayers.map(p => p.id);
    g.waitingFor = waitingFor;
    if (who) g.rouletteTargetId = ids[1];
    expect(g.autoPass(ids[0]).ok).toBe(true);
    expect(g.waitingFor).toBeNull();
    expect(g.currentPlayer.id).toBe(ids[who ? 2 : 1]);
  });
});

describe('관전', () => {
  function startedRoom() {
    const rooms = new RoomManager(), clients = new Map(), host = mkWs(), guest = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 2 });
    const { roomId } = host.eventsOf(EVENT.ROOM_CREATED)[0].data;
    send(guest, rooms, clients, ACTION.JOIN_ROOM, { playerName: '나', roomId });
    send(host, rooms, clients, ACTION.START_GAME);
    return { rooms, clients, host, guest, roomId, room: rooms.get(roomId) };
  }
  /** 메시지 어디에든 비어 있지 않은 hand/cards 배열이 있으면 그 경로 */
  function handPaths(v, path = '') {
    if (!v || typeof v !== 'object') return [];
    if (Array.isArray(v)) return v.flatMap((x, i) => handPaths(x, `${path}[${i}]`));
    return Object.entries(v).flatMap(([k, x]) => [
      ...((k === 'hand' || k === 'cards') && Array.isArray(x) && x.length ? [`${path}.${k}`] : []),
      ...handPaths(x, `${path}.${k}`),
    ]);
  }

  it('진행 중인 판을 보되 누구의 손패도 받지 않는다', () => {
    const { rooms, clients, host, guest, roomId, room } = startedRoom();
    const spec = mkWs();
    send(spec, rooms, clients, ACTION.SPECTATE, { roomId: roomId.toLowerCase() });
    const joined = spec.eventsOf(EVENT.SPECTATE_JOINED)[0].data;
    expect(joined.state.players).toHaveLength(2);
    expect(joined.spectators).toBe(1);

    // 뽑기(내 카드가 실리는 이벤트)와 룰렛(대상 손패가 실리는 이벤트)을 일으킨다
    const cur = room.game.currentPlayer.id;
    const actor = clients.get(host).playerId === cur ? host : guest;
    send(actor, rooms, clients, ACTION.DRAW_CARD);
    const g = room.game;
    const other = g.currentPlayer;
    other.hand.push({ id: 99001, type: 'wild_color_roulette', color: 'wild', value: null });
    const otherWs = clients.get(host).playerId === other.id ? host : guest;
    send(otherWs, rooms, clients, ACTION.PLAY_CARD, { cardId: 99001 });
    const target = g.rouletteTargetId;
    const targetWs = clients.get(host).playerId === target ? host : guest;
    send(targetWs, rooms, clients, ACTION.CHOOSE_COLOR, { color: 'red' });

    expect(spec.eventsOf(EVENT.STATE_SNAPSHOT).length).toBe(3);
    expect(spec.sent.flatMap(m => handPaths(m.data, m.event))).toEqual([]);
    // 참가자도 남이 뽑은 카드와 공개 전 룰렛 대상 손패를 받지 않는다 (공개 뒤 revealHand 는 규칙상 받는다)
    const drewSeenByOther = (actor === host ? guest : host).sent
      .flatMap(m => m.data?.lastAction?.events ?? []).filter(e => e.type === 'drew' && e.cards);
    expect(drewSeenByOther).toEqual([]);
    const rouletteHands = [host, guest].flatMap(w => w.sent)
      .flatMap(m => m.data?.lastAction?.events ?? []).filter(e => e.type === 'colorRoulette' && e.hand);
    expect(rouletteHands).toEqual([]);
  });

  it('수 두기, 채팅, 방 만들기를 막는다', () => {
    const { rooms, clients, roomId, room } = startedRoom();
    const spec = mkWs();
    send(spec, rooms, clients, ACTION.SPECTATE, { roomId });
    const before = JSON.stringify(room.game.snapshot(null));
    for (const a of [ACTION.DRAW_CARD, ACTION.PLAY_CARD, ACTION.CHAT, ACTION.CREATE_ROOM, ACTION.START_GAME, ACTION.CHOOSE_COLOR])
      send(spec, rooms, clients, a, { message: 'x', playerName: 'x', color: 'red' });
    expect(spec.eventsOf(EVENT.ERROR).map(m => m.data.code)).toEqual(Array(6).fill(ERROR_CODE.SPECTATOR_READ_ONLY));
    expect(JSON.stringify(room.game.snapshot(null))).toBe(before);
  });

  it(`관전자는 ${CONFIG.MAX_SPECTATORS}명까지다`, () => {
    const { rooms, clients, roomId } = startedRoom();
    const specs = Array.from({ length: CONFIG.MAX_SPECTATORS + 1 }, mkWs);
    specs.forEach(s => send(s, rooms, clients, ACTION.SPECTATE, { roomId }));
    expect(specs.filter(s => s.eventsOf(EVENT.SPECTATE_JOINED).length).length).toBe(CONFIG.MAX_SPECTATORS);
    expect(specs.at(-1).lastEvent().data.code).toBe(ERROR_CODE.SPECTATORS_FULL);
  });

  it('없는 방 코드를 여러 번 대면 연결을 끊는다', () => {
    const rooms = new RoomManager(), clients = new Map(), ws = mkWs();
    for (const code of ['000000', 'ZZZZZZ', { x: 1 }, 'ABCDEF', '111111'])
      send(ws, rooms, clients, ACTION.SPECTATE, { roomId: code });
    expect(ws.eventsOf(EVENT.ERROR).every(m => m.data.code === ERROR_CODE.ROOM_NOT_FOUND)).toBe(true);
    expect(ws.closed).not.toBeNull();
    expect(clients.has(ws)).toBe(false);
  });

  it('사람이 다 나가 방이 닫히면 관전자에게 알린다', () => {
    const { rooms, clients, host, guest, roomId } = startedRoom();
    const spec = mkWs();
    send(spec, rooms, clients, ACTION.SPECTATE, { roomId });
    send(host, rooms, clients, ACTION.LEAVE_ROOM);
    send(guest, rooms, clients, ACTION.LEAVE_ROOM);
    expect(spec.lastEvent().data.code).toBe(ERROR_CODE.ROOM_CLOSED);
    expect(clients.has(spec)).toBe(false);
  });
});

describe('같은 자리에 붙은 연결 두 개', () => {
  function startedGame() {
    const rooms = new RoomManager(), clients = new Map(), host = mkWs(), guest = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 2 });
    const created = host.eventsOf(EVENT.ROOM_CREATED)[0].data;
    send(guest, rooms, clients, ACTION.JOIN_ROOM, { playerName: '나', roomId: created.roomId });
    send(host, rooms, clients, ACTION.START_GAME);
    return { rooms, clients, host, guest, created, room: rooms.get(created.roomId) };
  }

  it('재접속하면 이전 연결은 자리 권한을 잃고 손패도 더 받지 않는다', () => {
    const { rooms, clients, host, guest, created, room } = startedGame();
    const again = mkWs();
    send(again, rooms, clients, ACTION.RECONNECT, { roomId: created.roomId, playerId: created.playerId, token: created.token });

    expect(again.eventsOf(EVENT.RECONNECTED)).toHaveLength(1);
    expect(host.lastEvent().data.code).toBe(ERROR_CODE.SEAT_REVOKED);
    expect(clients.has(host)).toBe(false);

    // 이전 연결로 둔 수는 무시되고, 이후 진행은 새 연결만 받는다
    room.game.turnIndex = room.game.activePlayers.findIndex(p => p.id === created.playerId);
    const before = JSON.stringify(room.game.snapshot(null));
    const hostSent = host.sent.length;
    send(host, rooms, clients, ACTION.DRAW_CARD);
    expect(JSON.stringify(room.game.snapshot(null))).toBe(before);
    send(again, rooms, clients, ACTION.DRAW_CARD);
    expect(again.eventsOf(EVENT.STATE_SNAPSHOT)).toHaveLength(1);
    expect(host.sent.length).toBe(hostSent);
    expect(guest.eventsOf(EVENT.STATE_SNAPSHOT)).toHaveLength(1);
  });

  it('한쪽이 나가면 같은 자리의 다른 연결도 권한을 잃어, 봇이 맡은 자리의 손패를 받거나 수를 두지 못한다', () => {
    const { rooms, clients, host, guest, created, room } = startedGame();
    // 걷히지 않은 옛 연결이 남은 경우를 만든다
    const dup = mkWs();
    clients.set(dup, { ...clients.get(host) });
    send(host, rooms, clients, ACTION.LEAVE_ROOM);

    expect(room.game.playerById(created.playerId).isBot).toBe(true);
    expect(dup.lastEvent().data.code).toBe(ERROR_CODE.SEAT_REVOKED);
    expect(clients.has(dup)).toBe(false);

    // 그래도 연결 목록에 다시 끼어든다면 나간 자리(gone)라서 수를 두지 못한다
    clients.set(dup, { playerId: created.playerId, roomId: created.roomId });
    clearTimeout(room._botTimer);
    room.game.turnIndex = room.game.activePlayers.findIndex(p => p.id === created.playerId);
    const before = JSON.stringify(room.game.snapshot(null));
    send(dup, rooms, clients, ACTION.DRAW_CARD);
    expect(JSON.stringify(room.game.snapshot(null))).toBe(before);
    expect(guest.eventsOf(EVENT.STATE_SNAPSHOT)).toHaveLength(0);
  });
});

describe('7 을 낸 뒤 교환 대상 고르기 시간', () => {
  afterEach(() => vi.useRealTimers());

  it('차례 끝 무렵에 7 을 내도 고르는 시간은 새로 25초이고, 화면이 받는 시작 시각과 서버 마감이 같다', () => {
    vi.useFakeTimers();
    const rooms = new RoomManager(), clients = new Map(), host = mkWs(), guest = mkWs();
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 2 });
    const { roomId } = host.eventsOf(EVENT.ROOM_CREATED)[0].data;
    send(guest, rooms, clients, ACTION.JOIN_ROOM, { playerName: '나', roomId });
    send(host, rooms, clients, ACTION.START_GAME);
    const g = rooms.get(roomId).game;
    const cur = g.currentPlayer;
    const curWs = clients.get(host).playerId === cur.id ? host : guest;
    g.discardPile.push({ id: 99003, type: 'number', color: 'red', value: 3 });
    g.currentColor = 'red';
    g.pendingDraw = null;
    cur.hand.push({ id: 99007, type: 'number', color: 'red', value: 7 });

    vi.advanceTimersByTime((CONFIG.TURN_TIME_LIMIT - 1) * 1000);
    send(curWs, rooms, clients, ACTION.PLAY_CARD, { cardId: 99007 });
    const snap = curWs.eventsOf(EVENT.STATE_SNAPSHOT).at(-1).data.state;
    expect(snap.waitingFor).toBe('swap');
    expect(snap.turnStartedAt).toBe(Date.now());

    // 화면이 0초를 그리는 시각(turnStartedAt + 제한)까지는 고를 수 있고, 그 시각에 서버가 대신 고른다
    vi.advanceTimersByTime(CONFIG.TURN_TIME_LIMIT * 1000 - 100);
    expect(g.waitingFor).toBe('swap');
    vi.advanceTimersByTime(100);
    expect(g.waitingFor).toBeNull();
    expect(g.currentPlayer.id).not.toBe(cur.id);
  });
});
