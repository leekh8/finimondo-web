/**
 * 보는 사람별로 이벤트에서 손패를 걸러낸다. Node 서버(ws/handler.js)와 worker(game-room.js)가 같이 쓴다.
 *
 * GameState 가 돌려주는 이벤트에는 손패가 실린 것이 있다.
 *  - drew          뽑은 카드(cards). 뽑은 본인만 본다
 *  - colorRoulette 대상의 손패(hand). 공개는 색을 고른 뒤 revealHand 로 하므로 아무에게도 보내지 않는다
 *  - revealHand    룰렛 대상의 손패. 규칙상 참가자에게 공개한다. 관전자에게는 보내지 않는다
 *
 * 종전에는 이벤트를 그대로 방 전체에 보내, 남이 뽑은 카드와 룰렛 대상의 손패가 모두에게 갔다
 * (통합 검사 fullgame.test.js 에서 20판에 2,946건).
 *
 * @param {Array} events
 * @param {string|null} viewerId  받는 사람의 playerId. 관전자는 null
 * @param {string|null} actorId   이 이벤트를 만든 사람
 */
export function eventsFor(events = [], viewerId = null, actorId = null) {
  return events.map(e => {
    if (!e || typeof e !== 'object') return e;
    if (e.type === 'drew' && 'cards' in e) {
      if (viewerId && viewerId === actorId) return e;
      const { cards, ...rest } = e;
      return rest;
    }
    if (e.type === 'colorRoulette' && 'hand' in e) {
      const { hand, ...rest } = e;
      return rest;
    }
    if (e.type === 'revealHand' && 'hand' in e) {
      if (viewerId) return e;
      const { hand, ...rest } = e;
      return { ...rest, handCount: hand.length };
    }
    return e;
  });
}
