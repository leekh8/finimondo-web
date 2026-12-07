import React, { useEffect, useState, useRef } from 'react';
import { CONFIG } from '../../../shared/protocol.js';

export default function TurnTimer({ startedAt, limit = CONFIG.TURN_TIME_LIMIT, onWarn }) {
  const [remaining, setRemaining] = useState(limit);
  const warnFiredRef = useRef(false);

  useEffect(() => {
    warnFiredRef.current = false;
    const update = () => {
      const elapsed = (Date.now() - startedAt) / 1000;
      // 기기 시계가 서버보다 늦으면 25초를 넘는다
      const rem = Math.min(limit, Math.max(0, limit - elapsed));
      setRemaining(rem);

      // 10초 경고 1회 콜백
      if (rem <= CONFIG.WARN_TIME && !warnFiredRef.current) {
        warnFiredRef.current = true;
        onWarn?.();
      }
    };
    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [startedAt, limit]);

  const warn = remaining <= CONFIG.WARN_TIME;
  return (
    <div className="flex items-center gap-2 w-full max-w-md mx-auto">
      <span className={`text-sm font-black w-9 text-right tabular-nums ${warn ? 'text-ember' : 'text-soft'}`}>
        {Math.ceil(remaining)}초
      </span>
      <div className="flex-1 h-1.5 bg-white/10 overflow-hidden">
        <div className={`h-full ${warn ? 'bg-ember' : 'bg-sulfur'}`}
          style={{ width: `${(remaining / limit) * 100}%`, transition: 'width 0.2s linear' }} />
      </div>
      {/* 초마다 읽으면 시끄럽다. 경고 때 한 번만 */}
      <span role="status" className="sr-only">{warn ? `${CONFIG.WARN_TIME}초 남음` : ''}</span>
    </div>
  );
}
