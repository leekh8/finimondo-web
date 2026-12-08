import { describe, it, expect, vi, afterEach } from 'vitest';
import { openLocalSocket } from '../../client/src/local/localSocket.js';
import { ACTION, EVENT } from '../../shared/protocol.js';
import { GameState } from './game/state.js';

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
    // 닫힌 소켓은 받은 메시지를 버리므로 받은 수로는 알 수 없다. 서버 쪽 수 두기 호출을 직접 센다
    vi.useFakeTimers();
    const moves = ['playCard', 'drawCard', 'chooseColor', 'chooseSwap'].map(m => vi.spyOn(GameState.prototype, m));
    const calls = () => moves.reduce((n, m) => n + m.mock.calls.length, 0);
    try {
      const got = [];
      const s = start(got);
      // 사람이 시간 초과로 넘기고 봇들이 몇 수 두게 한다 (센 값이 살아 있는지 먼저 본다)
      vi.advanceTimersByTime(30_000);
      expect(calls()).toBeGreaterThan(0);
      s.close();
      const n = calls();
      vi.advanceTimersByTime(120_000);
      expect(calls()).toBe(n);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      moves.forEach(m => m.mockRestore());
    }
  });
});
