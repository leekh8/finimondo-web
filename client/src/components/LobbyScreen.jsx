import React, { useState } from 'react';
import { ACTION } from '../../../shared/protocol.js';
import { useGameStore } from '../store/gameStore.js';
import { useWebSocket, leaveGame } from '../hooks/useWebSocket.js';
import RulesModal from './RulesModal.jsx';

export default function LobbyScreen() {
  const [showRules, setShowRules] = useState(false);
  const { emit }       = useWebSocket();
  const roomId         = useGameStore(s => s.roomId);
  const isHost         = useGameStore(s => s.isHost);
  const myId           = useGameStore(s => s.myId);
  const lobbyPlayers   = useGameStore(s => s.lobbyPlayers);
  const maxPlayers     = useGameStore(s => s.maxPlayers);
  const notify         = useGameStore(s => s.notify);
  const spectator      = useGameStore(s => s.spectator);
  const spectators     = useGameStore(s => s.spectators);

  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); notify(done, 'info'); }
    catch { notify('복사하지 못했습니다', 'error'); }
  }
  const link = `${window.location.origin}${import.meta.env.BASE_URL || '/'}?room=${roomId}`;
  const canStart = isHost && lobbyPlayers.length >= 2;
  const empty = maxPlayers - lobbyPlayers.length;

  return (
    <div className="screen screen-top">
      <div className="text-center">
        <p className="text-soft text-sm">방 코드</p>
        <p className="text-4xl font-black tracking-widest text-sulfur select-all">{roomId}</p>
        <div className="flex gap-2 mt-3">
          <button onClick={() => copy(link, '초대 링크를 복사했습니다')} className="btn-ghost">초대 링크 복사</button>
          <button onClick={() => copy(roomId, '방 코드를 복사했습니다')} className="btn-ghost">코드 복사</button>
        </div>
      </div>

      <div className="w-full max-w-sm flex-1 min-h-[100px] overflow-y-auto">
        <h1 className="text-soft text-sm mb-2">참가자 {lobbyPlayers.length} / {maxPlayers}</h1>
        <ul>
          {lobbyPlayers.map((p, i) => (
            <li key={p.id} className={`flex items-center gap-2 px-3 py-3 border-b border-white/10 ${p.id === myId ? 'bg-white/10' : ''}`}>
              <span className="flex-1 font-semibold truncate">{p.name}</span>
              {i === 0 && <span className="text-sm text-sulfur">방장</span>}
              {p.id === myId && <span className="text-sm text-soft">나</span>}
            </li>
          ))}
        </ul>
        {empty > 0 && <p className="px-3 py-3 text-soft text-sm">{empty}자리 비어 있음</p>}
        {spectators > 0 && <p className="px-3 text-soft text-sm">관전 {spectators}명</p>}
      </div>

      {spectator ? (
        <p role="status" className="text-soft">관전 중. 방장이 시작하면 판을 볼 수 있습니다</p>
      ) : isHost ? (
        <button className="btn-primary w-full max-w-sm" onClick={() => emit(ACTION.START_GAME, {})} disabled={!canStart}>
          {canStart ? '게임 시작' : '한 명 더 들어오면 시작할 수 있습니다'}
        </button>
      ) : (
        <p role="status" className="text-soft">방장이 시작하기를 기다리는 중</p>
      )}

      <div className="flex gap-2">
        <button onClick={() => setShowRules(true)} className="tool">규칙</button>
        <button onClick={leaveGame} className="tool">나가기</button>
      </div>

      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
    </div>
  );
}
