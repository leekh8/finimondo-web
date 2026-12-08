import { describe, it, expect, vi, beforeAll } from 'vitest';
import { ACTION, EVENT, ERROR_CODE, CONFIG } from '../../shared/protocol.js';

/**
 * worker/src/game-room.js (Durable Object) 를 Cloudflare 없이 돌려 본다.
 * 런타임이 주는 것(ctx.storage, getWebSockets, 소켓 attachment)만 메모리 가짜로 채운다.
 * wrangler 실행이나 배포 검증을 대신하지는 못한다. Node 판과 같은 의미로 동작하는지만 본다.
 */
vi.mock('cloudflare:workers', () => ({
  DurableObject: class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } },
}));

globalThis.WebSocketRequestResponsePair ??= class { constructor(req, res) { this.req = req; this.res = res; } };

let GameRoom;
beforeAll(async () => { ({ GameRoom } = await import('../../worker/src/game-room.js')); });

function fakeCtx() {
  const store = new Map();
  const sockets = [];
  return {
    sockets,
    storage: {
      get: async k => store.get(k),
      put: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    getWebSockets: () => sockets.filter(s => s.open),
    acceptWebSocket: ws => sockets.push(ws),
    setWebSocketAutoResponse: () => {},
  };
}

function fakeWs(ctx, code) {
  const ws = {
    open: true, att: { playerId: null, fails: 0, code }, sent: [],
    serializeAttachment(v) { this.att = JSON.parse(JSON.stringify(v)); },
    deserializeAttachment() { return this.att; },
    send(raw) { this.sent.push(JSON.parse(raw)); },
    close() { this.open = false; },
    eventsOf(e) { return this.sent.filter(m => m.event === e); },
    last() { return this.sent.at(-1); },
  };
  ctx.acceptWebSocket(ws);
  return ws;
}

const say = (room, ws, action, payload = {}) => room.webSocketMessage(ws, JSON.stringify({ action, payload }));

function handPaths(v, path = '') {
  if (!v || typeof v !== 'object') return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => handPaths(x, `${path}[${i}]`));
  return Object.entries(v).flatMap(([k, x]) => [
    ...((k === 'hand' || k === 'cards') && Array.isArray(x) && x.length ? [`${path}.${k}`] : []),
    ...handPaths(x, `${path}.${k}`),
  ]);
}

async function started() {
  const ctx = fakeCtx();
  const room = new GameRoom(ctx, {});
  const host = fakeWs(ctx, 'ABC123'), guest = fakeWs(ctx, 'ABC123');
  await say(room, host, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 2 });
  await say(room, guest, ACTION.JOIN_ROOM, { playerName: '나' });
  await say(room, host, ACTION.START_GAME);
  return { ctx, room, host, guest };
}

describe('worker 관전 (Node 판과 같은 의미)', () => {
  it('관전자는 진행을 받되 손패는 받지 않고, 수를 둘 수 없다', async () => {
    const { ctx, room, host, guest } = await started();
    const spec = fakeWs(ctx, 'ABC123');
    await say(room, spec, ACTION.SPECTATE);
    expect(spec.eventsOf(EVENT.SPECTATE_JOINED)[0].data).toMatchObject({ roomId: 'ABC123', spectators: 1 });

    const g = room.room.game;
    const actor = g.currentPlayer.id === host.att.playerId ? host : guest;
    await say(room, actor, ACTION.DRAW_CARD);
    await say(room, spec, ACTION.DRAW_CARD);

    expect(spec.eventsOf(EVENT.STATE_SNAPSHOT)).toHaveLength(1);
    expect(spec.sent.flatMap(m => handPaths(m.data, m.event))).toEqual([]);
    expect(spec.last().data.code).toBe(ERROR_CODE.SPECTATOR_READ_ONLY);
    // 참가자도 남이 뽑은 카드를 받지 않는다
    const other = actor === host ? guest : host;
    expect(other.sent.flatMap(m => m.data?.lastAction?.events ?? []).filter(e => e.cards)).toEqual([]);
    expect(actor.sent.flatMap(m => m.data?.lastAction?.events ?? []).filter(e => e.cards)).toHaveLength(1);
  });

  it(`관전자는 ${CONFIG.MAX_SPECTATORS}명까지다`, async () => {
    const { ctx, room } = await started();
    const specs = Array.from({ length: CONFIG.MAX_SPECTATORS + 1 }, () => fakeWs(ctx, 'ABC123'));
    for (const s of specs) await say(room, s, ACTION.SPECTATE);
    expect(specs.filter(s => s.eventsOf(EVENT.SPECTATE_JOINED).length)).toHaveLength(CONFIG.MAX_SPECTATORS);
    expect(specs.at(-1).last().data.code).toBe(ERROR_CODE.SPECTATORS_FULL);
  });

  it('방이 없는 코드로 여러 번 관전하면 끊는다', async () => {
    const ctx = fakeCtx();
    const room = new GameRoom(ctx, {});
    const ws = fakeWs(ctx, 'FFFFFF');
    for (let i = 0; i < CONFIG.SPECTATE_FAIL_MAX; i++) await say(room, ws, ACTION.SPECTATE);
    expect(ws.eventsOf(EVENT.ERROR).every(m => m.data.code === ERROR_CODE.ROOM_NOT_FOUND)).toBe(true);
    expect(ws.open).toBe(false);
  });

  it('사람이 다 나가면 관전자에게 방이 닫혔다고 알린다', async () => {
    const { ctx, room, host, guest } = await started();
    const spec = fakeWs(ctx, 'ABC123');
    await say(room, spec, ACTION.SPECTATE);
    await say(room, host, ACTION.LEAVE_ROOM);
    await say(room, guest, ACTION.LEAVE_ROOM);
    expect(spec.last().data.code).toBe(ERROR_CODE.ROOM_CLOSED);
  });
});
