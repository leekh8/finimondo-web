import { describe, it, expect, vi, afterEach } from 'vitest';
import { Room } from './room.js';
import { turnDelayMs } from './state.js';
import { CONFIG } from '../../../shared/protocol.js';
import { computeBotMove, chooseBotColor, chooseBotSwapTarget } from './bot.js';

/** 판 위의 카드 총량 — 어떤 수를 두든 절대 변하지 않아야 한다 */
function totalCards(game) {
  return game.players.reduce((n, p) => n + p.hand.length, 0)
       + game.deck.length + game.discardPile.length;
}

function pendingActorId(game) {
  if (game.waitingFor === 'roulette_color') return game.rouletteTargetId;
  return game.currentPlayer?.id ?? null;
}

function botStep(game, actorId) {
  const actor = game.playerById(actorId);
  if (game.waitingFor === 'swap') return game.chooseSwap(actorId, chooseBotSwapTarget(game, actorId));
  if (game.waitingFor?.includes('color')) return game.chooseColor(actorId, chooseBotColor(actor.hand));
  const move = computeBotMove(game, actorId);
  return move.kind === 'play'
    ? game.playCard(actorId, move.cardId, move.chosenColor ?? null)
    : game.drawCard(actorId);
}

function newAutoGame() {
  const room = new Room('p1', '호스트', 4);
  room.addBot('AI 1'); room.addBot('AI 2'); room.addBot('AI 3');
  room.startGame('p1');
  room.game.players.forEach(p => { p.isBot = true; });
  return room.game;
}

describe('덱 보충', () => {
  it('덱에 남아 있던 카드를 버리지 않는다', () => {
    // 회귀 방지: _replenishDeck이 shuffle(discardPile)을 "대입"하던 시절,
    // 보충 시점에 덱에 남아 있던 카드(최대 4장)가 매번 조용히 사라졌다.
    const game = newAutoGame();
    const before = totalCards(game);

    // 덱을 고갈 직전까지 밀어넣어 보충을 강제한다
    game.discardPile.push(...game.deck.splice(0, game.deck.length - 4));
    expect(game.deck.length).toBe(4);

    game._replenishDeck();
    expect(totalCards(game)).toBe(before);
    expect(game.deck.length).toBeGreaterThan(4);
  });
});

describe('게임 전체 진행', () => {
  it('완주할 때까지 카드 총량이 보존된다 (20판)', () => {
    for (let i = 0; i < 20; i++) {
      const game = newAutoGame();
      const base = totalCards(game);
      let moves = 0;

      while (game.status === 'playing' && moves < 3000) {
        const actorId = pendingActorId(game);
        let r = botStep(game, actorId);
        if (!r?.ok && !game.waitingFor) r = game.drawCard(actorId);
        expect(r?.ok, `${moves}수째 진행 불가`).toBe(true);
        expect(totalCards(game), `${moves}수째 카드 총량 변화`).toBe(base);
        moves++;
      }

      expect(game.status).toBe('ended');
      expect(game.winnerId).toBeTruthy();
    }
  });
});

describe('직렬화 (Durable Object 최면 대비)', () => {
  it('JSON 왕복 후에도 게임이 그대로 이어진다', () => {
    const room = new Room('p1', '호스트', 4);
    room.addBot('AI 1');
    room.startGame('p1');
    room.game.players.forEach(p => { p.isBot = true; });

    const before = totalCards(room.game);
    const restored = Room.fromJSON(JSON.parse(JSON.stringify(room)));

    expect(totalCards(restored.game)).toBe(before);
    expect(restored.playerById('p1').token).toHaveLength(32);
    expect(restored.game.currentPlayer.id).toBe(room.game.currentPlayer.id);
    // 프로토타입이 복원돼 메서드가 살아 있어야 한다
    expect(typeof restored.game.playCard).toBe('function');
    expect(restored.game.snapshot('p1').players).toHaveLength(2);
  });
});

// ── 통합 검사(fullgame.test.js)가 찾은 버그 3건의 회귀 방지 ─────────────
describe('통합 검사가 찾은 버그', () => {
  function fourPlayers() {
    const room = new Room('a', '가', 4);
    room.join('b', '나'); room.join('c', '다'); room.join('d', '라');
    room.startGame('a');
    const g = room.game;
    g.direction = 1;
    g.turnIndex = 0;
    g.waitingFor = null;
    g.pendingDraw = null;
    return g;
  }
  const num = (id, color, value) => ({ id, type: 'number', color, value });

  it('덱이 5~9장일 때 +10 을 받아도 10장을 다 받는다', () => {
    const g = fourPlayers();
    const base = totalCards(g);
    // 덱 6장, 나머지는 버린 더미로
    g.discardPile.push(...g.deck.splice(0, g.deck.length - 6));
    g.pendingDraw = { count: 10, sourceType: 'wild_draw_ten' };
    const me = g.currentPlayer;
    const before = me.hand.length;
    expect(g.drawCard(me.id).ok).toBe(true);
    expect(me.hand.length).toBe(before + 10);
    expect(totalCards(g)).toBe(base);
  });

  it.each([[1, 'c'], [-1, 'a']])('방향 %i: 뽑다가 탈락하면 그 자리 다음 사람(%s) 차례다', (dir, next) => {
    const g = fourPlayers();
    g.direction = dir;
    g.turnIndex = 1;                       // 나(b) 차례
    const b = g.playerById('b');
    while (b.hand.length < 25) b.hand.push(g.deck.pop());
    g.pendingDraw = { count: 2, sourceType: 'draw_two' };
    const r = g.drawCard('b');
    expect(r.events.map(e => e.type)).toContain('eliminated');
    // 종전에는 순방향일 때 c 를 건너뛰고 d 로 갔다
    expect(g.currentPlayer.id).toBe(next);
  });

  it.each([
    ['전원 쉼', { type: 'skip_all', color: 'red', value: null }],
    ['10(한 번 더)', num(9001, 'red', 10)],
    ['0(돌리기)', num(9002, 'red', 0)],
    ['7(교환)', num(9003, 'red', 7)],
  ])('마지막 카드가 %s 이면 바로 이긴다', (_, card) => {
    const g = fourPlayers();
    const a = g.playerById('a');
    const last = { id: card.id ?? 9000, ...card };
    g.deck.push(...a.hand);                // 카드 총량은 유지
    a.hand = [last];
    g.discardPile.push({ id: 9100, type: 'number', color: 'red', value: 3 });
    g.currentColor = 'red';
    const r = g.playCard('a', last.id);
    expect(r.ok).toBe(true);
    expect(r.events.map(e => e.type)).toContain('gameOver');
    expect(g.status).toBe('ended');
    expect(g.winnerId).toBe('a');
    expect(g.waitingFor).toBeNull();
  });
});

describe('7(교환)', () => {
  afterEach(() => vi.useRealTimers());

  function sevenPlayed() {
    const room = new Room('a', '가', 3);
    room.join('b', '나'); room.join('c', '다');
    room.startGame('a');
    const g = room.game;
    g.direction = 1; g.turnIndex = 0; g.pendingDraw = null; g.waitingFor = null;
    g.discardPile.push({ id: 99003, type: 'number', color: 'red', value: 3 });
    g.currentColor = 'red';
    g.playerById('a').hand.push({ id: 99007, type: 'number', color: 'red', value: 7 });
    return g;
  }

  it('자기 자신을 교환 대상으로 고르면 거절하고 고르기 대기를 유지한다', () => {
    const g = sevenPlayed();
    expect(g.playCard('a', 99007).ok).toBe(true);
    const hand = g.playerById('a').hand;
    const r = g.chooseSwap('a', 'a');
    expect(r.ok).toBe(false);
    expect(g.waitingFor).toBe('swap');
    expect(g.currentPlayer.id).toBe('a');
    expect(g.playerById('a').hand).toBe(hand);
    expect(g.chooseSwap('a', 'b').ok).toBe(true);
  });

  it('교환 대상을 고르는 단계에 들어가면 차례 시작 시각을 새로 잡는다', () => {
    vi.useFakeTimers();
    const g = sevenPlayed();
    const started = g.turnStartedAt;
    vi.advanceTimersByTime((CONFIG.TURN_TIME_LIMIT - 1) * 1000);
    g.playCard('a', 99007);
    expect(g.turnStartedAt).toBe(Date.now());
    expect(g.turnStartedAt - started).toBe((CONFIG.TURN_TIME_LIMIT - 1) * 1000);
  });
});

describe('차례 마감 (turnDelayMs)', () => {
  const LIMIT = CONFIG.TURN_TIME_LIMIT * 1000;
  it('시작 시각부터 제한 시간까지 남은 시간이다', () => {
    expect(turnDelayMs({ turnStartedAt: 1000 }, 1000)).toBe(LIMIT);
    expect(turnDelayMs({ turnStartedAt: 1000 }, 6000)).toBe(LIMIT - 5000);
  });
  it('시작 시각이 없거나 이미 지났으면 지금부터 제한 시간을 준다 (바로 시간 초과가 나지 않게)', () => {
    expect(turnDelayMs({ turnStartedAt: null }, 5000)).toBe(LIMIT);
    expect(turnDelayMs({ turnStartedAt: 0 }, LIMIT + 1)).toBe(LIMIT);
    expect(turnDelayMs({ turnStartedAt: 10_000 }, 0)).toBe(LIMIT);   // 시계가 거꾸로 가도 제한을 넘지 않는다
  });
});
