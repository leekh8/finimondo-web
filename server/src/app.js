import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { RoomManager } from './game/room.js';
import { handleMessage, handleClose } from './ws/handler.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Node 판 서버 조립. 포트를 열지 않고 돌려준다.
 * index.js 는 이것을 listen 하고, 통합 검사(fullgame.test.js)는 같은 것을 0번 포트로 띄워
 * 방 상태(rooms)를 들여다본다. 배선이 한 곳이라 검사한 것과 배포하는 것이 같다.
 */
export function createGameServer() {
  const app     = express();
  const server  = createServer(app);
  const wss     = new WebSocketServer({ server });
  const clients = new Map(); // ws → { playerId, roomId, spectator? }
  // 만료 시각에 붙어 있는 연결(참가자, 관전자)이 있으면 지우지 않는다
  const rooms   = new RoomManager({ inUse: room => [...clients.values()].some(c => c.roomId === room.id) });

  // ── 방 코드 발급 (worker/src/index.js 와 같은 약속) ─────
  // 화면은 코드를 먼저 받고 /ws?room=코드 로 붙은 뒤 CREATE_ROOM 을 보낸다
  app.post('/api/room', (_, res) => res.json({ roomId: rooms.freeCode() }));

  // ── 정적 파일 서빙 (빌드된 클라이언트) ─────────────────
  app.use(express.static(join(__dirname, '../../client/dist')));
  app.get('*', (_, res) =>
    res.sendFile(join(__dirname, '../../client/dist/index.html'))
  );

  // ── WebSocket ───────────────────────────────────────────
  wss.on('connection', (ws, req) => {
    // 화면이 붙은 방 코드. 형식이 틀리면 무시하고 서버가 새로 뽑는다
    const code = (new URLSearchParams((req.url ?? '').split('?')[1]).get('room') ?? '').toUpperCase();
    ws.roomCode = /^[0-9A-F]{6}$/.test(code) ? code : null;

    // Ping-Pong (연결 유지 + 연결 체크)
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (data) => {
      try { handleMessage(ws, data, rooms, clients); }
      catch (e) { console.error('WS 처리 오류:', e); }
    });

    ws.on('close', () => handleClose(ws, rooms, clients));
    ws.on('error', (e) => console.error('WS 에러:', e));
  });

  // Heartbeat: 30초마다 끊긴 클라이언트 정리
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));

  function close() {
    clearInterval(heartbeat);
    for (const room of rooms.rooms.values()) {
      clearTimeout(room._turnTimer);
      clearTimeout(room._botTimer);
      clearTimeout(room._expireTimer);
    }
    for (const ws of wss.clients) ws.terminate();
    return new Promise(ok => wss.close(() => server.close(() => ok())));
  }

  return { app, server, wss, rooms, clients, close };
}
