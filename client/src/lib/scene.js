import { GAME_STATUS } from '../../../shared/protocol.js';

/**
 * 재접속 스냅숏을 받았을 때 갈 화면.
 *  - 진행 중         → game
 *  - 승자가 있는 판  → result (끊긴 사이 판이 끝나면 GAME_OVER 는 다시 오지 않는다)
 *  - 그 밖(대기실)   → lobby
 * React 를 쓰지 않는 함수라 화면 없이 검사한다 (server/src/stats.test.js)
 */
export function sceneForSnapshot(state) {
  if (state?.status === GAME_STATUS.PLAYING) return 'game';
  if (state?.status === GAME_STATUS.ENDED && state.winnerId) return 'result';
  return 'lobby';
}
