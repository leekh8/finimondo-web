import React from 'react';
import Sheet from './Sheet.jsx';
import { ELEMENT, Mark } from './Element.jsx';

export default function ColorPicker({ title = '색을 고르세요', note, onChoose, onCancel, children }) {
  return (
    <Sheet label={title} onClose={onCancel} className="max-w-xs">
      <div className="p-5">
        <h2 className="text-center text-lg font-bold">{title}</h2>
        {note && <p className="text-center text-soft text-sm mt-1">{note}</p>}
        {children}
        <div className="grid grid-cols-2 gap-3 mt-4">
          {Object.entries(ELEMENT).map(([key, e]) => (
            <button key={key} onClick={() => onChoose(key)}
              className="flex flex-col items-center gap-1 py-3 rounded-lg font-black text-lg text-ash" style={{ background: e.color }}>
              <Mark color={key} size={22} />
              {e.name}
            </button>
          ))}
        </div>
        {onCancel && <button onClick={onCancel} className="btn-ghost w-full mt-3">취소</button>}
      </div>
    </Sheet>
  );
}
