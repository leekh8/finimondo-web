import React from 'react';
import { useGameStore } from '../store/gameStore.js';
import { leaveGame } from '../hooks/useWebSocket.js';

export default function ResultScreen() {
  const game = useGameStore(s => s.game);
  const myId = useGameStore(s => s.myId);

  const isWinner = game?.winnerId === myId;
  // 승자, 살아남은 사람(손패 적은 순), 탈락한 사람
  const key = p => (p.id === game.winnerId ? -1 : p.eliminated ? 1000 : p.handCount);
  const ranked = game?.players ? [...game.players].sort((a, b) => key(a) - key(b)) : [];

  return (
    <div className="screen">
      <h1 className={`text-4xl font-black ${isWinner ? 'text-sulfur' : 'text-ember'}`}>
        {isWinner ? '최후의 생존' : '종말'}
      </h1>

      <ol className="w-full max-w-sm">
        {ranked.map(p => (
          <li key={p.id} className={`flex items-center gap-3 px-3 py-3 border-b border-white/10 ${p.id === myId ? 'bg-white/10' : ''}`}>
            <span className="flex-1 font-semibold truncate">{p.name}{p.id === myId && ' (나)'}</span>
            <span className={`text-sm font-bold ${p.id === game.winnerId ? 'text-sulfur' : 'text-soft'}`}>
              {p.id === game.winnerId ? '승리' : p.eliminated ? '탈락' : `${p.handCount}장`}
            </span>
          </li>
        ))}
      </ol>

      <button className="btn-primary w-full max-w-sm" onClick={leaveGame}>처음 화면으로</button>
    </div>
  );
}
