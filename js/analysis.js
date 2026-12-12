// 复盘分析核心：引擎逐步评估 → 胜率损失分级 → 程序化提取“事实”（供 AI 解释，避免胡说）
import { Chess } from '../vendor/chess.js';
import { parseClocks } from './importers.js';
import { loadOpeningBook, bookFlags } from './openings.js';

export const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME = { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' };
export const SIDE = { w: '白方', b: '黑方' };

export const CLS = {
  book: { label: '谱招', icon: 'book', color: '#7db9e8' },
  brilliant: { label: '妙手', icon: '!!', color: '#69d5d0' },
  great: { label: '好棋', icon: '!', color: '#75c6a0' },
  best: { label: '最佳着', icon: '★', color: '#7bc043' },
  excellent: { label: '好棋', icon: '✓', color: '#8fbf5a' },
  good: { label: '正常', icon: '•', color: '#9aa4b2' },
  inaccuracy: { label: '不准确', icon: '?!', color: '#e8c547' },
  mistake: { label: '失误', icon: '?', color: '#f08a3c' },
  blunder: { label: '漏着', icon: '??', color: '#e5484d' },
};

export const TAGS = {
  allowed_mate: '被将杀（没看到对方杀棋）',
  missed_mate: '错失杀棋',
  hung: '丢子（送子）',
  missed_win: '错失战术（没吃到该吃的子）',
  squandered: '优势没把握住',
  opening: '开局失误',
  endgame: '残局技术失误',
  positional: '中局判断（位置/计划）',
  time: '时间压力下失误',
};

export function winPct(cp) {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function material(fen) {
  let w = 0, b = 0;
  for (const ch of fen.split(' ')[0]) {
    if (!/[a-zA-Z]/.test(ch)) continue;
    const v = PIECE_VAL[ch.toLowerCase()] || 0;
    if (ch === ch.toLowerCase()) b += v;
    else w += v;
  }
  return { w, b };
}

function nonPawnMaterial(fen) {
  let t = 0;
  for (const ch of fen.split(' ')[0]) {
    const l = ch.toLowerCase();
    if ('nbrq'.includes(l) && /[a-zA-Z]/.test(ch)) t += PIECE_VAL[l];
  }
  return t;
}

export function phaseOf(fen, fullmove) {
  if (nonPawnMaterial(fen) <= 24) return 'endgame';
  if (fullmove <= 10) return 'opening';
  return 'middlegame';
}
export const PHASE_NAME = { opening: '开局', middlegame: '中局', endgame: '残局' };

function matFor(fen, color) {
  const m = material(fen);
  return color === 'w' ? m.w - m.b : m.b - m.w;
}

function scoreToWhite(score, turn) {
  let cp;
  let mate = null;
  if (score.type === 'cp') cp = score.value;
  else {
    const v = score.value;
    cp = v > 0 ? 10000 - v * 10 : -10000 - v * 10;
    if (v === 0) cp = -10000;
    mate = { by: v > 0 ? turn : turn === 'w' ? 'b' : 'w', n: Math.abs(v) };
  }
  return { cp: turn === 'w' ? cp : -cp, mate };
}

async function evalPosition(engine, fen, depth) {
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    const by = c.turn() === 'w' ? 'b' : 'w';
    return { cp: by === 'w' ? 10000 : -10000, mate: { by, n: 0 }, pv: [], d: 0 };
  }
  if (c.isGameOver()) return { cp: 0, mate: null, pv: [], d: 0 };
  const res = await engine.analyse(fen, { depth, multipv: 1 });
  const l = res.lines[0];
  if (!l) return { cp: 0, mate: null, pv: res.bestmove ? [res.bestmove] : [], d: 0 };
  const s = scoreToWhite(l.score, c.turn());
  return { ...s, pv: l.pv.slice(0, 10), d: l.depth };
}

export function pvToSan(fen, ucis, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of (ucis || []).slice(0, max)) {
    try {
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push({ san: mv.san, uci: u, fen: c.fen(), captured: mv.captured, color: mv.color, piece: mv.piece, to: mv.to });
    } catch {
      break;
    }
  }
  return out;
}

// 把一串 SAN 格式化为带回合数的文本：“12.Bxf7+ Kxf7 13.Ng5+”
export function pvText(fen, sans) {
  const parts = fen.split(' ');
  let turn = parts[1];
  let num = +parts[5] || 1;
  let out = [];
  sans.forEach((s, i) => {
    if (turn === 'w') out.push(`${num}.${s}`);
    else out.push(i === 0 ? `${num}...${s}` : s);
    if (turn === 'b') num++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  return out.join(' ');
}

export function hangingPieces(fen, color) {
  const c = new Chess(fen);
  const opp = color === 'w' ? 'b' : 'w';
  const res = [];
  for (const row of c.board()) {
    for (const p of row) {
      if (!p || p.color !== color || p.type === 'k') continue;
      const atk = c.attackers(p.square, opp);
      if (!atk.length) continue;
      const def = c.attackers(p.square, color);
      const minAtk = Math.min(...atk.map((s) => PIECE_VAL[c.get(s).type]));
      if (def.length === 0 || minAtk < PIECE_VAL[p.type]) {
        res.push({ square: p.square, piece: p.type, attackers: atk.map((s) => c.get(s).type + '@' + s), defenders: def.length });
      }
    }
  }
  return res;
}

function parseTC(tc) {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc || '');
  return m ? { base: +m[1], inc: +(m[2] || 0) } : null;
}

function computeMove(i, ctx) {
  const { hist, fens, positions, clocks, tc, bookMoves } = ctx;
  const m = hist[i];
  const color = m.color;
  const P0 = positions[i];
  const P1 = positions[i + 1];
  const fenBefore = fens[i];
  const fenAfter = fens[i + 1];
  const w0 = winPct(P0.cp);
  const w1 = winPct(P1.cp);
  const win0 = color === 'w' ? w0 : 100 - w0;
  const win1 = color === 'w' ? w1 : 100 - w1;
  const playedUci = m.from + m.to + (m.promotion || '');
  const bestUci = P0.pv[0];
  const isBest = playedUci === bestUci;
  const isBook = !!bookMoves?.[i];
  const loss = isBest ? 0 : Math.max(0, win0 - win1);
  const isMate = !!P1.mate && P1.mate.n === 0;
  const bookLabel = isBook && loss < 15 && !isMate;
  let cls;
  if (bookLabel) cls = 'book';
  else if (isBest) cls = 'best';
  else if (loss < 8) cls = 'good';
  else if (loss < 15) cls = 'inaccuracy';
  else if (loss < 25) cls = 'mistake';
  else cls = 'blunder';

  const bestLine = pvToSan(fenBefore, P0.pv, 8);
  const replyLine = pvToSan(fenAfter, P1.pv, 8);
  const matBefore = matFor(fenBefore, color);
  const settle = (line, baseFen) => {
    const vals = [2, 4].map((k) => (line.length ? matFor(line[Math.min(k, line.length) - 1].fen, color) : matFor(baseFen, color)));
    return Math.min(...vals);
  };
  const playedDelta = settle(replyLine, fenAfter) - matBefore;
  const bestDelta = settle(bestLine, fenBefore) - matBefore;
  if (!bookLabel && isBest) {
    const sacrificeTaken = replyLine[0]?.captured === m.piece && replyLine[0]?.to === m.to && PIECE_VAL[m.piece] >= 3;
    if (sacrificeTaken && playedDelta <= -2 && win1 >= 65) cls = 'brilliant';
    else if (isMate || (win0 < 80 && playedDelta >= 2 && (m.captured || m.san.includes('+')))) cls = 'great';
  }

  const fullmove = +fenBefore.split(' ')[5] || Math.floor(i / 2) + 1;
  const phase = phaseOf(fenBefore, fullmove);

  // 用时
  let spent = null;
  let left = null;
  if (clocks.length > i) {
    left = clocks[i];
    const prev = i >= 2 ? clocks[i - 2] : tc ? tc.base : null;
    if (prev != null) spent = Math.max(0, +(prev + (tc ? tc.inc : 0) - left).toFixed(1));
  }

  const tags = [];
  const hungAfter = hangingPieces(fenAfter, color);
  const hangBefore = hangingPieces(fenBefore, color);
  const matedBy = P1.mate && P1.mate.by !== color;
  const hadMate = P0.mate && P0.mate.by === color;
  const stillMate = P1.mate && P1.mate.by === color;
  if (!bookLabel && !isBest && loss >= 8) {
    if (matedBy) tags.push('allowed_mate');
    if (hadMate && !stillMate) tags.push('missed_mate');
    if (playedDelta <= -2 && playedDelta < bestDelta - 1) tags.push('hung');
    else if (bestDelta >= 2 && bestDelta - playedDelta >= 2) tags.push('missed_win');
    if (win0 >= 70 && win1 < 55) tags.push('squandered');
    if (left != null && tc && left < Math.max(20, tc.base * 0.1)) tags.push('time');
  }
  let tag = null;
  if (!bookLabel && loss >= 15) {
    tag = ['allowed_mate', 'missed_mate', 'hung', 'missed_win', 'squandered'].find((t) => tags.includes(t));
    if (!tag) tag = phase === 'opening' ? 'opening' : phase === 'endgame' ? 'endgame' : 'positional';
  }

  const sfx = (P) => (P.mate ? `${P.mate.by === 'w' ? '白方' : '黑方'}${P.mate.n}步杀` : (P.cp / 100 >= 0 ? '+' : '') + (P.cp / 100).toFixed(1));

  return {
    i,
    ply: i + 1,
    moveNo: Math.floor(i / 2) + 1,
    color,
    san: m.san,
    uci: playedUci,
    from: m.from,
    to: m.to,
    captured: m.captured || null,
    cls,
    isBook,
    loss: +loss.toFixed(1),
    win0: +win0.toFixed(1),
    win1: +win1.toFixed(1),
    bestUci,
    bestSan: bestLine[0]?.san || null,
    bestLine: bestLine.map((x) => x.san),
    replyLine: replyLine.map((x) => x.san),
    replyFirst: replyLine[0] ? { san: replyLine[0].san, captured: replyLine[0].captured || null, piece: replyLine[0].piece } : null,
    bestCaptured: bestLine[0]?.captured || null,
    playedDelta,
    bestDelta,
    tags,
    tag,
    phase,
    hung: hungAfter,
    hangBefore,
    spent,
    left,
    evalBefore: sfx(P0),
    evalAfter: sfx(P1),
    isMate,
  };
}

export function accuracyOf(moves, color) {
  const mine = moves.filter((m) => m.color === color);
  if (!mine.length) return null;
  const s = mine.reduce((a, m) => a + Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * m.loss) - 3.1669)), 0);
  return +(s / mine.length).toFixed(1);
}

export function countsOf(moves, color) {
  const c = { book: 0, brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  moves.filter((m) => m.color === color).forEach((m) => c[m.cls]++);
  return c;
}

export async function analyzeGame(game, engine, { depth = 14, onProgress, isCancelled } = {}) {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const hist = chess.history({ verbose: true });
  const fens = [hist[0].before, ...hist.map((m) => m.after)];
  const clocks = parseClocks(game.pgn);
  const tc = parseTC(game.timeControl);
  const book = await loadOpeningBook().catch(() => null);
  const bookMoves = bookFlags(book, hist.map((move) => move.san));
  const positions = [];
  const moves = [];
  const ctx = { hist, fens, positions, clocks, tc, bookMoves };
  await engine.newGame();
  const build = (done) => ({
    id: game.id,
    version: 3,
    depth,
    fens,
    positions,
    moves: [...moves],
    total: fens.length,
    done,
    acc: { w: accuracyOf(moves, 'w'), b: accuracyOf(moves, 'b') },
    createdAt: Date.now(),
    explanations: {},
    chats: {},
    summary: '',
  });
  for (let i = 0; i < fens.length; i++) {
    if (isCancelled && isCancelled()) throw new Error('cancelled');
    positions.push(await evalPosition(engine, fens[i], depth));
    if (i >= 1) moves.push(computeMove(i - 1, ctx));
    onProgress && onProgress(i + 1, fens.length, build(false));
  }
  return build(true);
}

export function criticalMoves(analysis, color, n = 3) {
  return analysis.moves
    .filter((m) => (!color || m.color === color) && (m.cls === 'mistake' || m.cls === 'blunder'))
    .sort((a, b) => b.loss - a.loss)
    .slice(0, n)
    .sort((a, b) => a.i - b.i);
}

export function focusMoves(analysis, color, n = 4) {
  const mine = analysis.moves.filter((move) => !color || move.color === color);
  const errors = [...mine]
    .filter((move) => move.cls === 'mistake' || move.cls === 'blunder')
    .sort((a, b) => b.loss - a.loss)
    .slice(0, Math.min(3, n));
  const good = mine.find((move) => move.cls === 'brilliant') || mine.find((move) => move.cls === 'great');
  const picks = [...errors];
  if (good && picks.length < n) picks.push(good);
  if (!picks.length) picks.push(...[...mine].filter((move) => !move.isBook).sort((a, b) => b.loss - a.loss).slice(0, 2));
  return picks.sort((a, b) => a.i - b.i);
}

export async function upgradeAnalysis(game, analysis) {
  if (!analysis?.done || analysis.version >= 3 || !analysis.positions?.length) return analysis;
  const book = await loadOpeningBook().catch(() => null);
  if (!book) return analysis;
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const hist = chess.history({ verbose: true });
  const fens = [hist[0]?.before || new Chess().fen(), ...hist.map((move) => move.after)];
  if (analysis.positions.length !== fens.length) return analysis;
  const ctx = {
    hist, fens, positions: analysis.positions,
    clocks: parseClocks(game.pgn), tc: parseTC(game.timeControl),
    bookMoves: bookFlags(book, hist.map((move) => move.san)),
  };
  const moves = hist.map((_, i) => computeMove(i, ctx));
  return { ...analysis, version: 3, moves, acc: { w: accuracyOf(moves, 'w'), b: accuracyOf(moves, 'b') } };
}

export function pieceListText(fen) {
  const c = new Chess(fen);
  const lists = { w: {}, b: {} };
  for (const row of c.board())
    for (const p of row) {
      if (!p) continue;
      (lists[p.color][p.type] = lists[p.color][p.type] || []).push(p.square);
    }
  const fmt = (col) =>
    ['k', 'q', 'r', 'b', 'n', 'p']
      .filter((t) => lists[col][t])
      .map((t) => (t === 'p' ? '兵 ' + lists[col][t].join(' ') : lists[col][t].map((s) => (t === 'p' ? '' : t.toUpperCase()) + s).join(' ')))
      .join('；');
  return { w: fmt('w'), b: fmt('b') };
}
