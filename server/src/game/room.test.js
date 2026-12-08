import { describe, it, expect, vi, afterEach } from 'vitest';
import { Room, RoomManager, ROOM_TTL_MS, genRoomCode, genToken } from './room.js';

describe('토큰 / 방 코드 생성', () => {
  it('재접속 토큰은 128bit(hex 32자)다', () => {
    // 회귀 방지: 종전 genCode(len)은 len을 무시하고 6자(24bit)만 반환해
    // 브루트포스가 가능했다. 방 코드와 같은 강도로 돌아가면 이 테스트가 깨진다.
    expect(genToken()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('방 코드는 공유용으로 짧게 6자를 유지한다', () => {
    expect(genRoomCode()).toMatch(/^[0-9A-F]{6}$/);
  });

  it('토큰은 매번 달라야 한다', () => {
    const set = new Set(Array.from({ length: 500 }, () => genToken()));
    expect(set.size).toBe(500);
  });

  it('호스트·참가자·봇 모두 강한 토큰을 받는다', () => {
    const room = new Room('host1', '호스트', 4);
    const joined = room.join('p2', '손님');
    const bot = room.addBot('AI 1');

    expect(room.playerById('host1').token).toMatch(/^[0-9a-f]{32}$/);
    expect(joined.token).toMatch(/^[0-9a-f]{32}$/);
    expect(room.playerById(bot.id).token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('verifyToken은 틀린 토큰을 거부한다', () => {
    const room = new Room('host1', '호스트', 4);
    const real = room.playerById('host1').token;
    expect(room.verifyToken('host1', real)).toBe(true);
    expect(room.verifyToken('host1', genToken())).toBe(false);
    expect(room.verifyToken('host1', '')).toBe(false);
  });
});

describe('RoomManager', () => {
  it('방 코드가 겹쳐 기존 방을 덮어쓰지 않는다', () => {
    const mgr = new RoomManager();
    const rooms = Array.from({ length: 300 }, (_, i) => mgr.create(`h${i}`, `p${i}`, 4));
    expect(mgr.rooms.size).toBe(300);
    // 생성 직후 받은 방이 그대로 조회돼야 한다(덮어쓰기 = 남의 방 소멸)
    for (const r of rooms) expect(mgr.get(r.id)).toBe(r);
  });
});

describe('방 만료', () => {
  afterEach(() => vi.useRealTimers());

  it('닫은 방의 만료 타이머가 같은 코드로 새로 만든 방을 지우지 않는다', () => {
    vi.useFakeTimers();
    const mgr = new RoomManager();
    const old = mgr.create('a', '가', 4, 'ABC123');
    vi.advanceTimersByTime(ROOM_TTL_MS / 2);
    mgr.remove(old.id);
    const fresh = mgr.create('b', '나', 4, 'ABC123');
    expect(fresh.id).toBe('ABC123');
    vi.advanceTimersByTime(ROOM_TTL_MS / 2 + 1000);   // 옛 방이 예약했던 시각을 지난다
    expect(mgr.get('ABC123')).toBe(fresh);
    vi.advanceTimersByTime(ROOM_TTL_MS / 2);           // 새 방 자신의 만료
    expect(mgr.get('ABC123')).toBeUndefined();
  });

  it('만료 시각에 아직 쓰는 방은 지우지 않고, 다 떠난 뒤 다음 만료 때 지운다', () => {
    vi.useFakeTimers();
    let used = true;
    const mgr = new RoomManager({ inUse: () => used });
    const room = mgr.create('a', '가', 4);
    vi.advanceTimersByTime(ROOM_TTL_MS * 3);
    expect(mgr.get(room.id)).toBe(room);
    used = false;
    vi.advanceTimersByTime(ROOM_TTL_MS);
    expect(mgr.get(room.id)).toBeUndefined();
  });

  it('remove 는 걸려 있던 타이머를 모두 끈다', () => {
    vi.useFakeTimers();
    const mgr = new RoomManager();
    const room = mgr.create('a', '가', 4);
    room._turnTimer = setTimeout(() => {}, 10_000);
    room._botTimer  = setTimeout(() => {}, 10_000);
    expect(vi.getTimerCount()).toBe(3);
    mgr.remove(room.id);
    expect(vi.getTimerCount()).toBe(0);
  });
});
