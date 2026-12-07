import React from 'react';
import Sheet from './Sheet.jsx';

export default function SwapPicker({ players, onChoose }) {
  return (
    <Sheet label="손패를 바꿀 사람" className="max-w-xs">
      <div className="p-5 flex flex-col gap-2">
        <h2 className="text-center text-lg font-bold mb-2">누구와 손패를 바꿀까요?</h2>
        {players.map(p => (
          <button key={p.id} onClick={() => onChoose(p.id)} className="btn-ghost flex items-center justify-between gap-3">
            <span className="truncate">{p.name}</span>
            <span className="text-soft whitespace-nowrap tabular-nums">{p.handCount}장</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
