import React, { useEffect, useRef } from 'react';

const TYPE_STYLE = {
  info:  'bg-white',
  warn:  'bg-sulfur',
  error: 'bg-ember',
};

export default function Notification({ msg, type = 'info' }) {
  // popover 로 띄워야 선택창(dialog) 위에 보인다
  const ref = useRef(null);
  useEffect(() => {
    ref.current.hidePopover?.();
    ref.current.showPopover?.();
  }, [msg]);

  return (
    <div ref={ref} popover="manual" role="alert" style={{ inset: 'calc(56px + env(safe-area-inset-top)) auto auto 50%' }}
      className={`fixed m-0 border-0 -translate-x-1/2 z-50 ${TYPE_STYLE[type]} text-ash px-5 py-3 rounded-lg
        text-sm font-bold w-max max-w-[90vw] text-center`}>
      {msg}
    </div>
  );
}
