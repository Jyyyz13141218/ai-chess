// 通用工具 + 共享状态
export const S = {
  analyses: {}, // gameId -> 已完成的分析
};

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// 极简 Markdown：加粗 / 行内代码 / 列表 / 段落
export function md(text) {
  if (!text) return '';
  const lines = esc(text).split('\n');
  let out = '';
  let inList = false;
  for (let l of lines) {
    l = l.replace(/^#{1,4}\s*(.*)$/, '**$1**').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
    const m = /^\s*(?:[-*•]|\d+[.、)])\s+(.*)/.exec(l);
    if (m) {
      if (!inList) {
        out += '<ul>';
        inList = true;
      }
      out += '<li>' + m[1] + '</li>';
    } else {
      if (inList) {
        out += '</ul>';
        inList = false;
      }
      if (l.trim()) out += '<p>' + l + '</p>';
    }
  }
  if (inList) out += '</ul>';
  return out;
}

let toastTimer;
export function toast(msg, ms = 3200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const opt = d.getFullYear() === now.getFullYear() ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' };
  return d.toLocaleDateString('zh-CN', opt);
}

export const TC_NAME = { bullet: '子弹', blitz: '超快', rapid: '快棋', classical: '慢棋', daily: '长考' };
export const SRC_NAME = { chesscom: 'chess.com', lichess: 'Lichess', pgn: 'PGN' };

export function outcome(g) {
  if (g.result === '1/2-1/2') return 'draw';
  if (!g.userColor) return null;
  if (g.result === '1-0') return g.userColor === 'w' ? 'win' : 'loss';
  if (g.result === '0-1') return g.userColor === 'b' ? 'win' : 'loss';
  return null;
}
export const OUT_NAME = { win: '胜', loss: '负', draw: '和' };

export function numbered(fen, sans) {
  const parts = fen.split(' ');
  let turn = parts[1];
  let num = +parts[5] || 1;
  return sans.map((s, i) => {
    const lab = turn === 'w' ? `${num}.${s}` : i === 0 ? `${num}...${s}` : s;
    if (turn === 'b') num++;
    turn = turn === 'w' ? 'b' : 'w';
    return lab;
  });
}
