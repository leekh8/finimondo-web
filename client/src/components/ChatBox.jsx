import React, { useState, useRef, useEffect } from 'react';
import { ACTION } from '../../../shared/protocol.js';
import { useGameStore } from '../store/gameStore.js';
import { useWebSocket } from '../hooks/useWebSocket.js';

// 여는 단추는 GameScreen 위쪽 줄에 있다. 손패를 가리지 않고, 휴대폰 자판이 올라와도
// 입력 칸이 보이게 창을 위쪽에 띄운다
export default function ChatBox() {
  const [input, setInput]   = useState('');
  const messagesRef         = useRef(null);
  const { emit }            = useWebSocket();
  const chatMessages        = useGameStore(s => s.chatMessages);
  const chatOpen            = useGameStore(s => s.chatOpen);
  const closeChat           = useGameStore(s => s.closeChat);
  const myId                = useGameStore(s => s.myId);
  const spectator           = useGameStore(s => s.spectator);

  useEffect(() => {
    if (chatOpen && messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }
  }, [chatMessages, chatOpen]);

  // 폼 제출로 받는다. 한글 조합을 끝내는 Enter 는 제출로 치지 않는다
  function send(e) {
    e.preventDefault();
    const msg = input.trim();
    if (!msg) return;
    emit(ACTION.CHAT, { message: msg });
    setInput('');
  }

  if (!chatOpen) return null;
  return (
    <section aria-label="채팅" onKeyDown={e => { if (e.key === 'Escape') closeChat(); }}
      className="chat fixed right-2 z-40 w-80 max-w-[calc(100vw-1rem)] flex flex-col rounded-lg border border-line bg-bg-panel"
      style={{ top: 'calc(52px + env(safe-area-inset-top))', maxHeight: '50vh' }}>
      <div className="flex items-center justify-between pl-3">
        <h2 className="text-sm font-bold">채팅</h2>
        <button onClick={closeChat} className="tool">닫기</button>
      </div>

      <div ref={messagesRef} role="log" className="flex-1 min-h-[60px] overflow-y-auto px-3 py-2 space-y-1 text-sm border-y border-white/10">
        {chatMessages.length === 0 && <p className="text-soft">아직 메시지가 없습니다</p>}
        {chatMessages.map((msg, i) => (
          <p key={i} className={`break-words ${msg.system ? 'text-soft' : ''}`}>
            {!msg.system && <b className={msg.playerId === myId ? 'text-sulfur' : 'text-abyss'}>{msg.name} </b>}
            {msg.message}
          </p>
        ))}
      </div>

      {spectator ? (
        <p className="p-2 text-sm text-soft">관전 중에는 읽기만 합니다</p>
      ) : (
      <form onSubmit={send} className="flex gap-2 p-2">
        <input className="input flex-1 min-w-0" aria-label="메시지" placeholder="메시지" maxLength={80}
          value={input} onChange={e => setInput(e.target.value)} />
        <button disabled={!input.trim()} className="btn-ghost whitespace-nowrap">보내기</button>
      </form>
      )}
    </section>
  );
}
