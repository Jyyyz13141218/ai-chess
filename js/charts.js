// 评估曲线图（SVG）
export function evalGraph(el, { wins, total, moves, cur, onSelect }) {
  const W = Math.max(300, el.clientWidth || 600);
  const H = 120;
  const N = Math.max(total, 2);
  const x = (i) => (i / (N - 1)) * W;
  const y = (w) => H * (1 - w / 100);
  const pts = [];
  wins.forEach((w, i) => {
    if (w != null) pts.push([x(i), y(w)]);
  });
  let area = '';
  let line = '';
  if (pts.length) {
    line = 'M' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L');
    area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
  }
  const colors = { brilliant: '#69d5d0', great: '#75c6a0', mistake: '#f08a3c', blunder: '#e5484d', inaccuracy: '#e8c547' };
  const dots = (moves || [])
    .map((m, i) => {
      const c = colors[m.cls];
      if (!c || wins[i + 1] == null) return '';
      return `<circle cx="${x(i + 1).toFixed(1)}" cy="${y(wins[i + 1]).toFixed(1)}" r="${m.cls === 'inaccuracy' ? 2.5 : 3.8}" fill="${c}" stroke="#0e1117" stroke-width="1"/>`;
    })
    .join('');
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="egraph">
    <rect width="${W}" height="${H}" rx="8" fill="#242a36"/>
    <path d="${area}" fill="#e9ecf1" opacity="0.92"/>
    <path d="${line}" fill="none" stroke="#fff" stroke-width="1.5"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#7c8696" stroke-dasharray="3 4" opacity="0.7"/>
    ${dots}
    <line x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${H}" stroke="#7bd88f" stroke-width="2"/>
    <rect width="${W}" height="${H}" fill="transparent" style="cursor:pointer" class="eg-hit"/>
  </svg>`;
  const hit = el.querySelector('.eg-hit');
  const pick = (e) => {
    const r = hit.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (N - 1));
    onSelect(Math.max(0, Math.min(N - 1, i)));
  };
  let down = false;
  hit.addEventListener('mousedown', (e) => {
    down = true;
    pick(e);
    window.addEventListener('mouseup', () => (down = false), { once: true });
  });
  hit.addEventListener('mousemove', (e) => down && pick(e));
}
