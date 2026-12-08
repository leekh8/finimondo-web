import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { ACTION, CARD_TYPE, CONFIG } from '../../../shared/protocol.js';
import { canPlay, isDrawCard, needsColorChoice } from '../../../server/src/game/rules.js';
import { useGameStore } from '../store/gameStore.js';
import { useWebSocket, leaveGame } from '../hooks/useWebSocket.js';
import { useSound } from '../hooks/useSound.js';
import Card, { CardBack, cardDescription, cardName } from './Card.jsx';
import { ELEMENT, Mark } from './Element.jsx';
import TurnTimer from './TurnTimer.jsx';
import ColorPicker from './ColorPicker.jsx';
import SwapPicker from './SwapPicker.jsx';
import ChatBox from './ChatBox.jsx';
import RulesModal from './RulesModal.jsx';
import { flyFrom, flyTo, vibrate, reducedMotion } from '../lib/motion.js';

const MAX = CONFIG.MAX_HAND_SIZE;
const MAX_FLIGHTS = 6;   // 한 번에 날리는 카드 뒷면 수 (+20 을 받아도 6장만 보인다)

/** 더미에서 누군가에게 날아가는 카드 뒷면 한 장. 끝나면 스스로 치운다 */
function Flight({ from, to, delay, onDone }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const a = flyTo(ref.current, from, to, { delay });
    if (!a) { onDone(); return undefined; }
    a.onfinish = onDone;
    a.oncancel = onDone;
    return () => { a.onfinish = a.oncancel = null; a.cancel(); };
  }, []);
  return (
    <span ref={ref} aria-hidden="true" className="fixed z-40 pointer-events-none" style={{ left: from.left, top: from.top }}>
      <CardBack size="lg" />
    </span>
  );
}

export default function GameScreen() {
  const game = useGameStore(s => s.game);
  return game ? <Board game={game} /> : <p className="m-auto text-soft">게임을 불러오는 중</p>;
}

function Board({ game }) {
  const { emit }        = useWebSocket();
  const { play }        = useSound();
  const lastAction      = useGameStore(s => s.lastAction);
  const myId            = useGameStore(s => s.myId);
  const soundEnabled    = useGameStore(s => s.soundEnabled);
  const toggleSound     = useGameStore(s => s.toggleSound);
  const selectedCardId  = useGameStore(s => s.selectedCardId);
  const selectCard      = useGameStore(s => s.selectCard);
  const deselectCard    = useGameStore(s => s.deselectCard);
  const chatOpen        = useGameStore(s => s.chatOpen);
  const chatUnread      = useGameStore(s => s.chatUnread);
  const openChat        = useGameStore(s => s.openChat);
  const closeChat       = useGameStore(s => s.closeChat);
  const spectator       = useGameStore(s => s.spectator);
  const spectators      = useGameStore(s => s.spectators);

  const [pendingCardId, setPendingCardId] = useState(null);   // 색을 고르는 중인 와일드
  const [drawAnim,      setDrawAnim]      = useState(false);
  const [showRules,     setShowRules]     = useState(false);

  // 보낸 수의 답이 올 때까지 잠근다. 「한 번 더」 카드를 내고 바로 뽑기를 누르면 새 차례까지 넘어갔다
  const [sent, setSent] = useState(false);
  const notification = useGameStore(s => s.notification);
  useEffect(() => setSent(false), [game, notification]);

  const prevTurnId  = useRef(null);
  const prevHandLen = useRef(null);

  // 연출용 자리. 카드가 어디서 어디로 날아가는지 화면 위치로 잰다
  const pileRef   = useRef(null);
  const deckRef   = useRef(null);
  const handRef   = useRef(null);
  const otherRefs = useRef(new Map());   // playerId → 상대 칸
  const launch    = useRef(null);         // 내가 낸 카드의 손패 위치 { id, rect }
  const prevTopId = useRef(game.topCard?.id);
  const [flights, setFlights] = useState([]);

  const me       = game.players.find(p => p.id === myId);
  const myHand   = me?.hand ?? [];
  const others   = game.players.filter(p => p.id !== myId);
  const isMyTurn = game.currentPlayerId === myId;
  const canAct   = isMyTurn && !game.waitingFor;
  const current  = game.players.find(p => p.id === game.currentPlayerId);

  // 서버와 같은 함수로 판정한다 (중첩 중에는 와일드도 못 낼 수 있다)
  const ok        = card => canPlay(card, game.topCard, game.currentColor, game.pendingDraw);
  const okCount   = canAct ? myHand.filter(ok).length : 0;
  const selected  = canAct ? myHand.find(c => c.id === selectedCardId) : null;
  const canSubmit = !!selected && ok(selected);
  const drawN     = game.pendingDraw?.count || 1;
  const drawKills = canAct && myHand.length + drawN > MAX;

  // 내 차례 사운드. 차례가 넘어가면 고르던 것을 치운다
  useEffect(() => {
    if (isMyTurn && prevTurnId.current !== game.currentPlayerId) {
      play('myTurn');
      vibrate([40, 60, 40]);   // 지원하는 휴대폰만. 움직임 줄이기면 하지 않는다
    }
    if (!isMyTurn) { setPendingCardId(null); deselectCard(); }
    prevTurnId.current = game.currentPlayerId;
  }, [game.currentPlayerId]);

  // 카드 뽑기 사운드 + 애니, 손패 1장 알림.
  // 끄는 타이머는 하나만 둔다. 400ms 안에 또 뽑으면 앞 타이머가 뒤 연출을 일찍 끄고, 화면을 떠난 뒤에도 남았다
  const drawAnimTimer = useRef(null);
  useEffect(() => () => clearTimeout(drawAnimTimer.current), []);
  useEffect(() => {
    if (prevHandLen.current !== null && myHand.length > prevHandLen.current) {
      play('drawCard');
      setDrawAnim(true);
      clearTimeout(drawAnimTimer.current);
      drawAnimTimer.current = setTimeout(() => { drawAnimTimer.current = null; setDrawAnim(false); }, 400);
    }
    if (myHand.length === 1) play('uno');
    prevHandLen.current = myHand.length;
  }, [myHand.length]);

  // 남이 낸 카드 사운드
  useEffect(() => {
    const card = lastAction?.topCard;
    if (!card || lastAction.actorId === myId) return;
    if (isDrawCard(card)) play('attackCard');
    else if (card.type === CARD_TYPE.SKIP || card.type === CARD_TYPE.SKIP_ALL) play('skip');
    else if (card.type === CARD_TYPE.REVERSE) play('rotate');
    else play('playCard');
  }, [lastAction]);

  // 맨 위 카드가 바뀌면 낸 사람 쪽에서 더미로 날아오게 한다
  useLayoutEffect(() => {
    const id = game.topCard?.id;
    if (id === prevTopId.current) return;
    prevTopId.current = id;
    const actor = lastAction?.actorId;
    let from = null;
    if (launch.current?.id === id) from = launch.current.rect;
    else if (actor && actor !== myId) from = otherRefs.current.get(actor)?.getBoundingClientRect();
    launch.current = null;
    if (!from && pileRef.current) {
      // 어디서 왔는지 모르면 아래에서 살짝 올라온다
      const r = pileRef.current.getBoundingClientRect();
      from = { left: r.left, top: r.top + 24, width: r.width, height: r.height };
    }
    flyFrom(pileRef.current, from);
  }, [game.topCard?.id]);

  // 누가 뽑으면 더미에서 그 사람 쪽으로 카드 뒷면이 날아간다
  useEffect(() => {
    if (!lastAction || reducedMotion()) return;
    const n = (lastAction.events ?? [])
      .filter(e => e.type === 'drew' || e.type === 'drewPending')
      .reduce((k, e) => k + (Number(e.count) || 0), 0);
    if (!n || !deckRef.current) return;
    const actor = lastAction.actorId;
    const target = actor === myId ? handRef.current : otherRefs.current.get(actor);
    if (!target) return;
    const from = deckRef.current.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const stamp = Date.now();
    setFlights(fs => [...fs, ...Array.from({ length: Math.min(n, MAX_FLIGHTS) }, (_, i) => ({ key: `${stamp}-${i}`, from, to, delay: i * 70 }))]);
  }, [lastAction]);

  function submit(card, chosenColor = null) {
    if (needsColorChoice(card) && !chosenColor) { setPendingCardId(card.id); return; }
    if (sent) return;
    setSent(true);
    const el = handRef.current?.querySelector(`[data-card-id="${card.id}"]`);
    launch.current = el ? { id: card.id, rect: el.getBoundingClientRect() } : null;
    play(chosenColor ? 'colorChosen' : 'playCard');
    emit(ACTION.PLAY_CARD, { cardId: card.id, chosenColor });
    setPendingCardId(null);
    deselectCard();
  }

  function tapCard(card) {
    if (!canAct) return;
    if (selectedCardId === card.id && ok(card)) submit(card);
    else selectCard(card.id);
  }

  function draw() {
    if (!canAct || sent) return;
    setSent(true);
    deselectCard();
    emit(ACTION.DRAW_CARD, {});
  }

  const status =
    spectator                     ? `관전 중. ${current?.name ?? ''} 차례`
    : me?.eliminated              ? `탈락했습니다. ${current?.name ?? ''} 차례`
    : !isMyTurn                   ? `${current?.name ?? ''} 차례`
    : game.waitingFor             ? '선택을 기다리는 중'
    : game.pendingDraw && okCount ? `내 차례. 받아넘길 카드 ${okCount}장`
    : game.pendingDraw            ? '내 차례. 받아넘길 카드가 없습니다'
    : okCount                     ? `내 차례. 낼 수 있는 카드 ${okCount}장`
    :                               '내 차례. 낼 카드가 없습니다';

  // 고른 카드 설명, 아니면 손패 경고
  const note =
    selected              ? [cardName(selected), canSubmit ? cardDescription(selected) : '지금은 낼 수 없습니다'].filter(Boolean).join('. ')
    : drawKills           ? '뽑으면 탈락합니다'
    : me?.eliminated      ? ''
    : myHand.length === 1 ? 'ULTIMA! 한 장 남았습니다'
    : myHand.length >= 15 ? `손패 ${myHand.length}장. ${MAX + 1 - myHand.length}장 더 받으면 탈락합니다`
    : '';

  const pendingCard = canAct ? myHand.find(c => c.id === pendingCardId) : null;
  const mustSwap    = isMyTurn && game.waitingFor === 'swap';
  const mustColor   = isMyTurn && game.waitingFor === 'color';
  const roulette    = game.waitingFor === 'roulette_color' && game.rouletteTargetId === myId;
  const color       = ELEMENT[game.currentColor];
  const chooseColor = c => { play('colorChosen'); emit(ACTION.CHOOSE_COLOR, { color: c }); };

  return (
    <div className="board">
      <div className="board-tools">
        <button onClick={() => { if (spectator || window.confirm('게임에서 나갈까요?')) leaveGame(); }} className="tool">나가기</button>
        <span className="mr-auto px-2 text-sm text-soft">{spectators > 0 && `관전 ${spectators}명`}</span>
        <button onClick={chatOpen ? closeChat : openChat} aria-expanded={chatOpen} className="tool">
          채팅{chatUnread > 0 && <b className="ml-1 text-sulfur">{chatUnread}</b>}
        </button>
        <button onClick={() => setShowRules(true)} className="tool">규칙</button>
        <button onClick={toggleSound} className="tool">{soundEnabled ? '소리 끄기' : '소리 켜기'}</button>
      </div>

      {/* 상대. 막대는 탈락선(25장)까지 찬 정도 */}
      <ul className="board-others" style={{ '--cols': others.length > 4 ? Math.ceil(others.length / 2) : others.length, '--n': others.length }}>
        {others.map(p => {
          const turn = p.id === game.currentPlayerId;
          return (
            <li key={p.id} aria-current={turn || undefined}
              ref={el => { if (el) otherRefs.current.set(p.id, el); else otherRefs.current.delete(p.id); }}
              className={`min-w-0 px-2 py-1.5 rounded-md text-sm font-bold ${p.eliminated ? 'text-soft' : turn ? 'bg-sulfur text-ash' : 'bg-bg-card'}`}>
              <span className="flex justify-between gap-1">
                <span className={`truncate ${p.eliminated ? 'line-through' : ''}`}>{p.name}</span>
                <span className="whitespace-nowrap tabular-nums">{p.eliminated ? '탈락' : `${p.handCount}장`}</span>
              </span>
              <span className={`block h-1 mt-1 ${turn ? 'bg-black/20' : 'bg-white/15'}`} aria-hidden="true">
                <span className={`block h-full ${turn ? 'bg-ash' : p.handCount >= 20 ? 'bg-ember' : p.handCount >= 15 ? 'bg-sulfur' : 'bg-white/60'}`}
                  style={{ width: p.eliminated ? 0 : `${Math.min(100, (p.handCount / MAX) * 100)}%` }} />
              </span>
            </li>
          );
        })}
      </ul>

      <div className="board-pile">
        <div className="flex items-center justify-center gap-4">
          <button ref={deckRef} onClick={draw} disabled={!canAct} aria-label={`더미에서 ${drawN}장 뽑고 넘기기`} className="relative rounded-lg">
            <CardBack size="lg" />
            {game.pendingDraw && (
              <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-ember text-ash text-sm font-black px-2 rounded whitespace-nowrap">
                +{game.pendingDraw.count}장
              </span>
            )}
          </button>
          {game.topCard && (
            <span ref={pileRef} role="img" aria-label={`맨 위 카드 ${cardName(game.topCard)}`} className="inline-block">
              <Card key={game.topCard.id} card={game.topCard} size="lg" />
            </span>
          )}
        </div>
        <p className="flex items-center justify-center flex-wrap gap-x-4 mt-2 text-sm">
          {color && (
            <span className="inline-flex items-center gap-1.5 font-bold" style={{ color: color.color }}>
              <Mark color={game.currentColor} size={16} /> 지금 색 {color.name}
            </span>
          )}
          <span className="text-soft">{game.direction === 1 ? '순방향' : '역방향'}</span>
        </p>
      </div>

      <div className="board-me">
        <p role="status" className={`text-center font-bold ${isMyTurn ? 'text-white' : 'text-soft'}`}>{status}</p>
        <div className="h-5">{canAct && <TurnTimer startedAt={game.turnStartedAt} onWarn={() => play('timerWarn')} />}</div>
        {spectator ? (
          <p className="text-center text-sm text-soft">관전 중에는 누구의 손패도 보이지 않습니다</p>
        ) : (<>
        <p aria-live="polite" className={`text-center text-sm min-h-[20px] ${selected ? 'text-white' : 'text-sulfur font-bold'}`}>{note}</p>
        <div className="flex gap-2 w-full max-w-md mx-auto">
          <button className="btn-primary flex-1" disabled={!canSubmit || sent} onClick={() => submit(selected)}>내기</button>
          <button className={`flex-1 ${drawKills ? 'btn-danger' : 'btn-ghost'}`} disabled={!canAct || sent} onClick={draw}>
            {drawKills ? `${drawN}장 뽑으면 탈락` : `${drawN}장 뽑고 넘기기`}
          </button>
        </div>
        <div ref={handRef} className="hand" role="group" aria-label={`내 손패 ${myHand.length}장`}>
          {myHand.map((card, idx) => {
            const playable = canAct && ok(card);
            const isSel = selected?.id === card.id;
            return (
              <button key={card.id} data-card-id={card.id} type="button" onClick={() => tapCard(card)} aria-pressed={isSel} aria-disabled={!canAct}
                aria-label={[cardName(card), cardDescription(card), canAct && (playable ? '낼 수 있음' : '낼 수 없음')].filter(Boolean).join(', ')}
                className="rounded-lg">
                <Card card={card} dim={canAct && !playable} selected={isSel}
                  anim={drawAnim && idx === myHand.length - 1 ? 'animate-card-draw' : ''} />
              </button>
            );
          })}
        </div>
        </>)}
      </div>

      {flights.map(f => (
        <Flight key={f.key} {...f} onDone={() => setFlights(fs => fs.filter(x => x.key !== f.key))} />
      ))}

      {pendingCard && (
        <ColorPicker onChoose={c => submit(pendingCard, c)} onCancel={() => setPendingCardId(null)}>
          <div className="mt-3"><TurnTimer startedAt={game.turnStartedAt} /></div>
        </ColorPicker>
      )}
      {mustSwap && (
        <SwapPicker players={others.filter(p => !p.eliminated)}
          onChoose={id => { play('swap'); emit(ACTION.CHOOSE_SWAP, { targetId: id }); }} />
      )}
      {mustColor && <ColorPicker onChoose={chooseColor} />}
      {roulette && (
        <ColorPicker title="색 룰렛" note={`${current?.name ?? ''}의 공격. 색을 고르고 이번 차례를 쉽니다`} onChoose={chooseColor} />
      )}

      <ChatBox />
      {/* 꼭 골라야 하는 창이 뜨면 규칙은 비킨다 */}
      {showRules && !mustSwap && !mustColor && !roulette && <RulesModal onClose={() => setShowRules(false)} />}
    </div>
  );
}
