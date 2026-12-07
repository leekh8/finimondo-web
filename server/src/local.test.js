import { describe, it, expect, vi, afterEach } from 'vitest';
import { openLocalSocket } from '../../client/src/local/localSocket.js';
import { ACTION, EVENT } from '../../shared/protocol.js';

afterEach(() => vi.useRealTimers());

const start = (got) => {
  const s = openLocalSocket(raw => got.push(JSON.parse(raw)));
  s.send(JSON.stringify({ action: ACTION.CREATE_ROOM, payload: { playerName: '나', solo: true, botCount: 3 } }));
  return s;
};

describe('혼자 하기 (서버 없이)', () => {
  it('네트워크 없이 시작해 게임이 끝까지 간다', () => {
    vi.useFakeTimers();
    const got = [];
    const s = start(got);
    vi.advanceTimersByTime(1);
    expect(got.slice(0, 2).map(m => m.event)).toEqual([EVENT.ROOM_CREATED, EVENT.GAME_STARTED]);
    expect(got[1].data.state.players).toHaveLength(4);
    // 사람은 가만히 있으면 시간 초과로 자동 진행된다
    for (let i = 0; i < 20000 && !got.some(m => m.event === EVENT.GAME_OVER); i++) vi.advanceTimersByTime(5000);
    expect(got.some(m => m.event === EVENT.GAME_OVER)).toBe(true);
    s.close();
  });

  it('닫으면 봇이 더 두지 않는다', () => {
    vi.useFakeTimers();
    const got = [];
    const s = start(got);
    vi.advanceTimersByTime(1);
    s.close();
    const n = got.length;
    vi.advanceTimersByTime(120_000);
    expect(got.length).toBe(n);
  });
});
