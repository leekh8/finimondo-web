import { handleMessage } from '../../../server/src/ws/handler.js';
import { RoomManager } from '../../../server/src/game/room.js';

/**
 * 혼자 하기용 가짜 소켓. 서버 코드(handler, 규칙, 봇)를 브라우저 안에서 그대로 돌린다.
 * 화면은 WebSocket 과 같은 모양(readyState, send, close)으로 쓰므로 온라인과 코드가 같다.
 * 네트워크를 안 쓰니 인터넷이 없거나 서버가 잠들어 있어도 바로 시작한다.
 */
export function openLocalSocket(onMessage) {
  // 화면이 이 소켓을 쥐고 있는 동안은 방이 오래돼도 지우지 않는다
  const rooms   = new RoomManager({ inUse: () => socket.readyState === 1 });
  const clients = new Map();
  const socket = {
    readyState: 1,
    send(raw) { if (socket.readyState === 1) handleMessage(serverEnd, raw, rooms, clients); },
    close() {
      socket.readyState = serverEnd.readyState = 3;
      // 떠난 게임의 봇이 뒤에서 계속 두지 않게 한다
      for (const room of rooms.rooms.values()) {
        clearTimeout(room._turnTimer);
        clearTimeout(room._botTimer);
        clearTimeout(room._expireTimer);
        room.game = null;
      }
      clients.clear();
    },
  };
  const serverEnd = {
    readyState: 1,
    // 진짜 소켓처럼 한 박자 뒤에 전달한다
    send(raw) { setTimeout(() => { if (socket.readyState === 1) onMessage(raw); }, 0); },
    close() { socket.close(); },
  };
  return socket;
}
