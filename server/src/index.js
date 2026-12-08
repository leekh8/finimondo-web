import { createGameServer } from './app.js';

// 조립은 app.js 에 있다. 여기서는 포트만 연다
const { server } = createGameServer();

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`🚀 Finimondo 서버 실행 중 → http://localhost:${PORT}`);
});
