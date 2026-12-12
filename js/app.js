// 应用入口与路由
import { db, settings } from './storage.js';
import { S, $$, $ } from './util.js';
import { Q } from './queue.js';
import { renderHome } from './home.js';
import { renderReview } from './review.js';
import { renderStats } from './stats.js';
import { renderSettings } from './settings.js';
import { renderNotation } from './notation.js';
import { upgradeAnalysis } from './analysis.js';

let cleanup = null;

function updateQueuePill() {
  const pill = $('#qpill');
  if (!pill) return;
  if (Q.running && Q.prog) {
    const pct = Math.round((Q.prog.n / Math.max(1, Q.prog.t)) * 100);
    const wait = Q.queue.length ? ` (+${Q.queue.length})` : '';
    pill.classList.remove('hidden');
    pill.innerHTML = `<a href="#/review/${encodeURIComponent(Q.running.id)}"><span class="spin sm"></span> 引擎分析中 ${pct}%${wait}</a>`;
  } else {
    pill.classList.add('hidden');
  }
}

async function route() {
  if (cleanup) {
    try {
      cleanup();
    } catch {}
    cleanup = null;
  }
  const app = $('#app');
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const params = new URLSearchParams(query || '');

  let nav = 'home';
  if (path.startsWith('/review/')) {
    nav = 'home';
    const id = decodeURIComponent(path.slice('/review/'.length));
    const ply = params.has('ply') ? +params.get('ply') : null;
    cleanup = await renderReview(app, id, isNaN(ply) ? null : ply);
  } else if (path === '/stats') {
    nav = 'stats';
    cleanup = await renderStats(app);
  } else if (path === '/settings') {
    nav = 'settings';
    cleanup = await renderSettings(app);
  } else if (path === '/notation') {
    nav = 'notation';
    cleanup = await renderNotation(app);
  } else {
    nav = 'home';
    cleanup = await renderHome(app);
  }

  $$('header.top nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
}

async function boot() {
  const cfg = settings.get();
  document.body.dataset.board = cfg.boardTheme || 'green';
  try {
    const [list, games] = await Promise.all([db.all('analyses'), db.all('games')]);
    const byId = new Map(games.map((game) => [game.id, game]));
    for (const analysis of list) {
      const game = byId.get(analysis.id);
      const updated = game ? await upgradeAnalysis(game, analysis) : analysis;
      S.analyses[updated.id] = updated;
      if (updated !== analysis) await db.put('analyses', updated);
    }
  } catch (e) {
    console.error('IndexedDB load error:', e);
  }
  Q.global = updateQueuePill;
  window.addEventListener('hashchange', route);
  route();
}

boot();
