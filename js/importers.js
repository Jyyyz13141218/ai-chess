// 对局导入：chess.com、Lichess、PGN 粘贴
import { Chess } from '../vendor/chess.js';

export function parseHeaders(pgn) {
  const h = {};
  const re = /^\[(\w+)\s+"(.*)"\]\s*$/gm;
  let m;
  while ((m = re.exec(pgn))) h[m[1]] = m[2];
  return h;
}

function openingFromEcoUrl(url) {
  if (!url) return '';
  const slug = decodeURIComponent(url.split('/openings/')[1] || '');
  // 去掉末尾的着法部分，如 "...-3.Nf3-Nc6"
  return slug.replace(/-\d+\..*$/, '').replace(/-/g, ' ').trim();
}

function timeClassFromTC(tc) {
  if (!tc || tc === '-') return 'classical';
  if (tc.includes('/')) return 'daily';
  const [base, inc] = tc.split('+').map(Number);
  const est = base + 40 * (inc || 0);
  if (est < 180) return 'bullet';
  if (est < 600) return 'blitz';
  if (est < 1800) return 'rapid';
  return 'classical';
}

function userColorOf(white, black, username) {
  if (!username) return null;
  const u = username.toLowerCase();
  if ((white || '').toLowerCase() === u) return 'w';
  if ((black || '').toLowerCase() === u) return 'b';
  return null;
}

async function fetchJSON(url, opts) {
  let res;
  try {
    res = await fetch(url, opts);
  } catch (e) {
    throw new Error('网络请求失败，请检查网络连接（' + e.message + '）');
  }
  if (res.status === 404) throw new Error('找不到该用户，请检查用户名拼写');
  if (res.status === 429) throw new Error('请求太频繁，请稍等一分钟再试');
  if (!res.ok) throw new Error('请求失败：HTTP ' + res.status);
  return res;
}

export async function fetchChessCom(username, max = 40) {
  const u = username.trim().toLowerCase();
  let res;
  try {
    res = await fetchJSON(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`);
  } catch (error) {
    if (/网络请求失败|HTTP 403/.test(error.message)) {
      throw new Error('chess.com 暂时拒绝了当前网络的公开 API 请求。请稍后重试，或在 chess.com 下载 PGN 后使用「粘贴 PGN」导入。');
    }
    throw error;
  }
  const { archives = [] } = await res.json();
  if (!archives.length) return [];
  const games = [];
  for (let i = archives.length - 1; i >= 0 && games.length < max && i >= archives.length - 4; i--) {
    let r;
    try {
      r = await fetchJSON(archives[i]);
    } catch (error) {
      if (/网络请求失败|HTTP 403/.test(error.message)) {
        throw new Error('chess.com 暂时拒绝了对局档案请求。请稍后重试，或下载 PGN 后使用「粘贴 PGN」导入。');
      }
      throw error;
    }
    const data = await r.json();
    const list = (data.games || []).filter((g) => g.rules === 'chess' && g.pgn).reverse();
    games.push(...list);
  }
  return games.slice(0, max).map((g) => {
    const h = parseHeaders(g.pgn);
    const white = g.white?.username || h.White;
    const black = g.black?.username || h.Black;
    return {
      id: 'cc_' + (g.uuid || g.url?.split('/').pop() || g.end_time),
      source: 'chesscom',
      url: g.url,
      pgn: g.pgn,
      white,
      black,
      whiteElo: g.white?.rating || +h.WhiteElo || null,
      blackElo: g.black?.rating || +h.BlackElo || null,
      result: h.Result || '*',
      termination: h.Termination || '',
      timeClass: g.time_class || timeClassFromTC(g.time_control),
      timeControl: g.time_control || h.TimeControl,
      date: (g.end_time || 0) * 1000,
      opening: openingFromEcoUrl(h.ECOUrl || g.eco),
      eco: h.ECO || '',
      userColor: userColorOf(white, black, u),
      username: u,
    };
  });
}

export async function fetchLichess(username, max = 40) {
  const u = username.trim();
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(u)}?max=${max}&pgnInJson=true&opening=true&clocks=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`;
  const res = await fetchJSON(url, { headers: { Accept: 'application/x-ndjson' } });
  const text = await res.text();
  const lines = text.split('\n').filter((l) => l.trim());
  return lines
    .map((l) => JSON.parse(l))
    .filter((g) => g.variant === 'standard' && g.pgn && g.moves)
    .map((g) => {
      const white = g.players?.white?.user?.name || 'Anonymous';
      const black = g.players?.black?.user?.name || 'Anonymous';
      const h = parseHeaders(g.pgn);
      return {
        id: 'li_' + g.id,
        source: 'lichess',
        url: 'https://lichess.org/' + g.id,
        pgn: g.pgn,
        white,
        black,
        whiteElo: g.players?.white?.rating || null,
        blackElo: g.players?.black?.rating || null,
        result: h.Result || (g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2'),
        termination: g.status || '',
        timeClass: g.speed === 'correspondence' ? 'daily' : g.speed === 'ultraBullet' ? 'bullet' : g.speed,
        timeControl: h.TimeControl || '',
        date: g.lastMoveAt || g.createdAt,
        opening: g.opening?.name || h.Opening || '',
        eco: g.opening?.eco || h.ECO || '',
        userColor: userColorOf(white, black, u),
        username: u.toLowerCase(),
      };
    })
    .slice(0, max);
}

export function fromPGN(pgn, username = '') {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn.trim());
  } catch (e) {
    throw new Error('PGN 格式无法识别：' + e.message);
  }
  if (chess.history().length < 2) throw new Error('PGN 中着法太少');
  const h = parseHeaders(pgn);
  const white = h.White || '白方';
  const black = h.Black || '黑方';
  let hash = 0;
  for (let i = 0; i < pgn.length; i++) hash = (hash * 31 + pgn.charCodeAt(i)) | 0;
  let date = Date.now();
  if (h.UTCDate || h.Date) {
    const d = Date.parse((h.UTCDate || h.Date).replace(/\./g, '-'));
    if (!isNaN(d)) date = d;
  }
  return {
    id: 'pgn_' + Math.abs(hash).toString(36),
    source: 'pgn',
    url: h.Link || h.Site?.startsWith('http') ? h.Link || h.Site : '',
    pgn: pgn.trim(),
    white,
    black,
    whiteElo: +h.WhiteElo || null,
    blackElo: +h.BlackElo || null,
    result: h.Result || '*',
    termination: h.Termination || '',
    timeClass: timeClassFromTC(h.TimeControl),
    timeControl: h.TimeControl || '',
    date,
    opening: h.Opening || openingFromEcoUrl(h.ECOUrl),
    eco: h.ECO || '',
    userColor: userColorOf(white, black, username),
    username: username.toLowerCase(),
  };
}

// 解析 PGN 中的时钟注释 [%clk 0:02:59.9]
export function parseClocks(pgn) {
  const out = [];
  const re = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/g;
  let m;
  while ((m = re.exec(pgn))) out.push(+m[1] * 3600 + +m[2] * 60 + +m[3]);
  return out;
}
