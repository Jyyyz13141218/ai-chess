// 棋盘渲染（纯 DOM + SVG 箭头）
const pieceUrl = (c, t) => `assets/pieces/${c}${t.toUpperCase()}.svg`;

export function sqToXY(sq, orientation) {
  const file = sq.charCodeAt(0) - 97;
  const rank = +sq[1];
  return orientation === 'w' ? { col: file, row: 8 - rank } : { col: 7 - file, row: rank - 1 };
}

function arrowSvg(a, o) {
  const f = sqToXY(a.from, o);
  const t = sqToXY(a.to, o);
  const x1 = f.col + 0.5, y1 = f.row + 0.5, x2 = t.col + 0.5, y2 = t.row + 0.5;
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const px = -uy, py = ux;
  const tipX = x2 - ux * 0.1, tipY = y2 - uy * 0.1;
  const bx = x2 - ux * 0.42, by = y2 - uy * 0.42;
  const sx = x1 + ux * 0.18, sy = y1 + uy * 0.18;
  const col = a.color || '#96bc4b';
  return `<g opacity="${a.opacity ?? 0.85}">
    <line x1="${sx}" y1="${sy}" x2="${bx}" y2="${by}" stroke="${col}" stroke-width="0.17" stroke-linecap="round"/>
    <polygon points="${tipX},${tipY} ${bx + px * 0.24},${by + py * 0.24} ${bx - px * 0.24},${by - py * 0.24}" fill="${col}"/>
  </g>`;
}

export function renderBoard(el, { fen, orientation = 'w', last = null, badge = null, arrows = [], check = null }) {
  const rows = fen.split(' ')[0].split('/');
  const grid = rows.map((r) => {
    const out = [];
    for (const ch of r) {
      if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) out.push(null);
      else out.push(ch);
    }
    return out;
  });
  let html = '';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const file = orientation === 'w' ? c : 7 - c;
      const rank = orientation === 'w' ? 8 - r : r + 1;
      const sq = String.fromCharCode(97 + file) + rank;
      const light = (file + rank) % 2 === 1;
      const p = grid[8 - rank][file];
      const cls = ['sq', light ? 'l' : 'd'];
      if (last && (last.from === sq || last.to === sq)) cls.push('hl');
      if (check === sq) cls.push('chk');
      let inner = '';
      if (c === 0) inner += `<i class="rk">${rank}</i>`;
      if (r === 7) inner += `<i class="fl">${String.fromCharCode(97 + file)}</i>`;
      if (p) {
        const color = p === p.toUpperCase() ? 'w' : 'b';
        inner += `<img class="pc" draggable="false" src="${pieceUrl(color, p.toLowerCase())}" alt="">`;
      }
      if (badge && badge.square === sq) {
        inner += `<span class="bdg" style="background:${badge.color}" title="${badge.title || ''}">${badge.icon}</span>`;
      }
      html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
    }
  }
  const svg = `<svg class="arrows" viewBox="0 0 8 8">${arrows.map((a) => arrowSvg(a, orientation)).join('')}</svg>`;
  el.innerHTML = html + svg;
}
