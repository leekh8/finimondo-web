import { describe, it, expect } from 'vitest';
import {
  STATS_KEY, STATS_VERSION, MAX_GAMES,
  rankPlayers, makeRecord, validRecord, loadStats, recordGame, clearStats, summarize, saveResult,
} from '../../client/src/lib/stats.js';
import { sceneForSnapshot } from '../../client/src/lib/scene.js';
import { CONFIG } from '../../shared/protocol.js';

// 화면 전적(client/src/lib/stats.js). localStorage 대신 같은 모양의 메모리 저장소로 본다
function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    raw: () => m.get(STATS_KEY),
  };
}

const game = {
  winnerId: 'w',
  players: [
    { id: 'me', name: '나', handCount: 5, eliminated: false },
    { id: 'w',  name: '가', handCount: 0, eliminated: false },
    { id: 'x',  name: '다', handCount: 30, eliminated: true },
    { id: 'y',  name: 'AI 1', handCount: 27, eliminated: true, isBot: true },
  ],
};

describe('순위', () => {
  it('승자, 생존자(손패 적은 순), 늦게 탈락한 사람 순이다', () => {
    const r = rankPlayers(game.players, 'w', ['y', 'x']);
    expect(r.map(p => [p.id, p.rank])).toEqual([['w', 1], ['me', 2], ['x', 3], ['y', 4]]);
  });
});

describe('기록과 요약', () => {
  it('한 판을 저장하고 승률, 최근 판, 상대별 전적을 낸다', () => {
    const s = mem();
    recordGame(makeRecord({ game, myId: 'me', roomId: 'ABC123', eliminatedOrder: ['y', 'x'], now: 1000 }), s);
    recordGame(makeRecord({ game: { ...game, winnerId: 'me' }, myId: 'me', roomId: 'DEF456', eliminatedOrder: ['y', 'x'], now: 2000 }), s);

    const st = loadStats(s);
    expect(JSON.parse(s.raw()).v).toBe(STATS_VERSION);
    expect(st.games).toHaveLength(2);
    const sum = summarize(st.games);
    expect(sum).toMatchObject({ played: 2, wins: 1, winRate: 0.5 });
    expect(sum.recent[0].at).toBe(2000);
    const ga = sum.rivals.find(r => r.name === '가');
    expect(ga).toMatchObject({ games: 2, ahead: 1, behind: 1, bot: false });
    expect(sum.rivals.find(r => r.name === 'AI 1').bot).toBe(true);
  });

  it('같은 판은 두 번 넣지 않는다 (결과 메시지가 다시 와도)', () => {
    const s = mem();
    const rec = makeRecord({ game, myId: 'me', roomId: 'ABC123', now: 1000 });
    recordGame(rec, s); recordGame(rec, s);
    expect(loadStats(s).games).toHaveLength(1);
  });

  it(`${MAX_GAMES}판을 넘으면 오래된 것부터 버린다`, () => {
    const s = mem();
    for (let i = 0; i < MAX_GAMES + 5; i++)
      recordGame(makeRecord({ game, myId: 'me', roomId: `R${i}`, now: 1000 + i }), s);
    const g = loadStats(s).games;
    expect(g).toHaveLength(MAX_GAMES);
    expect(g[0].at).toBe(1005);
  });

  it('내가 없는 판(관전)은 기록하지 않는다', () => {
    expect(makeRecord({ game, myId: null, roomId: 'A' })).toBeNull();
    expect(makeRecord({ game, myId: 'zz', roomId: 'A' })).toBeNull();
  });

  it('지우면 빈 전적이다', () => {
    const s = mem();
    recordGame(makeRecord({ game, myId: 'me', roomId: 'A', now: 1 }), s);
    clearStats(s);
    expect(loadStats(s).games).toEqual([]);
  });
});

describe('깨진 값 방어', () => {
  it.each([
    ['JSON 아님', '{not json'],
    ['다른 판 형식', JSON.stringify({ v: 99, games: [] })],
    ['games 가 배열 아님', JSON.stringify({ v: 1, games: 'x' })],
    ['null', 'null'],
  ])('%s 이면 빈 전적으로 읽는다', (_, raw) => {
    expect(loadStats(mem({ [STATS_KEY]: raw }))).toEqual({ v: STATS_VERSION, games: [] });
  });

  it('틀린 기록만 버리고 나머지는 살린다', () => {
    const good = makeRecord({ game, myId: 'me', roomId: 'A', now: 1000 });
    const bad = [
      { ...good, rank: 0 },
      { ...good, rank: 9 },
      { ...good, players: 99 },
      { ...good, at: 'yesterday' },
      { ...good, at: Date.now() + 10 * 86_400_000 },
      { ...good, opponents: [] },
      { ...good, opponents: good.opponents.map(o => ({ ...o, name: '   ' })) },
      { ...good, id: 'x'.repeat(500) },
      'string', 42, null, [],
    ];
    const st = loadStats(mem({ [STATS_KEY]: JSON.stringify({ v: 1, games: [...bad, good] }) }));
    expect(st.games).toEqual([good]);
  });

  it('이름은 길이를 다시 자르고 제어 문자를 뺀다. won 은 순위에서 다시 계산한다', () => {
    const good = makeRecord({ game, myId: 'me', roomId: 'A', now: 1000 });
    const forged = { ...good, won: true, opponents: good.opponents.map((o, i) => (i ? o : { ...o, name: `\u0007<b>${'가'.repeat(50)}` })) };
    const r = validRecord(forged);
    expect(r.won).toBe(false);
    expect(r.opponents[0].name.length).toBe(CONFIG.NAME_MAX_LEN);
    expect(r.opponents[0].name.startsWith('<b>')).toBe(true);   // 글자로만 그리므로 지우지 않는다
  });

  it('저장소가 없거나 던져도 멈추지 않는다', () => {
    const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('x'); } };
    expect(loadStats(null).games).toEqual([]);
    expect(loadStats(throwing).games).toEqual([]);
    expect(() => recordGame(makeRecord({ game, myId: 'me', roomId: 'A' }), throwing)).not.toThrow();
    expect(() => clearStats(throwing)).not.toThrow();
  });
});

describe('손상된 이름과 판 종료 처리', () => {
  it('이름이 문자열이 아닌 기록({"toString":null} 등)은 그 건만 버리고 전적을 연다', () => {
    const good = makeRecord({ game, myId: 'me', roomId: 'A', now: 1000 });
    const raw = JSON.stringify({ v: 1, games: [good] }).replace('"games":[', `"games":[${JSON.stringify({ ...good, id: 'bad' }).replace('"name":"가"', '"name":{"toString":null}')},`);
    expect(raw).toContain('{"toString":null}');
    const st = loadStats(mem({ [STATS_KEY]: raw }));
    expect(st.games).toEqual([good]);
    expect(() => summarize(st.games)).not.toThrow();
    for (const name of [{ toString: null }, 42, ['가'], null]) {
      expect(validRecord({ ...good, opponents: good.opponents.map((o, i) => (i ? o : { ...o, name })) })).toBeNull();
    }
  });

  it('saveResult 는 저장소가 손상돼 있어도 던지지 않고, 성한 기록은 저장한다', () => {
    const good = makeRecord({ game, myId: 'me', roomId: 'A', now: 1000 });
    const raw = JSON.stringify({ v: 1, games: [{ ...good, id: 'bad', opponents: [{ name: { toString: null }, rank: 1 }] }] });
    const s = mem({ [STATS_KEY]: raw });
    expect(saveResult({ game, myId: 'me', roomId: 'B' }, s)).toBe(true);
    expect(loadStats(s).games.map(g => g.id)).toEqual(['B:w']);
    // 관전, 내가 없는 판, 던지는 저장소는 false 로 끝난다
    expect(saveResult({ game, myId: 'me', roomId: 'C', spectator: true }, s)).toBe(false);
    expect(saveResult({ game, myId: 'nobody', roomId: 'C' }, s)).toBe(false);
    const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
    expect(() => saveResult({ game, myId: 'me', roomId: 'D' }, throwing)).not.toThrow();
  });

  it('재접속 스냅숏이 끝난 판(승자 있음)이면 결과 화면으로 간다', () => {
    expect(sceneForSnapshot({ status: 'playing' })).toBe('game');
    expect(sceneForSnapshot({ status: 'ended', winnerId: 'w' })).toBe('result');
    expect(sceneForSnapshot({ status: 'ended', winnerId: null })).toBe('lobby');
    expect(sceneForSnapshot({ status: 'lobby' })).toBe('lobby');
    expect(sceneForSnapshot(null)).toBe('lobby');
  });
});
