import { CONFIG } from '../../../shared/protocol.js';

/**
 * 전적. 서버 DB 없이 이 기기 localStorage 에만 둔다.
 *
 * 저장 형식 (v1)
 *   { v: 1, games: [ { id, at, players, rank, won, solo, opponents: [{ name, rank, bot }] } ] }
 *
 * localStorage 는 사용자가 손으로 고칠 수 있고 다른 판이 쓴 값이 남아 있을 수 있다.
 * 읽을 때마다 한 판씩 검사해 형식이 틀린 것은 버리고, 이름은 길이를 다시 자른다.
 * 화면은 React 텍스트로만 그리므로(innerHTML 없음) 이름에 태그가 들어 있어도 실행되지 않는다.
 */

export const STATS_KEY     = 'finimondo.stats';
export const STATS_VERSION = 1;
export const MAX_GAMES     = 200;   // 이보다 오래된 판은 버린다 (저장 용량 제한)

const ID_MAX = 40;

/**
 * 서버와 같은 정규화(공백 축약, 길이 제한)에 제어 문자 제거를 더한다.
 * 문자열이 아니면 빈 이름으로 본다. 저장소에서 읽은 {"toString":null} 같은 값은 String() 에서 던진다
 */
export function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CONFIG.NAME_MAX_LEN);
}

const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }   // 사생활 보호 모드는 접근만 해도 던진다
}

/**
 * 순위. 승자, 살아남은 사람(손패 적은 순), 탈락한 사람(늦게 탈락할수록 앞) 순.
 * @param {Array} players         스냅샷의 players
 * @param {string} winnerId
 * @param {string[]} eliminatedOrder  탈락한 순서 (먼저 탈락한 사람이 앞)
 */
export function rankPlayers(players = [], winnerId = null, eliminatedOrder = []) {
  const elimAt = id => {
    const i = eliminatedOrder.indexOf(id);
    return i === -1 ? -1 : i;
  };
  const key = p => {
    if (p.id === winnerId) return [0, 0];
    if (!p.eliminated) return [1, p.handCount ?? 0];
    return [2, -elimAt(p.id)];
  };
  return [...players]
    .sort((a, b) => {
      const [x1, y1] = key(a), [x2, y2] = key(b);
      return x1 - x2 || y1 - y2;
    })
    .map((p, i) => ({ ...p, rank: i + 1 }));
}

/** 한 판 결과를 저장할 기록으로. 내가 그 판에 없으면 null */
export function makeRecord({ game, myId, roomId, solo = false, eliminatedOrder = [], now = Date.now() }) {
  if (!game?.players?.length || !myId || !game.winnerId) return null;
  const ranked = rankPlayers(game.players, game.winnerId, eliminatedOrder);
  const me = ranked.find(p => p.id === myId);
  if (!me) return null;
  return validRecord({
    id: `${roomId ?? ''}:${game.winnerId}`.slice(0, ID_MAX),
    at: now,
    players: ranked.length,
    rank: me.rank,
    won: me.rank === 1,
    solo: !!solo,
    opponents: ranked.filter(p => p.id !== myId).map(p => ({ name: p.name, rank: p.rank, bot: !!p.isBot })),
  }, now);
}

/** 기록 한 건을 검사해 깨끗한 사본을 돌려준다. 틀리면 null */
export function validRecord(r, now = Date.now()) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const players = r.players;
  if (!isInt(players, CONFIG.MIN_PLAYERS, CONFIG.MAX_PLAYERS)) return null;
  if (!isInt(r.rank, 1, players)) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at <= 0 || r.at > now + 86_400_000) return null;
  if (typeof r.id !== 'string' || !r.id || r.id.length > ID_MAX) return null;
  if (!Array.isArray(r.opponents) || r.opponents.length !== players - 1) return null;

  const opponents = [];
  for (const o of r.opponents) {
    if (!o || typeof o !== 'object') return null;
    const name = cleanName(o.name);
    if (!name || !isInt(o.rank, 1, players) || o.rank === r.rank) return null;
    opponents.push({ name, rank: o.rank, bot: o.bot === true });
  }
  return { id: r.id, at: r.at, players, rank: r.rank, won: r.rank === 1, solo: r.solo === true, opponents };
}

/** 저장된 전적. 무엇이 들어 있든 { v, games } 모양으로 돌려준다 */
export function loadStats(storage = defaultStorage()) {
  const empty = { v: STATS_VERSION, games: [] };
  if (!storage) return empty;
  let raw;
  try { raw = storage.getItem(STATS_KEY); } catch { return empty; }
  if (!raw || raw.length > 1_000_000) return empty;
  let data;
  try { data = JSON.parse(raw); } catch { return empty; }
  // 다른 판 형식은 읽지 않는다. 판을 올리면 여기서 옮겨 담는다
  if (!data || data.v !== STATS_VERSION || !Array.isArray(data.games)) return empty;
  const now = Date.now();
  // 손상된 기록 한 건 때문에 전적 전체를 못 여는 일이 없게 한 건씩 버린다
  const games = data.games.map(g => { try { return validRecord(g, now); } catch { return null; } }).filter(Boolean).slice(-MAX_GAMES);
  return { v: STATS_VERSION, games };
}

function save(storage, stats) {
  try { storage?.setItem(STATS_KEY, JSON.stringify(stats)); return true; }
  catch { return false; }   // 용량 초과, 사생활 보호 모드
}

/** 한 판을 더한다. 같은 판(id)은 두 번 넣지 않는다 */
export function recordGame(record, storage = defaultStorage()) {
  const stats = loadStats(storage);
  const clean = validRecord(record);
  if (!clean || stats.games.some(g => g.id === clean.id && Math.abs(g.at - clean.at) < 6 * 3600_000)) return stats;
  stats.games = [...stats.games, clean].slice(-MAX_GAMES);
  save(storage, stats);
  return stats;
}

/**
 * 끝난 판을 기록한다. 결과 화면 전환 바로 앞에서 부르므로 어떤 경우에도 던지지 않는다.
 * 기록했으면 true. 관전, 내가 없는 판, 저장 실패는 false
 */
export function saveResult({ game, myId, roomId, solo = false, eliminatedOrder = [], spectator = false }, storage = defaultStorage()) {
  if (spectator) return false;
  try {
    const record = makeRecord({ game, myId, roomId, solo, eliminatedOrder });
    if (!record) return false;
    return recordGame(record, storage).games.some(g => g.id === record.id);
  } catch {
    return false;
  }
}

export function clearStats(storage = defaultStorage()) {
  try { storage?.removeItem(STATS_KEY); } catch { /* 무시 */ }
}

/**
 * 화면용 요약.
 *  - played, wins, winRate(0~1), avgRank
 *  - recent: 최근 n판 (새 것이 앞)
 *  - rivals: 상대 이름별 같이 한 판, 내가 앞선 판, 뒤진 판 (같이 한 판이 많은 순)
 */
export function summarize(games = [], recentN = 10) {
  const played = games.length;
  const wins   = games.filter(g => g.won).length;
  const rivals = new Map();
  for (const g of games) {
    for (const o of g.opponents) {
      const k = `${o.bot ? 'bot' : 'p'}:${o.name}`;
      const r = rivals.get(k) ?? { name: o.name, bot: o.bot, games: 0, ahead: 0, behind: 0 };
      r.games++;
      if (g.rank < o.rank) r.ahead++; else r.behind++;
      rivals.set(k, r);
    }
  }
  return {
    played,
    wins,
    winRate: played ? wins / played : 0,
    avgRank: played ? games.reduce((n, g) => n + g.rank, 0) / played : 0,
    recent:  games.slice(-recentN).reverse(),
    rivals:  [...rivals.values()].sort((a, b) => b.games - a.games || b.ahead - a.ahead || a.name.localeCompare(b.name)),
  };
}
