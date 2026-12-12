// 首页：导入对局（chess.com / Lichess / PGN）+ 对局列表
import { fetchChessCom, fetchLichess, fromPGN } from './importers.js';
import { db, settings } from './storage.js';
import { S, $, $$, esc, toast, fmtDate, TC_NAME, SRC_NAME, outcome, OUT_NAME } from './util.js';
import { Q, enqueue, isQueued, cancel } from './queue.js';

export const SAMPLE_PGN = `[Event "示例对局 · 意大利开局实战"]
[Site "Chess.com"]
[Date "2026.12.01"]
[White "DemoPlayer"]
[Black "Opponent1050"]
[Result "1-0"]
[WhiteElo "1020"]
[BlackElo "1045"]
[TimeControl "600"]
[ECO "C50"]
[Opening "Italian Game: Giuoco Piano"]
[Termination "DemoPlayer won by checkmate"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Bb3 Bg4 8. h3 Bh5 9. Nbd2 Qd7 10. Re1 Rad8 11. Nf1 d5 12. exd5 Nxd5 13. Ng3 Bg6 14. Nxe5 Nxe5 15. Rxe5 c6 16. d4 Bd6 17. Re1 Bxg3 18. fxg3 Rfe8 19. Rxe8+ Rxe8 20. Bd2 Qe6 21. Qf3 Qe2 22. Qxe2 Rxe2 23. Rd1 Ne3 24. Bxe3 Rxe3 25. Kf2 Re7 26. d5 cxd5 27. Rxd5 Kf8 28. Rd8+ Re8 29. Rd7 Re7 30. Rd8+ Re8 31. Rxe8+ Kxe8 32. Ke3 Ke7 33. Kd4 Kd6 34. c4 f6 35. c5+ Kc6 36. Ba4+ Kc7 37. b4 Bf7 38. a3 Be6 39. Bc2 h6 40. Be4 Bd7 41. g4 a6 42. Bf5 Bc6 43. Be4 Bd7 44. Kd5 Bc6+ 45. Kd4 Bd7 46. Bf5 Bc6 47. g3 Bg2 48. h4 Bf3 49. Ke3 Bd5 50. Kd4 Bf3 51. Be4 Bxg4 52. a4 Bd7 53. a5 Bb5 54. Kd5 Bc6+ 55. Kd4 Bb5 56. Bf5 Bc6 57. Bg6 Kd7 58. Bf5+ Kc7 59. Bg6 Kd7 60. Bf5+ Ke7 61. Bc8 Kd8 62. Bf5 Ke7 63. g4 Kf7 64. h5 Ke7 65. Be4 Kd7 66. Bxc6+ Kxc6 67. Kc4 Kd7 68. Kd5 Kc7 69. b5 axb5 70. c6 bxc6+ 71. Kc5 Kb7 72. a6+ Kxa6 73. Kxc6 b4 74. Kd6 b3 75. Ke7 b2 76. Kf7 b1=Q 77. Kxg7 Qh7+ 78. Kxh7 1-0`;

let state = {
  platform: 'chesscom',
  loading: false,
  filter: 'all', // all | analyzed | unanalyzed
  games: [],
  showPgn: false,
};

export async function renderHome(root) {
  const cfg = settings.get();
  state.platform = cfg.lastPlatform || 'chesscom';
  state.games = (await db.all('games')).sort((a, b) => (b.date || 0) - (a.date || 0));

  const paint = () => {
    const cfgNow = settings.get();
    const userVal = state.platform === 'chesscom' ? cfgNow.chesscomUser : cfgNow.lichessUser;
    const filtered = state.games.filter((g) => {
      const done = !!S.analyses[g.id]?.done;
      if (state.filter === 'analyzed') return done;
      if (state.filter === 'unanalyzed') return !done;
      return true;
    });
    const analyzedCnt = state.games.filter((g) => S.analyses[g.id]?.done).length;
    const noKey = !cfgNow.apiKey;

    root.innerHTML = `
      <div class="container home-wrap">
        <section class="hero card">
          <div class="hero-head">
            <div>
              <div class="eyebrow">STOCKFISH 引擎 + DEEPSEEK 精准讲解</div>
              <h1>把每一盘棋，变成你的涨分阶梯</h1>
              <p class="sub">导入 chess.com 或 Lichess 对局，浏览器本地引擎逐着评估，AI 严格基于引擎事实用中文讲透每一步失误。</p>
            </div>
            ${
              noKey
                ? `<a class="key-banner" href="#/settings">
                    <span class="dot warn"></span>
                    <span>尚未配置 DeepSeek Key，点击前往设置 →</span>
                  </a>`
                : `<div class="key-banner ok"><span class="dot ok"></span><span>DeepSeek 已就绪 · 深度 ${cfgNow.depth}</span></div>`
            }
          </div>

          <div class="import-box">
            <div class="seg-tabs" role="tablist">
              <button class="seg ${state.platform === 'chesscom' ? 'active' : ''}" data-plat="chesscom">chess.com</button>
              <button class="seg ${state.platform === 'lichess' ? 'active' : ''}" data-plat="lichess">Lichess</button>
              <button class="seg ${state.showPgn ? 'active' : ''}" data-plat="pgn">粘贴 PGN</button>
            </div>

            ${
              state.showPgn
                ? `<div class="pgn-form">
                    <textarea id="pgnInput" rows="4" placeholder="在此粘贴完整 PGN 文本…"></textarea>
                    <div class="pgn-actions">
                      <input id="pgnUser" type="text" placeholder="你的用户名（可选，用于识别执白/执黑）" value="${esc(cfgNow.chesscomUser || cfgNow.lichessUser)}">
                      <button id="pgnBtn" class="btn primary">导入并复盘</button>
                    </div>
                  </div>`
                : `<form id="fetchForm" class="fetch-row">
                    <div class="input-wrap">
                      <input id="userInput" type="text" autocomplete="off"
                        placeholder="输入 ${state.platform === 'chesscom' ? 'chess.com' : 'Lichess'} 用户名（例如 hikaru）"
                        value="${esc(userVal)}">
                    </div>
                    <button id="fetchBtn" class="btn primary" type="submit" ${state.loading ? 'disabled' : ''}>
                      ${state.loading ? '<span class="spin"></span> 拉取中…' : '拉取最近对局'}
                    </button>
                    <button id="sampleBtn" class="btn ghost" type="button" title="导入一盘示例对局快速体验">体验示例对局</button>
                  </form>`
            }
          </div>
        </section>

        <section class="games-sec">
          <div class="sec-bar">
            <div class="sec-title">
              <h2>我的对局</h2>
              <span class="pill-cnt">${state.games.length} 盘 · 已分析 ${analyzedCnt} 盘</span>
            </div>
            <div class="sec-actions">
              <div class="filter-pills">
                <button class="fpill ${state.filter === 'all' ? 'active' : ''}" data-flt="all">全部</button>
                <button class="fpill ${state.filter === 'analyzed' ? 'active' : ''}" data-flt="analyzed">已分析</button>
                <button class="fpill ${state.filter === 'unanalyzed' ? 'active' : ''}" data-flt="unanalyzed">待分析</button>
              </div>
              ${
                state.games.some((g) => !S.analyses[g.id]?.done && !isQueued(g.id))
                  ? `<button id="batchBtn" class="btn subtle sm">批量分析前 5 盘</button>`
                  : ''
              }
            </div>
          </div>

          ${
            !filtered.length
              ? `<div class="empty card">
                  <img src="assets/pieces/wQ.svg" alt="" class="empty-ic">
                  <h3>${state.games.length ? '该筛选下暂无对局' : '还没有导入对局'}</h3>
                  <p>${state.games.length ? '试试切换筛选条件。' : '在上方输入你的 chess.com 或 Lichess 用户名，或者点击「体验示例对局」立即试玩。'}</p>
                </div>`
              : `<div class="game-list">${filtered.map(gameRow).join('')}</div>`
          }
        </section>
      </div>
    `;

    bindEvents();
  };

  function gameRow(g) {
    const an = S.analyses[g.id];
    const running = Q.running?.id === g.id;
    const queued = !running && isQueued(g.id);
    const err = Q.error[g.id];
    const out = outcome(g);
    const pct = running && Q.prog ? Math.round((Q.prog.n / Math.max(1, Q.prog.t)) * 100) : 0;
    const myAcc = an?.done ? (g.userColor ? an.acc[g.userColor] : an.acc.w) : null;
    const blunders = an?.done
      ? an.moves.filter((m) => (!g.userColor || m.color === g.userColor) && m.cls === 'blunder').length
      : 0;
    const mistakes = an?.done
      ? an.moves.filter((m) => (!g.userColor || m.color === g.userColor) && m.cls === 'mistake').length
      : 0;

    return `
      <div class="game-card ${an?.done ? 'done' : ''}" data-id="${esc(g.id)}">
        <div class="g-res ${out || 'neutral'}">${out ? OUT_NAME[out] : g.result}</div>
        <div class="g-main">
          <div class="g-players">
            <span class="p-side ${g.userColor === 'w' ? 'me' : ''}"><i class="sq-dot w"></i>${esc(g.white)}${g.whiteElo ? ` <small>${g.whiteElo}</small>` : ''}</span>
            <span class="vs">vs</span>
            <span class="p-side ${g.userColor === 'b' ? 'me' : ''}"><i class="sq-dot b"></i>${esc(g.black)}${g.blackElo ? ` <small>${g.blackElo}</small>` : ''}</span>
          </div>
          <div class="g-meta">
            <span class="tag">${SRC_NAME[g.source] || g.source}</span>
            <span class="tag">${TC_NAME[g.timeClass] || g.timeClass || '对局'}</span>
            ${g.opening ? `<span class="opening" title="${esc(g.opening)}">${esc(g.opening)}</span>` : ''}
            <span class="date">${fmtDate(g.date)}</span>
          </div>
        </div>
        <div class="g-stat">
          ${
            an?.done
              ? `<div class="acc-chip">
                  <span class="acc-num">${myAcc != null ? myAcc + '%' : '完成'}</span>
                  <span class="acc-sub">${blunders ? `<b class="c-bl">${blunders}漏</b> ` : ''}${mistakes ? `<b class="c-mi">${mistakes}误</b>` : !blunders ? '无重大失误' : ''}</span>
                </div>`
              : running
              ? `<div class="prog-mini">
                  <div class="prog-bar"><span style="width:${pct}%"></span></div>
                  <small>引擎分析 ${pct}%</small>
                </div>`
              : queued
              ? `<span class="badge-wait">排队中…</span>`
              : err
              ? `<span class="badge-err" title="${esc(err)}">分析出错</span>`
              : `<span class="badge-idle">未分析</span>`
          }
        </div>
        <div class="g-act">
          ${
            an?.done
              ? `<a class="btn primary sm" href="#/review/${encodeURIComponent(g.id)}">查看复盘</a>`
              : running || queued
              ? `<a class="btn subtle sm" href="#/review/${encodeURIComponent(g.id)}">查看进度</a>`
              : `<button class="btn primary sm" data-analyze="${esc(g.id)}">开始复盘</button>`
          }
          <button class="icon-btn del" data-del="${esc(g.id)}" title="删除此对局">✕</button>
        </div>
      </div>
    `;
  }

  function bindEvents() {
    $$('.seg', root).forEach((b) =>
      b.addEventListener('click', () => {
        const p = b.dataset.plat;
        if (p === 'pgn') {
          state.showPgn = true;
        } else {
          state.showPgn = false;
          state.platform = p;
          settings.set({ lastPlatform: p });
        }
        paint();
      })
    );

    $$('.fpill', root).forEach((b) =>
      b.addEventListener('click', () => {
        state.filter = b.dataset.flt;
        paint();
      })
    );

    const form = $('#fetchForm', root);
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const u = $('#userInput', root).value.trim();
        if (!u) return toast('请先输入用户名');
        state.loading = true;
        paint();
        try {
          if (state.platform === 'chesscom') settings.set({ chesscomUser: u });
          else settings.set({ lichessUser: u });
          const list = state.platform === 'chesscom' ? await fetchChessCom(u, 30) : await fetchLichess(u, 30);
          if (!list.length) {
            toast('未找到标准国际象棋对局');
          } else {
            await db.putMany('games', list);
            state.games = (await db.all('games')).sort((a, b) => (b.date || 0) - (a.date || 0));
            toast(`已同步 ${list.length} 盘对局`);
          }
        } catch (err) {
          toast(err.message || '拉取失败', 4500);
        } finally {
          state.loading = false;
          paint();
        }
      });
    }

    const sampleBtn = $('#sampleBtn', root);
    if (sampleBtn) {
      sampleBtn.addEventListener('click', async () => {
        const g = fromPGN(SAMPLE_PGN, 'DemoPlayer');
        g.id = 'sample_italian_1';
        g.source = 'chesscom';
        await db.put('games', g);
        state.games = (await db.all('games')).sort((a, b) => (b.date || 0) - (a.date || 0));
        toast('已导入示例对局，正在进入复盘…');
        enqueue(g);
        location.hash = '#/review/' + encodeURIComponent(g.id);
      });
    }

    const pgnBtn = $('#pgnBtn', root);
    if (pgnBtn) {
      pgnBtn.addEventListener('click', async () => {
        const txt = $('#pgnInput', root).value.trim();
        const u = $('#pgnUser', root).value.trim();
        if (!txt) return toast('请先粘贴 PGN');
        try {
          const g = fromPGN(txt, u);
          await db.put('games', g);
          enqueue(g);
          location.hash = '#/review/' + encodeURIComponent(g.id);
        } catch (err) {
          toast(err.message);
        }
      });
    }

    const batchBtn = $('#batchBtn', root);
    if (batchBtn) {
      batchBtn.addEventListener('click', () => {
        const todo = state.games.filter((g) => !S.analyses[g.id]?.done && !isQueued(g.id)).slice(0, 5);
        todo.forEach(enqueue);
        toast(`已将 ${todo.length} 盘加入后台分析队列`);
      });
    }

    $$('[data-analyze]', root).forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const g = state.games.find((x) => x.id === b.dataset.analyze);
        if (!g) return;
        enqueue(g);
        location.hash = '#/review/' + encodeURIComponent(g.id);
      })
    );

    $$('[data-del]', root).forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = b.dataset.del;
        cancel(id);
        await db.del('games', id);
        await db.del('analyses', id);
        delete S.analyses[id];
        state.games = state.games.filter((x) => x.id !== id);
        paint();
      })
    );

    $$('.game-card', root).forEach((card) =>
      card.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        const g = state.games.find((x) => x.id === card.dataset.id);
        if (!g) return;
        if (!S.analyses[g.id]?.done && !isQueued(g.id)) enqueue(g);
        location.hash = '#/review/' + encodeURIComponent(g.id);
      })
    );
  }

  paint();
  const onQ = () => paint();
  Q.listeners.add(onQ);
  return () => Q.listeners.delete(onQ);
}
