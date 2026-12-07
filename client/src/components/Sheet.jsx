import React, { useEffect, useRef } from 'react';

/**
 * 대화창. 브라우저의 <dialog> 를 써서 초점 가두기를 맡기고, 닫으면 초점을 되돌린다.
 * onClose 가 없으면 꼭 골라야 하는 창이라 Esc 로 닫히지 않는다.
 */
export default function Sheet({ label, onClose, className = '', children }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    return () => { d.close(); back?.focus?.(); };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={`sheet ${className}`}
      onCancel={e => { e.preventDefault(); onClose?.(); }}
      // Esc 를 두 번 누르면 브라우저가 cancel 없이 닫는다. 골라야 하는 창은 다시 연다
      onClose={() => { if (onClose) onClose(); else if (ref.current?.isConnected) ref.current.showModal(); }}
      onClick={e => { if (e.target === ref.current) onClose?.(); }}
    >
      <div>{children}</div>
    </dialog>
  );
}
