/**
 * 카드 연출과 진동. 모두 「움직임 줄이기」(prefers-reduced-motion) 설정이면 하지 않는다.
 * index.css 의 같은 설정은 CSS 애니메이션만 끈다. 여기 것은 Web Animations API(el.animate)라
 * CSS 로는 안 꺼지므로 매번 직접 묻는다(게임 중에 설정을 바꿔도 따른다).
 */

export function reducedMotion() {
  try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
  catch { return false; }
}

/** 지원하는 기기에서만 진동. 지원하지 않거나 움직임 줄이기면 false */
export function vibrate(pattern) {
  if (reducedMotion()) return false;
  try { return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? navigator.vibrate(pattern) : false; }
  catch { return false; }
}

const center = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * el 을 from 사각형 자리에서 지금 자리로 날아오게 한다 (FLIP).
 * 레이아웃은 건드리지 않고 transform 만 움직인다.
 */
export function flyFrom(el, from, { duration = 320, scale = 0.55, rotate = -8 } = {}) {
  if (!el || !from || reducedMotion() || typeof el.animate !== 'function') return null;
  const to = el.getBoundingClientRect();
  const a = center(from), b = center(to);
  const dx = a.x - b.x, dy = a.y - b.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  return el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(${rotate}deg)`, opacity: 0.5 },
      { transform: 'none', opacity: 1 },
    ],
    { duration, easing: 'cubic-bezier(.2,.8,.2,1)' },
  );
}

/** el(고정 위치로 from 에 놓인 카드 뒷면)을 to 사각형 쪽으로 보내며 사라지게 한다 */
export function flyTo(el, from, to, { duration = 360, delay = 0 } = {}) {
  if (!el || !from || !to || reducedMotion() || typeof el.animate !== 'function') return null;
  const a = center(from), b = center(to);
  return el.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(0.45)`, opacity: 0 },
    ],
    { duration, delay, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'backwards' },
  );
}
