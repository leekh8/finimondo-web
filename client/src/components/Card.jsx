import React from 'react';
import { CARD_TYPE } from '../../../shared/protocol.js';
import { ELEMENT, Mark } from './Element.jsx';

const INK = '#0B0A0F';

const SIZE = {
  sm: { w: 48, h: 68,  font: 19, sub: 10, mark: 12 },
  md: { w: 56, h: 80,  font: 24, sub: 12, mark: 13 },
  lg: { w: 84, h: 120, font: 36, sub: 14, mark: 20 },
};

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
const ICON = {
  // 한 사람을 뛰어넘는 화살표
  skip:     <><path {...line} d="M3 15 Q12 1 20 13 M20 6 V13 H13" /><circle cx="12" cy="19" r="2.4" fill="currentColor" /></>,
  skipAll:  <><path {...line} d="M3 14 Q12 0 20 12 M20 5 V12 H13" /><path d="M4 17 h4 v4 h-4 Z M10 17 h4 v4 h-4 Z M16 17 h4 v4 h-4 Z" fill="currentColor" /></>,
  reverse:  <path {...line} d="M4 8 H19 L15 4 M20 16 H5 L9 20" />,
  wild:     <><path d="M12 2 V12 H2 Z" fill="#FF4A26" /><path d="M12 2 V12 H22 Z" fill="#B24BFF" /><path d="M12 22 V12 H2 Z" fill="#23D3C0" /><path d="M12 22 V12 H22 Z" fill="#CBF24B" /></>,
  roulette: <><circle {...line} cx="12" cy="12" r="9" /><path {...line} d="M12 3 V21 M3 12 H21" /></>,
  purge:    <path {...line} d="M5 4 H19 M6 10 L12 15 L18 10 M6 16 L12 21 L18 16" />,
};

// 카드 한 장의 얼굴: 가운데 글자나 그림, 아래 짧은 효과
function face(card) {
  switch (card.type) {
    case CARD_TYPE.NUMBER:                 return { label: String(card.value), sub: { 0: '돌리기', 7: '교환', 10: '한 번 더' }[card.value] ?? '' };
    case CARD_TYPE.SKIP:                   return { icon: 'skip', sub: '건너뜀' };
    case CARD_TYPE.REVERSE:                return { icon: 'reverse', sub: '반전' };
    case CARD_TYPE.DRAW_TWO:               return { label: '+2', sub: '뽑기' };
    case CARD_TYPE.WILD:                   return { icon: 'wild', sub: '색 변경' };
    case CARD_TYPE.WILD_DRAW_FOUR:         return { label: '+4', sub: '색 변경' };
    case CARD_TYPE.WILD_REVERSE_DRAW_FOUR: return { label: '+4', sub: '반전' };
    case CARD_TYPE.WILD_DRAW_SIX:          return { label: '+6', sub: '색 변경' };
    case CARD_TYPE.WILD_DRAW_TEN:          return { label: '+10', sub: '색 변경' };
    case CARD_TYPE.WILD_COLOR_ROULETTE:    return { icon: 'roulette', sub: '룰렛' };
    case CARD_TYPE.DISCARD_ALL:            return { icon: 'purge', sub: '색 버림' };
    case CARD_TYPE.SKIP_ALL:               return { icon: 'skipAll', sub: '전원 쉼' };
    default:                               return { label: '?', sub: '' };
  }
}

export function cardDescription(card) {
  switch (card.type) {
    case CARD_TYPE.SKIP:                   return '다음 사람을 건너뜁니다';
    case CARD_TYPE.REVERSE:                return '진행 방향을 뒤집습니다';
    case CARD_TYPE.DRAW_TWO:               return '다음 사람 2장';
    case CARD_TYPE.WILD:                   return '색을 바꿉니다';
    case CARD_TYPE.WILD_DRAW_FOUR:         return '색을 바꾸고 다음 사람 4장';
    case CARD_TYPE.WILD_REVERSE_DRAW_FOUR: return '색과 방향을 바꾸고 다음 사람 4장';
    case CARD_TYPE.WILD_DRAW_SIX:          return '색을 바꾸고 다음 사람 6장';
    case CARD_TYPE.WILD_DRAW_TEN:          return '색을 바꾸고 다음 사람 10장';
    case CARD_TYPE.WILD_COLOR_ROULETTE:    return '다음 사람이 색을 고르고 차례를 쉽니다';
    case CARD_TYPE.DISCARD_ALL:            return '같은 색 카드를 전부 버립니다';
    case CARD_TYPE.SKIP_ALL:               return '전원을 건너뛰고 한 번 더 합니다';
    case CARD_TYPE.NUMBER:
      if (card.value === 0) return '전원이 손패를 옆으로 넘깁니다';
      if (card.value === 7) return '한 사람과 손패를 바꿉니다';
      if (card.value === 10) return '한 번 더 합니다';
      return '';
    default: return '';
  }
}

/** 「엠버 7」, 「와일드 +4」 */
export function cardName(card) {
  const f = face(card);
  const turn = card.type === CARD_TYPE.WILD_REVERSE_DRAW_FOUR ? '반전 ' : '';
  return `${ELEMENT[card.color]?.name ?? '와일드'} ${turn}${f.label ?? f.sub}`;
}

export default function Card({ card, size = 'md', dim = false, selected = false, anim = '' }) {
  const el = ELEMENT[card.color];
  const s  = SIZE[size] ?? SIZE.md;
  const f  = face(card);

  return (
    <span
      aria-hidden="true"
      className={`card-face ${el ? '' : 'card-wild'} ${dim ? 'card-dim' : ''} ${selected ? 'card-sel' : ''} ${anim}`}
      style={{ width: s.w, height: s.h, background: dim ? undefined : el?.color, color: !el ? '#fff' : dim ? el.color : INK }}
    >
      {el && <span className="absolute top-1 right-1"><Mark color={card.color} size={s.mark} /></span>}
      <span className="font-black leading-none tabular-nums" style={{ fontSize: s.font }}>
        {f.icon
          ? <svg viewBox="0 0 24 24" width={s.font * 1.15} height={s.font * 1.15}>{ICON[f.icon]}</svg>
          : f.label}
      </span>
      <span className="absolute bottom-1 inset-x-0 text-center font-bold leading-tight whitespace-nowrap" style={{ fontSize: s.sub, letterSpacing: '-0.04em' }}>
        {f.sub}
      </span>
    </span>
  );
}

export function CardBack({ size = 'lg' }) {
  const s = SIZE[size] ?? SIZE.lg;
  return (
    <span aria-hidden="true" className="card-face card-back" style={{ width: s.w, height: s.h }}>
      <span className="grid grid-cols-2 gap-1.5">
        {Object.entries(ELEMENT).map(([k, e]) => <span key={k} style={{ color: e.color }}><Mark color={k} size={s.mark} /></span>)}
      </span>
    </span>
  );
}
