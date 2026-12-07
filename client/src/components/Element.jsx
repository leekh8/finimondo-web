import React from 'react';

// 네 재앙. 서버의 색 이름(red, green, blue, yellow)은 그대로 두고 화면에서만 바꿔 부른다.
// 색만으로 구분하지 않게 모양을 하나씩 둔다
export const ELEMENT = {
  red:    { name: '엠버',     color: '#FF4A26', mark: <path d="M12 2 L21 21 H3 Z M12 12 L9 18 H15 Z" fill="currentColor" fillRule="evenodd" /> },
  green:  { name: '심연',     color: '#23D3C0', mark: <path d="M2 8 Q7 2 12 8 T22 8 M2 17 Q7 11 12 17 T22 17" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" /> },
  blue:   { name: '플라즈마', color: '#B24BFF', mark: <path d="M15 1 L4 14 H11 L8 23 L20 9 H13 Z" fill="currentColor" /> },
  yellow: { name: '유황',     color: '#CBF24B', mark: <g fill="currentColor"><circle cx="7" cy="7" r="4.5" /><circle cx="18" cy="10" r="3.5" /><circle cx="11" cy="18" r="5" /></g> },
};

export function Mark({ color, size = 14 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="flex-shrink-0">
      {ELEMENT[color]?.mark}
    </svg>
  );
}
