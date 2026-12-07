import { describe, it, expect } from 'vitest';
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
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '규주' });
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
    send(host, rooms, clients, ACTION.CREATE_ROOM, { playerName: '규주' });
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
