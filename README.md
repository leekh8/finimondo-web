# Finimondo — 종말의 카드게임

친구들과 즐기는 **Finimondo** PWA 온라인 카드게임. 앱 스토어 없이 링크만으로 공유 가능.

> **Finimondo**(이탈리아어 "세상의 끝") — 종말·카타클리즘 테마의 온라인 카드게임 브랜드.

## Why (만든 이유)

오프라인에서만 즐기던 공격적인 카드 배틀 룰을, 멀리 있는 친구들과도 온라인으로 같이 하고 싶어서 시작한 개인 프로젝트.
앱 설치/스토어 심사 없이 **URL 한 줄만 공유하면 바로 플레이**되는 것을 목표로 한다. 모바일에서는 PWA로 홈화면에 추가해 네이티브 앱처럼 쓸 수 있다.

> **어떤 게임?** 일반 카드게임에 +6/+10 등 강력한 드로우 카드와 손패 25장 초과 즉시 탈락 룰이 더해진 변형. 손패가 폭발적으로 늘어나고 탈락이 빈번한, 더 공격적인("자비 없는") 종말형 배틀이다. (UNO No Mercy 계열 룰 기반)

## Status

🔵 **프로토타입 — 초기 단계** (마지막 활동: 2026-03-10, 커밋 1개)

핵심 게임 루프(방 생성·참가, 서버 권위 상태머신, 룰 엔진, 클라이언트 UI)가 한 차례 구현된 단계.
아직 실사용 검증·테스트·배포는 이루어지지 않았으며, **앞으로 계속 발전시킬 예정**이다. 동작 안정성은 보장되지 않는다.

### 구현된 것 vs 계획

| 영역 | 상태 |
|------|------|
| 140장 덱 생성 / 룰 엔진(낼 수 있는지 검증, 효과 계산) | 구현됨 (`server/src/game/`) |
| 서버 권위 게임 상태머신 + 방/재접속 토큰 | 구현됨 (`state.js`, `room.js`) |
| WebSocket 실시간 통신 + 메시지 핸들러 | 구현됨 (`ws/handler.js`, `useWebSocket.js`) |
| 클라이언트 화면(홈/대기실/게임/결과) + 카드 UI | 구현됨 (`client/src/components/`) |
| 채팅 · 효과음(Web Audio) · 턴 타이머 · 색상/교환 선택 UI | 구현됨 |
| PWA 설정 (vite-plugin-pwa) | 구현됨 |
| 자동화 테스트 | 구현됨. Vitest 116개 (`server/src/**/*.test.js`) |
| 한 판 끝까지 자동 검증 | 구현됨. 실서버 + WebSocket 봇 4명 + 관전자 1명 (`server/src/fullgame.test.js`). 결과는 Roadmap 1 |
| 실서버 배포 / 멀티 디바이스 실사용 검증 | 미완 (계획) |
| 봇/AI 상대 | 구현됨 (`game/bot.js`) |
| 전적, 상대별 전적 | 구현됨. 기기 localStorage 만, 서버 저장 없음 (`client/src/lib/stats.js`) |
| 관전 모드 | 구현됨. Node 서버와 worker 양쪽 (`ws/handler.js`, `worker/src/game-room.js`) |

> 위 "구현됨"은 코드가 작성되었다는 의미이며, 실전 플레이 검증을 거친 것은 아니다.

## Stack & 구조 (모노레포)

`client` / `server` / `shared` 세 워크스페이스로 구성된 모노레포. `shared/protocol.js`로 클라이언트·서버가 동일한 Action/Event 상수와 카드 타입·설정을 공유한다.

| 영역 | 기술 |
|------|------|
| **런타임(배포)** | Cloudflare Workers + Durable Objects (방 1개 = DO 1개) |
| **런타임(로컬/대체)** | Node.js, Express, `ws` (WebSocket) |
| **클라이언트** | React 18, Vite, Tailwind CSS |
| **상태관리** | Zustand |
| **PWA** | vite-plugin-pwa (Workbox) |
| **사운드** | Web Audio API (외부 파일 없음) |
| **공통** | ES Modules 기반 프로토콜 공유(`shared/`) |

```
uno-deathmatch/
├── package.json                 # 모노레포 루트 (워크스페이스 스크립트)
├── shared/
│   └── protocol.js              # Action/Event 상수, 카드 타입, 설정 공유
├── worker/                      # Cloudflare 배포용 배선 (게임 로직은 server/game 재사용)
│   ├── wrangler.jsonc           # Workers 설정 + DO 바인딩 + 정적 자산
│   └── src/
│       ├── index.js             # 라우팅: /api/room, /ws → DO, 그 외 정적
│       └── game-room.js         # GameRoom Durable Object (상태=storage, 타이머=alarm)
├── server/
│   └── src/
│       ├── game/
│       │   ├── cards.js         # 덱 생성 (140장)
│       │   ├── rules.js         # 룰 엔진 (낼 수 있는지 검증, 효과 계산)
│       │   ├── state.js         # 게임 상태머신 (서버 권위)
│       │   ├── room.js          # 방 생성/참가/관리 + 토큰 재접속
│       │   └── visibility.js    # 보는 사람별 손패 거르기 (Node, worker 공용)
│       ├── ws/
│       │   └── handler.js       # WebSocket 메시지 핸들러
│       ├── app.js               # 서버 조립 (Express + WS). 통합 검사도 이것을 띄운다
│       ├── index.js             # 서버 진입점 (포트만 연다)
│       └── fullgame.test.js     # 한 판 끝까지 자동 검증
└── client/
    └── src/
        ├── store/
        │   └── gameStore.js          # Zustand 전역 상태
        ├── lib/
        │   ├── stats.js              # 전적 (localStorage, 형식 v1, 깨진 값 버림)
        │   ├── scene.js              # 재접속 스냅숏을 받았을 때 갈 화면
        │   └── motion.js             # 카드 연출, 진동 (움직임 줄이기면 끔)
        ├── hooks/
        │   ├── useWebSocket.js       # WS 연결 + 이벤트 디스패치 + 자동 재접속
        │   └── useSound.js           # Web Audio API 합성 효과음 (15종)
        └── components/
            ├── HomeScreen.jsx        # 방 만들기 / 초대코드로 참가
            ├── LobbyScreen.jsx       # 대기실 (플레이어 목록, 시작 버튼)
            ├── GameScreen.jsx        # 게임 메인 화면
            ├── Card.jsx              # 카드 컴포넌트 (그라디언트 디자인)
            ├── ChatBox.jsx           # 인게임 채팅 (플로팅 패널)
            ├── TurnTimer.jsx         # 25초 카운트다운
            ├── ColorPicker.jsx       # 와일드 색상 선택
            ├── SwapPicker.jsx        # 7카드 교환 대상 선택
            ├── ResultScreen.jsx      # 게임 결과 화면 + 이 기기 전적
            ├── StatsSheet.jsx        # 최근 판, 상대별 전적
            └── Notification.jsx      # 토스트 알림
```

## Run (빠른 시작 — 개발)

```bash
npm run install:all

# 터미널 A — Worker (API + WebSocket + DO)
npm run dev:worker    # http://localhost:8787

# 터미널 B — 클라이언트 개발 서버 (/api·/ws는 8787로 프록시)
npm run dev:client    # http://localhost:5173
```

> Node/Express 판(`npm run dev:server`, `npm start`)도 그대로 남아 있다.
> 게임 로직(`server/src/game/`)은 두 런타임이 **같은 모듈을 공유**하며, 달라지는 건
> 상태 보관·타이머·연결 관리 세 가지 배선뿐이다.

### 지금 어디에 떠 있나 (2026-11-11 실측)

| 곳 | 상태 | 설정 |
|---|---|---|
| **Render** (`finimondo-web.onrender.com`) | ✅ **이쪽이 돌고 있다** (HTTP 200) | `render.yaml`, `autoDeploy: true` |
| Cloudflare (`finimondo.workers.dev`) | ❌ 응답 없음 (연결 실패) | `worker/wrangler.jsonc` 는 준비돼 있다 |

🛑 **아래 Cloudflare 절은 「하는 법」이고 「해 둔 것」이 아니다.** `wrangler deploy`
를 돌린 적이 없다. Roadmap 5번이 한동안 「✅ 완료(2026-07-22)」로 적혀 있었는데
같은 README 의 Status 절은 「배포는 이루어지지 않았으며」라고 적고 있었다. 서로
어긋난 채였고, 실측으로 Status 쪽이 맞았다.

Render 쪽은 무료 플랜이라 15분 무활동 뒤 잠든다. 첫 요청이 20초쯤 걸린다
(실측 21.3초). Cloudflare 로 옮기면 그 콜드스타트가 없어지는 것이 옮기려던 까닭이다.

🛑 화면은 `POST /api/room` 으로 방 코드를 받은 뒤 `/ws?room=코드` 로 붙는다. 이 약속은
Node 서버(`server/src/index.js`)와 worker 양쪽에 있어야 한다. 2026-07-22 에 worker 에만
넣어서 Render 에서는 2026-12-07 까지 방 만들기와 혼자 하기가 404 로 실패했다.

### 오프라인

- 인터넷이 될 때 한 번 열면 화면이 기기에 저장된다(vite-plugin-pwa). 그 뒤로는 인터넷 없이 「혼자 하기」 가능
- 혼자 하기는 서버 코드(`handler.js`, `game/`)를 브라우저 안에서 그대로 돌린다(`client/src/local/localSocket.js`)
- 방 만들기, 방 참가는 인터넷이 있어야 한다

### 배포 (Cloudflare, 아직 안 함)

```bash
npx wrangler login          # 최초 1회 (브라우저 승인)
npm run deploy              # 클라이언트 빌드 → wrangler deploy
```

무료 플랜으로 동작한다. **정적 자산 요청은 무제한·무과금**이고, 요청 쿼터(10만/일)는
WebSocket 인입 메시지를 20:1로 환산해 차감한다. keepalive ping은
`setWebSocketAutoResponse`가 런타임에서 처리해 DO를 깨우지 않으므로 쿼터를 쓰지 않는다.

배포된 URL을 공유하면 바로 플레이 가능. 모바일에서 "홈화면에 추가" 시 PWA로 동작.

### 환경변수

| 변수 | 기본값 | 설명 |
|------|--------|------|
| `PORT` | `3001` | Node 서버 포트 (Node 판 전용) |
| `VITE_API_URL` | 같은 오리진 | 클라이언트를 별도 호스팅할 때만 지정 (예: `https://finimondo.workers.dev`) |

## 주요 기능

| 기능 | 설명 |
|------|------|
| **실시간 멀티플레이** | WebSocket 기반, 서버 권위 방식 |
| **방 초대 코드** | 6자리 코드로 친구 초대 |
| **재접속 지원** | 토큰 기반으로 끊겨도 복귀 가능. 같은 자리에 새 연결이 붙으면 이전 연결은 자리 권한을 잃는다. 끊긴 사이 판이 끝났으면 결과 화면으로 간다 |
| **인게임 채팅** | 실시간 채팅 + 시스템 메시지 |
| **카드 연출** | 낸 카드가 손패나 상대 칸에서 더미로 날아감, 뽑은 카드 뒷면이 더미에서 받는 사람 쪽으로 날아감, 내 차례 진동(지원 기기). 움직임 줄이기 설정이면 전부 끔 |
| **관전** | 방 코드로 관전자 입장. 손패는 아무 것도 받지 않음(서버에서 거름). 방당 10명, 없는 코드 5번이면 연결 끊김. 수 두기, 채팅 불가 |
| **전적** | 판이 끝나면 이 기기에 저장(최근 200판). 판 수, 승률, 평균 순위, 최근 10판, 상대 이름별 앞섬/뒤짐. 홈의 「내 전적」, 결과 화면 |
| **효과음** | Web Audio API 합성음 (외부 파일 없음) |
| **턴 타이머** | 25초, 10초 남으면 경고음 |
| **오프라인** | 혼자 하기는 인터넷 없이 가능 |
| **PWA 설치** | iOS/Android 홈화면 추가 지원 |

## 게임 룰 (Finimondo)

| 규칙 | 내용 |
|------|------|
| **탈락** | 손패 25장 초과 시 즉시 탈락 |
| **승리** | 손패 0장 또는 최후 생존자 |
| **드로우 중첩** | 동급↑ 카드로 받아넘기기 가능 |
| **중첩 순서** | +2 < +4 ≤ ↺+4 < +6 < +10 |
| **챌린지** | 없음 (와일드 언제든 가능) |
| **0카드** | 전원 손패 순방향으로 돌리기 |
| **7카드** | 원하는 사람과 손패 교환 (자기 자신은 고를 수 없음) |
| **10카드** | 본인 한 번 더 진행 |
| **턴 타임** | 25초 (10초 남으면 경고, 0초 → 자동 드로우). 7 교환 대상, 색 고르기는 고르는 단계에 들어갈 때 새로 25초 |

### 카드 종류 (총 140장)

- **숫자 카드** 0–10 (각 색상 2장, 0은 1장)
- **액션 카드**: Skip(Salto), Reverse(Inverti), Draw Two(Pesca 2)
- **와일드 카드**: Wild(Caos), Wild Draw Four(+4), Wild Draw Six(+6)
- **카타클리즘 카드**: Wild Draw Ten(+10), Wild Reverse Draw Four(↺+4), Color Roulette, Discard All(Purga), Skip All(Apocalisse)

## Roadmap (게임 완성을 향한 다음 단계)

1. **실플레이 검증 & 버그 잡기**
   - 자동 검증 ✅ (2026-12-08). `server/src/fullgame.test.js`: 실서버를 띄우고 WebSocket 봇 4명과 관전자 1명이 방 만들기, 참가, 시작, 판 종료까지 둔다. 수 하나마다 카드 총량(140장), 탈락선, 드로우 중첩, 7 교환, 룰렛, 차례 순서, 손패 유출을 확인
   - 기본 40판(`npm test`), `FULLGAME_GAMES=300` 으로 늘려 300판 실행 (3분 29초): 300판 모두 종료, 불변식 위반 0건, 오류 0건, 손패 유출 0건. 한 판 수 20~895 (평균 209), 드로우 중첩 1,539회 (최대 +26), 7 교환 2,000회, 룰렛 1,056회, 0 돌리기 954회, 탈락 255회
   - 찾아서 고친 버그 4건 (회귀 검사는 `state.test.js`, `handler.test.js`)
     - 뽑다가 탈락하면 순방향일 때 탈락자 다음 사람이 차례를 건너뜀 (20판 실행에서 7건)
     - 0, 7, 10, 전원 쉼을 마지막 카드로 내면 승리 판정이 없어 손패 0장인 사람이 판에 남음
     - 덱이 5~9장일 때 +10 등을 받으면 덱에 있는 만큼만 받음 (10장 중 7장 등)
     - 남이 뽑은 카드(`drew.cards`)와 공개 전 룰렛 대상 손패가 방 전체에 전송됨 (20판에 2,946건). 보는 사람별로 거르게 고침
   - 코드 검토 지적으로 고친 것 (2026-12-08, 회귀 검사 20개 추가)
     - 같은 토큰으로 연결 2개를 붙인 뒤 한쪽이 나가면, 다른 쪽이 봇이 맡은 자리의 손패를 받고 수를 둠 (Node, worker). 재접속하면 이전 연결의 권한을 걷고, 나가면 같은 자리의 다른 연결도 내보낸다
     - 방 만료 타이머가 방 코드만 보고 지워, 같은 코드로 새로 만든 방과 진행 중인 방을 1시간 뒤 지움 (Node)
     - 관전을 그만둔 연결이 채팅하면 `???` 이름으로 방 전체에 가고, 그 뒤에도 방 이벤트를 받음 (worker)
     - 전적에 문자열이 아닌 이름이 있으면 전적 화면이 안 열리고 결과 화면 전환도 건너뜀
     - 끊긴 사이 판이 끝나면 재접속 뒤 대기실로 가고 전적도 안 남음
     - 7 을 낸 사람이 자기 자신을 교환 대상으로 고를 수 있었음
     - 7, 와일드 색 고르기 단계의 서버 마감과 스냅숏의 `turnStartedAt` 이 달랐음. 지금은 Node 타이머, worker 알람, 화면이 같은 시작 시각을 쓴다
     - 연속 드로우 때 앞 타이머가 뒤 연출을 일찍 끔. 「닫으면 봇이 더 두지 않는다」 검사와 손패 유출 검사(`deck`, `discardPile`, 다른 이름의 카드 배열)가 실제로는 잡지 못하던 경우를 잡게 고침
   - 남은 일: 여러 기기, 브라우저에서 사람이 직접 한 판. 카드 연출은 브라우저에서 눈으로 확인하지 못함
2. ~~룰 엔진 테스트 추가~~ — ✅ 완료(2026-07-13). Vitest 36개로 `canPlay`·`computeEffects`·`canStackOnDraw`·덱 구성·탈락 커버. **이 과정에서 `canPlay` 버그 수정**: 숫자 카드가 색·값과 무관하게 아무 숫자 위에나 놓이던 문제(`card.type === topCard.type`가 숫자끼리 항상 참) → 값이 같을 때만 매치하도록 수정. `state.js` 상태머신 테스트는 다음 단계.
3. ~~재접속 토큰 보안~~ — ✅ 완료(2026-07-22). `genCode(len)`이 `len` 인자를 무시하고 항상 6자(24bit)만 반환해, 16자를 의도한 재접속 토큰이 방 코드와 같은 강도였다. 이 토큰만 알면 남의 자리로 재접속해 **상대 손패까지 볼 수 있었다**. 128bit로 분리하고(`genToken`), rate limit·재접속 시도 제한·이름 검증·방 코드 충돌 회피를 함께 추가.
4. ~~카드 소실 버그~~ — ✅ 완료(2026-07-22). `_replenishDeck`이 `this.deck = shuffle(discardPile)`로 **대입**해, 덱 보충 시점에 남아 있던 카드(최대 4장)가 매번 조용히 사라졌다. 긴 판에서 덱이 말라붙는 원인. 400판 카드 총량 불변식 테스트로 회귀 차단.
5. **실서버 배포**: Render 로 떠 있다(`finimondo-web.onrender.com`, 2026-11-11 실측 200). 🛑 한동안 이 줄이 「✅ 완료(2026-07-22). Cloudflare Workers」로 적혀 있었는데 **그 배포는 한 적이 없다** (`finimondo.workers.dev` 응답 없음). 같은 README 의 Status 절과도 어긋났다. 남은 일은 Cloudflare 로 옮겨 무료 플랜 콜드스타트(실측 21초)를 없애는 것이다. 설정은 `worker/wrangler.jsonc` 에 준비돼 있고 `npm run deploy` 한 번이 남았다.
6. **플레이 경험 개선**
   - 봇/AI 상대 ✅
   - 전적, 상대별 전적 ✅ (2026-12-08). 기기 저장만이라 기기를 바꾸면 이어지지 않음
   - 관전 모드 ✅ (2026-12-08). worker 쪽은 Cloudflare 런타임 가짜(`server/src/worker.test.js`)로만 확인, `wrangler dev` 실행은 아직
   - 카드 연출, 내 차례 진동 ✅ (2026-12-08)

---

> 개인 프로젝트입니다. 자유롭게 사용·수정하세요.
