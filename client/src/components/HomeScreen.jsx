import React, { useEffect, useState } from 'react';
import { ACTION } from '../../../shared/protocol.js';
import { useGameStore } from '../store/gameStore.js';
import { useWebSocket, requestRoomCode } from '../hooks/useWebSocket.js';
import RulesModal from './RulesModal.jsx';
import StatsSheet from './StatsSheet.jsx';
import { ELEMENT, Mark } from './Element.jsx';

/** 2 ~ 8명. 휴대폰에서 한 명씩 바꾸기 쉽게 단추로 */
function Stepper({ label, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span className="flex-1 text-soft text-sm">{label}</span>
      <button type="button" aria-label="한 명 줄이기" className="btn-ghost w-12" disabled={value <= 2} onClick={() => onChange(value - 1)}>−</button>
      <output className="w-10 text-center font-black text-lg tabular-nums">{value}명</output>
      <button type="button" aria-label="한 명 늘리기" className="btn-ghost w-12" disabled={value >= 8} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

// 초대 링크(?room=ABC123)로 진입한 경우 방 코드를 읽어 검증한다.
// 유효한 6자리(A-Z0-9)만 통과, 아니면 빈 문자열.
function readRoomFromUrl() {
  try {
    const raw = new URLSearchParams(window.location.search).get('room');
    if (!raw) return '';
    const code = raw.trim().toUpperCase();
    return /^[A-Z0-9]{6}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

export default function HomeScreen() {
  const [initialRoom]       = useState(readRoomFromUrl);   // 최초 1회만 평가
  const [tab,    setTab]    = useState(initialRoom ? 'join' : 'create');
  const [name,   setName]   = useState('');
  const [roomId, setRoomId] = useState(initialRoom);
  const [maxP,   setMaxP]   = useState(5);
  const [soloTotal, setSoloTotal] = useState(4);   // 사람1 + 봇(soloTotal-1)
  const [showRules, setShowRules] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [busy,      setBusy]      = useState(false);

  // 무료 서버가 잠들어 있으면 깨는 데 수십 초 걸린다. 멈춘 것처럼 보이지 않게 알린다
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [busy]);

  const { connectAndEmit, startLocal } = useWebSocket();
  const setMyName  = useGameStore(s => s.setMyName);
  const notify     = useGameStore(s => s.notify);

  // 방마다 서버 인스턴스가 따로 뜨는 구조라, 만들기 전에 방 코드부터 발급받아야 한다.
  async function startNewRoom(n, payload) {
    const room = await requestRoomCode();
    await connectAndEmit(room, ACTION.CREATE_ROOM, { playerName: n, ...payload });
  }

  // 폼 제출로 받는다. 한글 조합을 끝내는 Enter 는 제출로 치지 않는다
  async function handleSubmit(e) {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;

    setMyName(n);
    setBusy(true);
    try {
      if (tab === 'create') {
        await startNewRoom(n, { maxPlayers: maxP });
      } else if (tab === 'solo') {
        // 사람 1 + 봇(soloTotal-1). 브라우저 안에서 돌아 인터넷이 없어도 된다
        startLocal({ playerName: n, botCount: soloTotal - 1 });
      } else {
        const r = roomId.trim().toUpperCase();
        if (!r) return;
        await requestRoomCode();   // 코드는 안 쓴다. 잠든 서버는 소켓을 거절할 수 있어 먼저 깨운다
        await connectAndEmit(r, ACTION.JOIN_ROOM, { playerName: n, roomId: r });
      }
    } catch (e) {
      notify(e.message || '연결에 실패했습니다', 'error');
    } finally {
      setBusy(false);
    }
  }

  // 관전: 방 코드만 있으면 된다. 손패는 보이지 않고 수도 둘 수 없다
  async function spectate() {
    const r = roomId.trim().toUpperCase();
    if (r.length < 6 || busy) return;
    setBusy(true);
    try {
      await requestRoomCode();   // 잠든 서버를 먼저 깨운다 (참가와 같다)
      await connectAndEmit(r, ACTION.SPECTATE, { roomId: r });
    } catch (e) {
      notify(e.message || '연결에 실패했습니다', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen">
      <div className="text-center">
        <h1 className="text-[clamp(2.6rem,14vw,4.5rem)] leading-none font-black tracking-tighter text-white">FINIMONDO</h1>
        <p className="flex items-center justify-center gap-3 mt-3 text-soft">
          {Object.entries(ELEMENT).map(([k, e], i) => (
            <React.Fragment key={k}>
              {i === 2 && <span>종말의 카드게임</span>}
              <span style={{ color: e.color }}><Mark color={k} size={20} /></span>
            </React.Fragment>
          ))}
        </p>
      </div>

      <div className="flex w-full max-w-sm border-b border-line">
        {[['create','방 만들기'],['solo','혼자 하기'],['join','방 참가']].map(([t, label]) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
            className={`flex-1 min-h-[44px] font-bold border-b-[3px] ${tab === t ? 'border-ember text-white' : 'border-transparent text-soft'}`}>
            {label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="w-full max-w-sm flex flex-col gap-4">
        {tab === 'join' && initialRoom && (
          <p className="text-abyss text-sm">초대 링크로 왔습니다. 닉네임만 넣으면 됩니다</p>
        )}
        <label className="text-soft text-sm">닉네임
          <input className="input mt-1" maxLength={12} autoComplete="nickname" value={name} onChange={e => setName(e.target.value)} />
        </label>

        {tab === 'create' && <Stepper label="최대 인원" value={maxP} onChange={setMaxP} />}
        {tab === 'solo' && (
          <>
            <Stepper label="나와 봇을 합친 인원" value={soloTotal} onChange={setSoloTotal} />
            <p className="text-soft text-sm">인터넷 없이도 할 수 있습니다</p>
          </>
        )}
        {tab === 'join' && (
          <label className="text-soft text-sm">방 코드 6자리
            <input className="input mt-1 uppercase tracking-[0.3em] font-bold" maxLength={6} autoComplete="off" autoCapitalize="characters"
              value={roomId} onChange={e => setRoomId(e.target.value.toUpperCase())} />
          </label>
        )}

        <button className="btn-primary text-lg" disabled={busy || !name.trim() || (tab === 'join' && roomId.trim().length < 6)}>
          {busy
            ? (slow ? '서버 깨우는 중… (최대 1분)' : '연결 중…')
            : tab === 'create' ? '방 만들기' : tab === 'solo' ? '혼자 시작' : '참가하기'}
        </button>
        {tab === 'join' && (
          <button type="button" className="btn-ghost" disabled={busy || roomId.trim().length < 6} onClick={spectate}>
            관전하기 <span className="text-soft font-normal text-sm">닉네임 없이, 손패는 안 보임</span>
          </button>
        )}
      </form>

      <div className="flex gap-2">
        <button onClick={() => setShowStats(true)} className="tool">내 전적</button>
        <button onClick={() => setShowRules(true)} className="tool">규칙과 카드 설명</button>
      </div>

      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {showStats && <StatsSheet onClose={() => setShowStats(false)} />}
    </div>
  );
}
