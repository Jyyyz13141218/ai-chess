// 自由打谱 + CC0 开局谱线路练习
import { Chess } from '../vendor/chess.js';
import { renderBoard } from './board.js';
import { bookNode, displayOpeningName, loadOpeningBook, nextBookMoves, searchOpenings } from './openings.js';
import { fromPGN } from './importers.js';
import { db } from './storage.js';
import { $, $$, esc, toast, numbered } from './util.js';

let sans = [];
let cursor = 0;
let orientation = 'w';
let title = '自由打谱';

function atCursor() {
  const chess = new Chess();
  for (const san of sans.slice(0, cursor)) chess.move(san);
  return chess;
}

function allMovesPgn() {
  const chess = new Chess();
  for (const san of sans) chess.move(san);
  return chess.pgn();
}

export async function renderNotation(root) {
  let book = null;
  let selected = null;
  let search = '';
  root.innerHTML = `<div class="container notation-wrap"><div class="page-head"><div><h1>打谱与开局练习</h1><p class="sub">点击棋子和目标格走棋，或选择开局线路逐步回看。按标准规则记录，支持复制 PGN。</p></div></div><div class="notation-grid"><section class="card notation-board-card"><div class="notation-title" id="notationTitle"></div><div id="notationBoard" class="board notation-board"></div><div class="ctrl-bar notation-controls"><button class="ctrl-btn" id="ntFirst" title="回到起点">⏮</button><button class="ctrl-btn" id="ntPrev" title="上一步">◀</button><button class="ctrl-btn" id="ntNext" title="下一步">▶</button><button class="ctrl-btn" id="ntLast" title="到最后">⏭</button><button class="ctrl-btn" id="ntFlip">⇅ 翻转</button><button class="ctrl-btn" id="ntUndo">撤回一步</button><button class="ctrl-btn" id="ntReset">新建棋谱</button></div><div class="notation-san-entry"><input id="ntSan" placeholder="也可输入 SAN 走法，例如 Nf3 或 O-O"><button class="btn subtle sm" id="ntSanBtn">落子</button></div><p class="muted xs notation-hint">兵升变默认选择后；若需其他升变棋子，可在 SAN 输入框填写，如 e8=N。</p></section><section class="card notation-moves-card"><div class="card-head"><h3>当前棋谱</h3><span id="ntStep" class="muted xs"></span></div><div id="ntMoves" class="notation-moves"></div><div class="card-head notation-next-head"><h3>开局谱下一步</h3><span class="muted xs">括号内是收录的线路数</span></div><div id="ntNextBook" class="notation-next"></div><div class="notation-actions"><button id="ntCopy" class="btn subtle sm">复制 PGN</button><button id="ntReview" class="btn primary sm">保存并复盘</button></div><details class="notation-import"><summary>粘贴已有 PGN 棋谱</summary><textarea id="ntPgn" rows="5" placeholder="在这里粘贴完整 PGN"></textarea><button id="ntImport" class="btn subtle sm">载入棋谱</button></details></section><section class="card notation-library"><div class="card-head"><h3>开局谱库</h3><span class="muted xs">Lichess · CC0</span></div><input id="ntSearch" type="search" placeholder="搜索名称或 ECO 编码，例如 Italian / C50"><div id="ntResults" class="notation-results"></div><p class="muted xs notation-source">谱线来自 <a href="https://github.com/lichess-org/chess-openings" target="_blank" rel="noopener">Lichess 开局数据</a>；可继续阅读 <a href="https://en.wikibooks.org/wiki/Chess_Opening_Theory" target="_blank" rel="noopener">Wikibooks 开局理论</a>。谱线用于练习，不表示每一步都适合你的局面。</p></section></div></div>`;

  try {
    book = await loadOpeningBook();
  } catch {
    toast('开局库加载失败，仍可自由打谱或导入 PGN');
  }

  function paintBoard() {
    const chess = atCursor();
    $('#notationTitle', root).textContent = `${title} · ${cursor}/${sans.length} 步`;
    renderBoard($('#notationBoard', root), { fen: chess.fen(), orientation });
    $$('.sq', root).forEach((square) => {
      square.classList.toggle('selected', square.dataset.sq === selected);
      square.addEventListener('click', () => clickSquare(square.dataset.sq));
    });
    $('#ntStep', root).textContent = chess.isGameOver() ? '对局结束' : `${chess.turn() === 'w' ? '白方' : '黑方'}走`;
    $('#ntMoves', root).innerHTML = sans.length
      ? numbered(new Chess().fen(), sans).map((label, i) => `<button class="notation-move ${cursor === i + 1 ? 'active' : ''}" data-step="${i + 1}">${esc(label)}</button>`).join('')
      : '<p class="muted">还没有走法。点击棋盘开始，或从右侧选一条开局谱。</p>';
    $$('[data-step]', root).forEach((button) => button.addEventListener('click', () => { cursor = +button.dataset.step; selected = null; paintBoard(); }));
    const node = bookNode(book, sans.slice(0, cursor));
    const suggestions = nextBookMoves(book, sans.slice(0, cursor), 8);
    $('#ntNextBook', root).innerHTML = suggestions.length
      ? suggestions.map((item) => `<button class="btn subtle sm" data-book-san="${esc(item.san)}">${esc(item.san)} <small>(${item.count})</small></button>`).join('')
      : `<span class="muted xs">${node ? '这条谱线没有后续收录走法' : '当前局面不在已收录的开局线路中'}</span>`;
    $$('[data-book-san]', root).forEach((button) => button.addEventListener('click', () => playSan(button.dataset.bookSan)));
  }

  function playSan(san) {
    const chess = atCursor();
    try {
      const move = chess.move(san);
      sans = [...sans.slice(0, cursor), move.san];
      cursor++;
      selected = null;
      title = '自由打谱';
      $('#ntSan', root).value = '';
      paintBoard();
    } catch {
      toast(`当前局面不能走 ${san}`);
    }
  }

  function clickSquare(square) {
    const chess = atCursor();
    const piece = chess.get(square);
    if (!selected) {
      if (piece?.color === chess.turn()) selected = square;
      paintBoard();
      return;
    }
    if (square === selected) { selected = null; paintBoard(); return; }
    if (piece?.color === chess.turn()) { selected = square; paintBoard(); return; }
    try {
      const move = chess.move({ from: selected, to: square, promotion: 'q' });
      sans = [...sans.slice(0, cursor), move.san];
      cursor++;
      title = '自由打谱';
      selected = null;
      paintBoard();
    } catch {
      selected = null;
      paintBoard();
      toast('这步棋不合法');
    }
  }

  function paintSearch() {
    const results = searchOpenings(book, search, 30);
    $('#ntResults', root).innerHTML = results.length
      ? results.map((item, i) => `<button class="opening-result" data-result="${i}"><b>${esc(item.eco)}</b><span>${esc(displayOpeningName(item))}</span><small>${item.moves.length} 步</small></button>`).join('')
      : '<p class="muted xs">没有找到匹配的开局谱。</p>';
    $$('[data-result]', root).forEach((button) => button.addEventListener('click', () => {
      const item = results[+button.dataset.result];
      if (!item) return;
      sans = [...item.moves];
      cursor = 0;
      selected = null;
      title = `${item.eco} · ${displayOpeningName(item)}`;
      paintBoard();
    }));
  }

  $('#ntFirst', root).addEventListener('click', () => { cursor = 0; selected = null; paintBoard(); });
  $('#ntPrev', root).addEventListener('click', () => { cursor = Math.max(0, cursor - 1); selected = null; paintBoard(); });
  $('#ntNext', root).addEventListener('click', () => { cursor = Math.min(sans.length, cursor + 1); selected = null; paintBoard(); });
  $('#ntLast', root).addEventListener('click', () => { cursor = sans.length; selected = null; paintBoard(); });
  $('#ntFlip', root).addEventListener('click', () => { orientation = orientation === 'w' ? 'b' : 'w'; paintBoard(); });
  $('#ntUndo', root).addEventListener('click', () => { sans = sans.slice(0, Math.max(0, cursor - 1)); cursor = sans.length; selected = null; paintBoard(); });
  $('#ntReset', root).addEventListener('click', () => { sans = []; cursor = 0; selected = null; title = '自由打谱'; paintBoard(); });
  $('#ntSanBtn', root).addEventListener('click', () => playSan($('#ntSan', root).value.trim()));
  $('#ntSan', root).addEventListener('keydown', (event) => { if (event.key === 'Enter') playSan(event.currentTarget.value.trim()); });
  $('#ntSearch', root).addEventListener('input', (event) => { search = event.currentTarget.value; paintSearch(); });
  $('#ntCopy', root).addEventListener('click', async () => {
    if (!sans.length) return toast('还没有可复制的走法');
    try { await navigator.clipboard.writeText(allMovesPgn()); toast('已复制 PGN'); }
    catch { toast('复制失败，请检查浏览器剪贴板权限'); }
  });
  $('#ntImport', root).addEventListener('click', () => {
    const text = $('#ntPgn', root).value.trim();
    if (!text) return toast('请先粘贴 PGN');
    try {
      const chess = new Chess(); chess.loadPgn(text);
      if (!chess.history().length) throw new Error('没有走法');
      sans = chess.history(); cursor = sans.length; selected = null; title = '导入棋谱'; paintBoard();
      toast(`已载入 ${sans.length} 步`);
    } catch (error) { toast(`PGN 无法识别：${error.message}`); }
  });
  $('#ntReview', root).addEventListener('click', async () => {
    if (sans.length < 2) return toast('至少走两步后才能保存复盘');
    const pgn = `[Event "手动打谱"]\n[White "白方"]\n[Black "黑方"]\n\n${allMovesPgn()}`;
    const game = fromPGN(pgn);
    await db.put('games', game);
    location.hash = '#/review/' + encodeURIComponent(game.id);
  });

  paintBoard();
  paintSearch();
  return () => {};
}
