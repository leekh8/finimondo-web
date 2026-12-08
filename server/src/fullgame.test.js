import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { createGameServer } from './app.js';
import { GameState } from './game/state.js';
import { canPlay, needsColorChoice } from './game/rules.js';
import { ACTION, EVENT, CONFIG, ERROR_CODE, COLOR, CARD_TYPE } from '../../shared/protocol.js';

/**
 * 한 판 끝까지 자동 검증.
 * 실제 서버(express + ws)를 띄우고 사람 자리 4개를 WebSocket 봇 클라이언트가 채워
 * 방 만들기, 참가, 시작, 판 종료까지 돌린다. 관전자 1명이 같이 붙어 손패가 새지 않는지 본다.
 * 판 수는 FULLGAME_GAMES 로 바꾼다(기본 40).
 *
 * 불변식은 두 곳에서 본다.
 *  - 서버 안: GameState 의 수 두는 함수를 감싸, 수 하나마다 카드 총량, 탈락선, 드로우 중첩,
 *    7 교환, 룰렛, 차례 순서를 그 자리에서 확인한다(비동기로 늦게 보면 상태가 이미 바뀐다)
 *  - 클라이언트: 멈춤 없음(수 상한, 시간 상한), 받은 메시지에 남의 손패 없음, 오류 0건
 */

const GAMES       = Number(process.env.FULLGAME_GAMES ?? 40);  // 판 수
const PARALLEL    = 20;     // 동시에 도는 방 수
const PLAYERS     = 4;
const MAX_ACTIONS = 4000;   // 한 판에서 이보다 많이 두면 멈춘 것으로 본다
const GAME_MS     = 60_000;
const DECK_SIZE   = 140;
const COLORS      = [COLOR.RED, COLOR.GREEN, COLOR.BLUE, COLOR.YELLOW];

// 서버 연결 단위 제한(초당 20, 버스트 40)보다 조금 느리게 보낸다
const CLIENT_PER_SEC = 18;

/** 시드 고정 난수 (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────────────────────────────────────
//  서버 안 불변식: GameState 메서드를 감싼다
// ─────────────────────────────────────────────────────────
const violations = [];
const seen = { stackedDraw: 0, maxStack: 0, swap: 0, roulette: 0, rotate: 0, eliminated: 0, extraTurn: 0, skipAll: 0, discardAll: 0, shortDeck: 0 };

const total = g => g.players.reduce((n, p) => n + p.hand.length, 0) + g.deck.length + g.discardPile.length;
const actorOf = g => (g.waitingFor === 'roulette_color' ? g.rouletteTargetId : g.currentPlayer?.id);

function nextAliveAfter(g, fromId, dir, steps = 1) {
  // fromId 가 탈락했어도 원래 자리(order)를 기준으로 방향대로 다음 생존자를 찾는다
  const all = g.players;
  let idx = all.findIndex(p => p.id === fromId);
  let left = steps;
  for (let guard = 0; guard < all.length * 4; guard++) {
    idx = (idx + dir + all.length) % all.length;
    if (!all[idx].eliminated && --left === 0) return all[idx].id;
  }
  return null;
}

function checkCommon(g, where) {
  const n = total(g);
  if (n !== DECK_SIZE) violations.push(`${where}: 카드 총량 ${n} (기대 ${DECK_SIZE})`);
  for (const p of g.players) {
    if (!p.eliminated && p.hand.length > CONFIG.MAX_HAND_SIZE)
      violations.push(`${where}: ${p.name} 손패 ${p.hand.length}장인데 탈락 안 함`);
  }
  if (g.status === 'playing') {
    const empty = g.players.find(p => !p.eliminated && p.hand.length === 0);
    if (empty) violations.push(`${where}: ${empty.name} 손패 0장인데 판이 안 끝남`);
    if (g.activePlayers.length < 2) violations.push(`${where}: 생존자 ${g.activePlayers.length}명인데 판이 안 끝남`);
  }
  const ids = new Set();
  for (const c of [...g.deck, ...g.discardPile, ...g.players.flatMap(p => p.hand)]) {
    if (ids.has(c.id)) violations.push(`${where}: 카드 id ${c.id} 중복`);
    ids.add(c.id);
  }
}

const originals = {};
function wrap(name, check) {
  originals[name] = GameState.prototype[name];
  GameState.prototype[name] = function (...args) {
    const before = {
      hands: new Map(this.players.map(p => [p.id, p.hand.length])),
      pending: this.pendingDraw ? { ...this.pendingDraw } : null,
      pool: this.deck.length + Math.max(0, this.discardPile.length - 1),
      waitingFor: this.waitingFor,
      roulette: this.rouletteTargetId,
      current: this.currentPlayer?.id,
      direction: this.direction,
      status: this.status,
    };
    const res = originals[name].apply(this, args);
    if (res?.ok && before.status === 'playing') {
      checkCommon(this, name);
      check?.call(this, before, args, res);
    }
    return res;
  };
}

function installChecks() {
  wrap('playCard', function (b, [pid], res) {
    const types = res.events.map(e => e.type);
    if (types.includes('rotateHands')) seen.rotate++;
    if (types.includes('extraTurn')) seen.extraTurn++;
    if (types.includes('skipAll')) seen.skipAll++;
    if (types.includes('discardAll')) seen.discardAll++;
    if (this.pendingDraw) seen.maxStack = Math.max(seen.maxStack, this.pendingDraw.count);
    if (b.pending && this.pendingDraw && this.pendingDraw.count <= b.pending.count)
      violations.push(`playCard: 드로우 중첩이 늘지 않음 ${b.pending.count} → ${this.pendingDraw.count}`);
    if (b.pending && b.pending.count > 0 && this.pendingDraw) seen.stackedDraw++;
  });

  wrap('drawCard', function (b, [pid], res) {
    const after = this.playerById(pid).hand.length;
    const got = after - b.hands.get(pid);
    const want = b.pending?.count > 0 ? b.pending.count : 1;
    const can = Math.min(want, b.pool);
    if (got !== can) violations.push(`drawCard: ${want}장 받아야 하는데 ${got}장 (보충 가능 ${b.pool}장)`);
    if (can < want) seen.shortDeck++;
    if (this.pendingDraw) violations.push('drawCard: 받은 뒤에도 드로우 중첩이 남음');
    const elim = res.events.some(e => e.type === 'eliminated');
    if (elim) seen.eliminated++;
    if (this.status === 'playing') {
      // 뽑기는 항상 다음 사람에게 넘긴다. 뽑은 사람이 탈락했어도 그 자리 다음 사람이다
      const want2 = nextAliveAfter(this, pid, this.direction);
      if (this.currentPlayer.id !== want2)
        violations.push(`drawCard: 차례가 ${want2} 가 아니라 ${this.currentPlayer.id} 로 감 (탈락 ${elim})`);
    }
  });

  wrap('chooseSwap', function (b, [pid, target], res) {
    seen.swap++;
    const me = this.playerById(pid).hand.length, them = this.playerById(target).hand.length;
    if (me !== b.hands.get(target) || them !== b.hands.get(pid))
      violations.push(`chooseSwap: 손패가 맞바뀌지 않음 ${b.hands.get(pid)}/${b.hands.get(target)} → ${me}/${them}`);
  });

  wrap('chooseColor', function (b, [pid, color], res) {
    if (this.currentColor !== color) violations.push('chooseColor: 고른 색이 안 들어감');
    if (b.waitingFor === 'roulette_color') {
      seen.roulette++;
      if (pid !== b.roulette) violations.push('chooseColor: 룰렛을 대상 아닌 사람이 고름');
      if (this.status === 'playing' && this.currentPlayer.id !== nextAliveAfter(this, b.roulette, this.direction))
        violations.push('chooseColor: 룰렛 대상이 차례를 쉬지 않음');
      if (!res.events.some(e => e.type === 'revealHand')) violations.push('chooseColor: 룰렛 손패 공개 이벤트 없음');
    }
  });

  wrap('autoPass');
}

function uninstallChecks() {
  for (const [k, fn] of Object.entries(originals)) GameState.prototype[k] = fn;
}

// ─────────────────────────────────────────────────────────
//  WebSocket 봇 클라이언트
// ─────────────────────────────────────────────────────────

/** 카드 한 장 모양 (cards.js createDeck 이 만드는 것) */
const isCard = c => !!c && typeof c === 'object' && 'id' in c && typeof c.type === 'string' && typeof c.color === 'string';
// 판 밖으로 나가면 안 되는 더미. 비어 있어도 실리면 유출이다(덱 순서, 버린 더미 전체)
const PILE_KEYS = new Set(['deck', 'discardPile']);

/**
 * 받은 데이터에 남의 손패, 덱, 버린 더미가 들어 있는가. viewerId=null 은 관전자.
 * 키 이름(hand, cards)만 보면 다른 이름으로 실린 카드 배열을 놓친다. 그래서 카드 모양 원소가 든 배열은 키와 상관없이 본다
 */
function leakedHands(msg, viewerId) {
  const found = [];
  const walk = (v, path) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    for (const [k, x] of Object.entries(v)) {
      if (PILE_KEYS.has(k)) { found.push(`${path}.${k}`); continue; }
      if (Array.isArray(x) && x.length && (k === 'hand' || k === 'cards' || x.some(isCard))) {
        // 내 손패(snapshot.players[me].hand), 내가 뽑은 카드, 룰렛 공개(규칙상 참가자에게 공개)는 허용
        const owner = v.id ?? v.targetId ?? null;
        const okMine = viewerId && k === 'hand' && owner === viewerId;
        const okDrew = viewerId && k === 'cards' && v.type === 'drew' && msg.data?.lastAction?.actorId === viewerId;
        const okReveal = viewerId && k === 'hand' && v.type === 'revealHand';
        if (!(okMine || okDrew || okReveal)) found.push(`${path}.${k}`);
      }
      walk(x, `${path}.${k}`);
    }
  };
  walk(msg.data, msg.event);
  return found;
}

class Bot {
  constructor(url, rand, label) {
    this.rand = rand;
    this.label = label;
    this.ws = new WebSocket(url);
    this.state = null;
    this.myId = null;
    this.errors = [];
    this.leaks = [];
    this.events = [];
    this.actions = 0;
    this.tokens = 30; this.at = Date.now();
    this.queue = Promise.resolve();
    this.opened = new Promise((ok, no) => { this.ws.once('open', ok); this.ws.once('error', no); });
    this.ws.on('message', raw => this.onMessage(JSON.parse(raw)));
  }

  waitFor(event) {
    return new Promise(ok => {
      const fn = raw => { const m = JSON.parse(raw); if (m.event === event) { this.ws.off('message', fn); ok(m.data); } };
      this.ws.on('message', fn);
    });
  }

  async send(action, payload = {}) {
    // 연결 단위 제한에 걸리지 않게 스스로 늦춘다 (서버와 같은 토큰 버킷)
    const now = Date.now();
    this.tokens = Math.min(30, this.tokens + ((now - this.at) / 1000) * CLIENT_PER_SEC);
    this.at = now;
    if (this.tokens < 1) {
      await new Promise(r => setTimeout(r, ((1 - this.tokens) / CLIENT_PER_SEC) * 1000 + 2));
      this.tokens = 1; this.at = Date.now();
    }
    this.tokens -= 1;
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ action, payload }));
  }

  onMessage(m) {
    this.events.push(m.event);
    const leaks = leakedHands(m, this.myId);
    if (leaks.length) this.leaks.push(...leaks);
    if (m.event === EVENT.ERROR) { this.errors.push(m.data); if (this.state) this.act(true); return; }
    if (m.event === EVENT.ROOM_CREATED || m.event === EVENT.ROOM_JOINED) this.myId = m.data.playerId;
    if (m.event === EVENT.GAME_STARTED || m.event === EVENT.STATE_SNAPSHOT) {
      this.state = m.data.state;
      this.act(false);
    }
  }

  act(afterError) {
    const g = this.state;
    if (!g || g.status !== 'playing' || !this.myId) return;
    const me = g.players.find(p => p.id === this.myId);
    if (!me || me.eliminated) return;
    const r = this.rand;
    const pick = arr => arr[Math.floor(r() * arr.length)];

    if (g.waitingFor === 'roulette_color') {
      if (g.rouletteTargetId === this.myId) return this.go(ACTION.CHOOSE_COLOR, { color: pick(COLORS) });
      return;
    }
    if (g.currentPlayerId !== this.myId) return;
    if (g.waitingFor === 'color') return this.go(ACTION.CHOOSE_COLOR, { color: pick(COLORS) });
    if (g.waitingFor === 'swap') {
      const t = g.players.filter(p => !p.eliminated && p.id !== this.myId);
      return this.go(ACTION.CHOOSE_SWAP, { targetId: pick(t).id });
    }
    const playable = me.hand.filter(c => canPlay(c, g.topCard, g.currentColor, g.pendingDraw));
    // 오류 뒤에는 뽑아서 넘긴다. 그 밖에는 가끔 일부러 뽑아 손패를 늘린다(탈락, 중첩 경우를 만든다)
    if (afterError || !playable.length || r() < 0.12) return this.go(ACTION.DRAW_CARD, {});
    const card = pick(playable);
    const chosenColor = needsColorChoice(card) && r() < 0.5 ? pick(COLORS) : undefined;
    return this.go(ACTION.PLAY_CARD, { cardId: card.id, chosenColor });
  }

  go(action, payload) {
    this.actions++;
    this.queue = this.queue.then(() => this.send(action, payload));
  }

  close() { try { this.ws.close(); } catch { /* 무시 */ } }
}

async function playOneGame(base, seed) {
  const r = rng(seed);
  const room = (await (await fetch(`${base}/api/room`, { method: 'POST' })).json()).roomId;
  const url  = `${base.replace(/^http/, 'ws')}/ws?room=${room}`;
  const bots = Array.from({ length: PLAYERS }, (_, i) => new Bot(url, rng(seed * 31 + i), `P${i}`));
  await Promise.all(bots.map(b => b.opened));

  const created = bots[0].waitFor(EVENT.ROOM_CREATED);
  bots[0].ws.send(JSON.stringify({ action: ACTION.CREATE_ROOM, payload: { playerName: `시드${seed}`, maxPlayers: PLAYERS } }));
  await created;

  // 관전자: 시작 전에 붙는다. 수를 두려 하면 막혀야 한다
  const spec = new Bot(url, rng(seed), 'S');
  await spec.opened;
  const sj = spec.waitFor(EVENT.SPECTATE_JOINED);
  spec.ws.send(JSON.stringify({ action: ACTION.SPECTATE, payload: { roomId: room } }));
  await sj;
  const ro = spec.waitFor(EVENT.ERROR);
  spec.ws.send(JSON.stringify({ action: ACTION.DRAW_CARD, payload: {} }));
  const roErr = await ro;

  for (let i = 1; i < PLAYERS; i++) {
    const j = bots[i].waitFor(EVENT.ROOM_JOINED);
    bots[i].ws.send(JSON.stringify({ action: ACTION.JOIN_ROOM, payload: { playerName: `봇${i}`, roomId: room } }));
    await j;
  }

  const over = Promise.race([
    Promise.all([...bots, spec].map(b => b.waitFor(EVENT.GAME_OVER))).then(() => 'over'),
    new Promise(ok => setTimeout(() => ok('timeout'), GAME_MS).unref?.()),
  ]);
  bots[0].ws.send(JSON.stringify({ action: ACTION.START_GAME, payload: {} }));
  const how = await over;

  const result = {
    seed, room, how,
    actions: bots.reduce((n, b) => n + b.actions, 0),
    errors: bots.flatMap(b => b.errors),
    leaks: [...bots, spec].flatMap(b => b.leaks.map(l => `${b.label}: ${l}`)),
    spectator: { readOnly: roErr.code === ERROR_CODE.SPECTATOR_READ_ONLY, snapshots: spec.events.filter(e => e === EVENT.STATE_SNAPSHOT).length, extraErrors: spec.errors.length - 1 },
    finalCounts: bots[0].state?.players.map(p => `${p.eliminated ? 'X' : ''}${p.handCount}`).join(','),
  };
  [...bots, spec].forEach(b => b.close());
  return result;
}

// ─────────────────────────────────────────────────────────
let srv, base;
beforeAll(async () => {
  installChecks();
  srv = createGameServer();
  await new Promise(ok => srv.server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
afterAll(async () => {
  uninstallChecks();
  await srv?.close();
});

describe('유출 검사 자체', () => {
  const card = { id: 1, type: 'number', color: 'red', value: 3 };
  const snap = (extra = {}) => ({ event: EVENT.STATE_SNAPSHOT, data: { state: { players: [{ id: 'me', hand: [card] }, { id: 'you', handCount: 1 }], ...extra }, lastAction: { actorId: 'you', events: [] } } });

  it('내 손패는 허용하고, 남의 손패와 관전자가 받은 손패는 잡는다', () => {
    expect(leakedHands(snap(), 'me')).toEqual([]);
    expect(leakedHands(snap(), 'you')).toEqual(['STATE_SNAPSHOT.state.players[0].hand']);
    expect(leakedHands(snap(), null)).toHaveLength(1);
  });

  it('deck, discardPile 은 비어 있어도 실리면 잡는다', () => {
    expect(leakedHands(snap({ deck: [card] }), 'me')).toEqual(['STATE_SNAPSHOT.state.deck']);
    expect(leakedHands(snap({ discardPile: [] }), 'me')).toEqual(['STATE_SNAPSHOT.state.discardPile']);
  });

  it('다른 이름으로 실린 카드 배열도 잡는다', () => {
    expect(leakedHands(snap({ players: [{ id: 'you', stash: [card] }] }), 'me')).toEqual(['STATE_SNAPSHOT.state.players[0].stash']);
  });
});

describe('한 판 끝까지 (실서버 + WebSocket 봇 4명)', () => {
  it(`${GAMES}판이 멈춤 없이 끝나고 불변식이 지켜진다`, async () => {
    const results = [];
    for (let s = 0; s < GAMES; s += PARALLEL) {
      const batch = [];
      for (let k = s; k < Math.min(GAMES, s + PARALLEL); k++) batch.push(playOneGame(base, 1000 + k));
      results.push(...await Promise.all(batch));
    }

    const stuck   = results.filter(r => r.how !== 'over');
    const tooLong = results.filter(r => r.actions > MAX_ACTIONS);
    const errs    = results.flatMap(r => r.errors.map(e => `seed ${r.seed}: ${e.code ?? ''} ${e.message ?? ''}`));
    const leaks   = results.flatMap(r => r.leaks.map(l => `seed ${r.seed}: ${l}`));
    const acts    = results.map(r => r.actions);

    // 보고용 요약 (vitest 출력에 남는다)
    console.log(JSON.stringify({
      games: results.length, over: results.length - stuck.length,
      actions: { min: Math.min(...acts), max: Math.max(...acts), avg: Math.round(acts.reduce((a, b) => a + b, 0) / acts.length) },
      seen, violations: violations.length, errors: errs.length, leaks: leaks.length,
      spectatorSnapshots: results.reduce((n, r) => n + r.spectator.snapshots, 0),
    }));

    expect(stuck.map(r => `seed ${r.seed} ${r.finalCounts}`)).toEqual([]);
    expect(tooLong.map(r => r.seed)).toEqual([]);
    expect([...new Set(violations)].slice(0, 20)).toEqual([]);
    expect(errs.slice(0, 20)).toEqual([]);
    expect(leaks.slice(0, 20)).toEqual([]);
    expect(errs.filter(e => e.includes(ERROR_CODE.RATE_LIMITED))).toEqual([]);

    // 관전자: 모든 판에서 수 두기가 막혔고, 진행을 받아 봤고, 다른 오류는 없었다
    expect(results.filter(r => !r.spectator.readOnly).map(r => r.seed)).toEqual([]);
    expect(results.filter(r => r.spectator.snapshots === 0).map(r => r.seed)).toEqual([]);
    expect(results.filter(r => r.spectator.extraErrors !== 0).map(r => r.seed)).toEqual([]);

    // 이 경우들을 실제로 지나갔어야 검증한 셈이다
    expect(seen.stackedDraw).toBeGreaterThan(0);
    expect(seen.swap).toBeGreaterThan(0);
    expect(seen.roulette).toBeGreaterThan(0);
    expect(seen.eliminated).toBeGreaterThan(0);
    expect(seen.rotate).toBeGreaterThan(0);
  }, 600_000);
});
