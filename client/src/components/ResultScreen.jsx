import React, { useMemo, useState } from 'react';
import { useGameStore } from '../store/gameStore.js';
import { leaveGame } from '../hooks/useWebSocket.js';
import { rankPlayers, loadStats, summarize } from '../lib/stats.js';
import StatsSheet, { StatsSummary } from './StatsSheet.jsx';

export default function ResultScreen() {
  const game            = useGameStore(s => s.game);
  const myId            = useGameStore(s => s.myId);
  const spectator       = useGameStore(s => s.spectator);
  const eliminatedOrder = useGameStore(s => s.eliminatedOrder);
  const [showStats, setShowStats] = useState(false);

  const isWinner = !spectator && game?.winnerId === myId;
  // 승자, 살아남은 사람(손패 적은 순), 탈락한 사람(늦게 탈락할수록 앞)
  const ranked = rankPlayers(game?.players ?? [], game?.winnerId, eliminatedOrder);
  // 이 판은 GAME_OVER 를 받을 때, 또는 끝난 판으로 재접속할 때 이미 저장했다 (useWebSocket.js finishGame)
  const summary = useMemo(() => (spectator ? null : summarize(loadStats().games)), [spectator, game?.winnerId]);

  return (
    <div className="screen">
      <h1 className={`text-4xl font-black ${spectator || isWinner ? 'text-sulfur' : 'text-ember'}`}>
        {spectator ? '판이 끝났습니다' : isWinner ? '최후의 생존' : '종말'}
      </h1>

      <ol className="w-full max-w-sm">
        {ranked.map(p => (
          <li key={p.id} className={`flex items-center gap-3 px-3 py-3 border-b border-white/10 ${p.id === myId ? 'bg-white/10' : ''}`}>
            <span className="w-6 text-soft tabular-nums">{p.rank}</span>
            <span className="flex-1 font-semibold truncate">{p.name}{p.id === myId && ' (나)'}</span>
            <span className={`text-sm font-bold ${p.id === game.winnerId ? 'text-sulfur' : 'text-soft'}`}>
              {p.id === game.winnerId ? '승리' : p.eliminated ? '탈락' : `${p.handCount}장`}
            </span>
          </li>
        ))}
      </ol>

      {summary && summary.played > 0 && (
        <section className="w-full max-w-sm">
          <h2 className="text-soft text-sm mb-2">이 기기 전적</h2>
          <StatsSummary s={summary} />
          <button onClick={() => setShowStats(true)} className="tool w-full mt-1">최근 판과 상대별 전적</button>
        </section>
      )}

      <button className="btn-primary w-full max-w-sm" onClick={leaveGame}>처음 화면으로</button>

      {showStats && <StatsSheet onClose={() => setShowStats(false)} />}
    </div>
  );
}
