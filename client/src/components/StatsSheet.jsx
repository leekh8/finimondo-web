import React, { useState } from 'react';
import Sheet from './Sheet.jsx';
import { loadStats, summarize, clearStats } from '../lib/stats.js';

const pct = n => `${Math.round(n * 100)}%`;

function when(at) {
  const d = new Date(at);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 이 기기에 남은 전적. 서버에는 아무 것도 보내지 않는다 */
export function StatsSummary({ s, className = '' }) {
  return (
    <dl className={`grid grid-cols-4 gap-2 text-center ${className}`}>
      {[['판', s.played], ['승리', s.wins], ['승률', pct(s.winRate)], ['평균 순위', s.played ? s.avgRank.toFixed(1) : '-']].map(([k, v]) => (
        <div key={k} className="bg-bg-card rounded-lg py-2">
          <dt className="text-soft text-xs">{k}</dt>
          <dd className="text-xl font-black tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function StatsSheet({ onClose }) {
  const [stats, setStats] = useState(() => loadStats());
  const s = summarize(stats.games, 10);

  function clear() {
    if (!window.confirm('이 기기의 전적을 모두 지울까요?')) return;
    clearStats();
    setStats(loadStats());
  }

  return (
    <Sheet label="내 전적" onClose={onClose} className="max-w-md">
      <div className="sticky top-0 z-10 flex items-center justify-between pl-5 pr-2 py-1 bg-bg-panel border-b border-white/10">
        <h2 className="text-lg font-black">내 전적</h2>
        <button onClick={onClose} className="tool">닫기</button>
      </div>

      <div className="px-5 py-4 flex flex-col gap-5">
        <p className="text-soft text-sm">이 기기에만 저장됩니다. 최근 200판까지.</p>
        <StatsSummary s={s} />

        <section>
          <h3 className="font-bold mb-1">최근 {s.recent.length}판</h3>
          {s.recent.length === 0 && <p className="text-soft text-sm">아직 끝낸 판이 없습니다</p>}
          <ul>
            {s.recent.map(g => (
              <li key={`${g.id}-${g.at}`} className="flex items-center gap-3 py-2 border-b border-white/10 text-sm">
                <span className="text-soft tabular-nums whitespace-nowrap">{when(g.at)}</span>
                <span className={`font-bold whitespace-nowrap ${g.won ? 'text-sulfur' : 'text-white'}`}>
                  {g.won ? '승리' : `${g.rank}위`}
                </span>
                <span className="text-soft whitespace-nowrap">{g.players}명{g.solo ? ', 봇' : ''}</span>
                <span className="flex-1 min-w-0 truncate text-right text-white/80">{g.opponents.map(o => o.name).join(', ')}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="font-bold mb-1">상대별</h3>
          {s.rivals.length === 0 && <p className="text-soft text-sm">아직 없습니다</p>}
          {s.rivals.length > 0 && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-soft text-left">
                  <th className="font-normal py-1">이름</th>
                  <th className="font-normal py-1 text-right">같이 한 판</th>
                  <th className="font-normal py-1 text-right">내가 앞섬</th>
                  <th className="font-normal py-1 text-right">뒤짐</th>
                </tr>
              </thead>
              <tbody>
                {s.rivals.slice(0, 20).map(r => (
                  <tr key={`${r.bot}-${r.name}`} className="border-t border-white/10">
                    <td className="py-1.5 max-w-[8rem] truncate">{r.name}{r.bot && <span className="text-soft"> (봇)</span>}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.games}</td>
                    <td className="py-1.5 text-right tabular-nums text-sulfur">{r.ahead}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.behind}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-soft text-xs mt-1">이름이 같으면 같은 사람으로 셉니다.</p>
        </section>

        <div className="flex gap-2">
          <button onClick={clear} className="btn-danger flex-1" disabled={!s.played}>전적 지우기</button>
          <button onClick={onClose} className="btn-ghost flex-1">닫기</button>
        </div>
      </div>
    </Sheet>
  );
}
