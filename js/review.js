// 复盘页面：棋盘 + 胜率条 + 曲线图 + 走法表 + 变化演示 + AI 精准讲解/追问 + 整盘总结
import { Chess } from '../vendor/chess.js';
import { renderBoard } from './board.js';
import { evalGraph } from './charts.js';
import { CLS, TAGS, SIDE, PHASE_NAME, winPct, countsOf, focusMoves } from './analysis.js';
import { explainMessages, chatMessages, summaryMessages, streamChat } from './ai.js';
import { db, settings } from './storage.js';
import { Q, enqueue, isQueued } from './queue.js';
import { S, $, $$, esc, md, toast, numbered, TC_NAME, fmtDate } from './util.js';

function findKingSq(fen, color) {
  const rows = fen.split(' ')[0].split('/');
  const target = color === 'w' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) c += +ch;
      else {
        if (ch === target) return String.fromCharCode(97 + c) + (8 - r);
        c++;
      }
    }
  }
  return null;
}

function checkSquare(fen) {
  try {
    const ch = new Chess(fen);
    if (ch.isCheck()) return findKingSq(fen, ch.turn());
  } catch {}
  return null;
}

function evalLabel(pos) {
  if (!pos) return '0.0';
  if (pos.mate) return (pos.mate.by === 'w' ? '+' : '-') + 'M' + pos.mate.n;
  const v = pos.cp / 100;
  return (v >= 0 ? '+' : '') + v.toFixed(1);
}

export async function renderReview(root, gameId, initPly = null) {
  const game = await db.get('games', gameId);
  if (!game) {
    root.innerHTML = `<div class="container"><div class="empty card"><h3>找不到这盘对局</h3><p><a class="btn primary" href="#/">返回对局列表</a></p></div></div>`;
    return () => {};
  }

  // 解析 PGN 拿到基础局面（即使引擎还在分析也能看棋盘）
  const baseChess = new Chess();
  baseChess.loadPgn(game.pgn);
  const baseHist = baseChess.history({ verbose: true });
  const baseFens = [baseHist[0]?.before || new Chess().fen(), ...baseHist.map((m) => m.after)];

  if (!S.analyses[game.id]?.done && !isQueued(game.id)) {
    enqueue(game);
  }

  let cur = initPly != null ? Math.max(0, Math.min(baseFens.length - 1, initPly)) : 0;
  let orientation = game.userColor || 'w';
  let tab = 'move'; // 'move' | 'summary'
  let preview = null; // { kind: 'best'|'reply', baseFen, sans, fens, moves, idx }
  let aiAbort = null;
  let aiRequest = 0;
  let aiRollback = null;
  let streaming = { explain: null, summary: false, chat: false };

  function beginAI() {
    aiAbort?.abort();
    aiRollback?.();
    aiRollback = null;
    aiAbort = new AbortController();
    aiRequest++;
    streaming = { explain: null, summary: false, chat: false };
    return { signal: aiAbort.signal, request: aiRequest };
  }

  const getAnalysis = () => S.analyses[game.id] || Q.partial[game.id] || null;

  function buildPreview(kind, baseFen, sans, idx) {
    const ch = new Chess(baseFen);
    const fens = [baseFen];
    const moves = [];
    for (const s of sans) {
      try {
        const mv = ch.move(s);
        moves.push(mv);
        fens.push(ch.fen());
      } catch {
        break;
      }
    }
    if (!moves.length) return null;
    return { kind, baseFen, sans: moves.map((m) => m.san), fens, moves, idx: Math.min(idx, moves.length - 1) };
  }

  function setPly(next, autoAi = false) {
    preview = null;
    cur = Math.max(0, Math.min(baseFens.length - 1, next));
    renderAll();
    if (autoAi) maybeAutoExplain();
  }

  function maybeAutoExplain() {
    const cfg = settings.get();
    const an = S.analyses[game.id];
    if (!cfg.autoExplain || !cfg.apiKey || !an?.done || cur === 0) return;
    const mi = cur - 1;
    const m = an.moves[mi];
    if (!m || an.explanations?.[mi] || streaming.explain === mi) return;
    if ((m.cls === 'blunder' || m.cls === 'mistake') && focusMoves(an, game.userColor).some((move) => move.i === mi)) {
      runExplain(mi);
    }
  }

  async function saveAnalysis(an) {
    if (!an?.done) return;
    S.analyses[game.id] = an;
    await db.put('analyses', an);
  }

  async function runExplain(mi, force = false) {
    const an = S.analyses[game.id];
    if (!an?.done) return toast('请等待引擎分析完成');
    const cfg = settings.get();
    if (!cfg.apiKey) {
      toast('请先在「设置」中填入 DeepSeek API Key');
      return;
    }
    if (!force && an.explanations?.[mi]) return;
    const { signal, request } = beginAI();
    streaming.explain = mi;
    an.explanations = an.explanations || {};
    const previous = an.explanations[mi] || '';
    an.explanations[mi] = '';
    aiRollback = () => {
      if (previous) an.explanations[mi] = previous;
      else delete an.explanations[mi];
    };
    renderCoachPanel();
    try {
      const full = await streamChat({
        apiKey: cfg.apiKey,
        model: cfg.model,
        messages: explainMessages(game, an, mi),
        signal,
        onToken: (_, txt) => {
          if (request !== aiRequest) return;
          an.explanations[mi] = txt;
          const box = $('#aiExplainBody', root);
          if (box && cur - 1 === mi) box.innerHTML = md(txt) + '<span class="cursor"></span>';
        },
      });
      if (request === aiRequest) {
        an.explanations[mi] = full;
        aiRollback = null;
        await saveAnalysis(an);
      }
    } catch (e) {
      if (request === aiRequest) {
        aiRollback?.();
        aiRollback = null;
        if (e.name !== 'AbortError') toast(e.message || 'AI 讲解失败', 4500);
      }
    } finally {
      if (request === aiRequest) {
        streaming.explain = null;
        renderCoachPanel();
      }
    }
  }

  async function runSummary(force = false) {
    const an = S.analyses[game.id];
    if (!an?.done) return toast('请等待引擎分析完成');
    const cfg = settings.get();
    if (!cfg.apiKey) return toast('请先在「设置」中填入 DeepSeek API Key');
    if (!force && an.summary) return;
    const { signal, request } = beginAI();
    streaming.summary = true;
    const previous = an.summary || '';
    an.summary = '';
    aiRollback = () => { an.summary = previous; };
    renderCoachPanel();
    try {
      const full = await streamChat({
        apiKey: cfg.apiKey,
        model: cfg.model,
        messages: summaryMessages(game, an),
        signal,
        onToken: (_, txt) => {
          if (request !== aiRequest) return;
          an.summary = txt;
          const box = $('#aiSummaryBody', root);
          if (box && tab === 'summary') box.innerHTML = md(txt) + '<span class="cursor"></span>';
        },
      });
      if (request === aiRequest) {
        an.summary = full;
        aiRollback = null;
        await saveAnalysis(an);
      }
    } catch (e) {
      if (request === aiRequest) {
        aiRollback?.();
        aiRollback = null;
        if (e.name !== 'AbortError') toast(e.message || '生成总结失败', 4500);
      }
    } finally {
      if (request === aiRequest) {
        streaming.summary = false;
        renderCoachPanel();
      }
    }
  }

  async function runChat(mi, question) {
    const an = S.analyses[game.id];
    if (!an?.done) return toast('请等待引擎分析完成');
    const cfg = settings.get();
    if (!cfg.apiKey) return toast('请先在「设置」中填入 DeepSeek API Key');
    const q = question.trim();
    if (!q) return;
    const { signal, request } = beginAI();
    an.chats = an.chats || {};
    an.chats[mi] = an.chats[mi] || [];
    const history = [...an.chats[mi]];
    an.chats[mi].push({ role: 'user', content: q });
    an.chats[mi].push({ role: 'assistant', content: '' });
    const ansIdx = an.chats[mi].length - 1;
    aiRollback = () => { an.chats[mi].splice(ansIdx - 1, 2); };
    streaming.chat = true;
    renderCoachPanel();
    try {
      const full = await streamChat({
        apiKey: cfg.apiKey,
        model: cfg.model,
        messages: chatMessages(game, an, mi, history, q),
        signal,
        onToken: (_, txt) => {
          if (request !== aiRequest) return;
          an.chats[mi][ansIdx].content = txt;
          const el = $('#chatStream', root);
          if (el) {
            el.innerHTML = md(txt) + '<span class="cursor"></span>';
            const list = $('#chatList', root);
            if (list) list.scrollTop = list.scrollHeight;
          }
        },
      });
      if (request === aiRequest) {
        an.chats[mi][ansIdx].content = full;
        aiRollback = null;
        await saveAnalysis(an);
      }
    } catch (e) {
      if (request === aiRequest) {
        aiRollback?.();
        aiRollback = null;
        if (e.name !== 'AbortError') toast(e.message || '追问失败', 4500);
      }
    } finally {
      if (request === aiRequest) {
        streaming.chat = false;
        renderCoachPanel();
      }
    }
  }

  // 骨架布局（只建一次，局部刷新避免闪烁）
  root.innerHTML = `
    <div class="review-shell">
      <div class="rv-topbar">
        <a class="back-link" href="#/">← 返回对局</a>
        <div class="rv-title">
          <strong>${esc(game.white)} vs ${esc(game.black)}</strong>
          <span class="rv-sub">${TC_NAME[game.timeClass] || ''}${game.opening ? ' · ' + esc(game.opening) : ''} · ${fmtDate(game.date)}</span>
        </div>
        <div id="rvProg" class="rv-prog"></div>
      </div>

      <div class="rv-grid">
        <!-- 左：棋盘区 -->
        <section class="rv-board-col">
          <div id="topPlayer" class="player-bar"></div>
          <div class="board-stage">
            <div class="eval-bar" id="evalBar" title="引擎评估（白方胜率）">
              <div class="eval-fill" id="evalFill" style="height:50%"></div>
              <span class="eval-txt top" id="evalTxtTop"></span>
              <span class="eval-txt bot" id="evalTxtBot">0.0</span>
            </div>
            <div class="board-wrap">
              <div id="board" class="board"></div>
              <div id="previewBar" class="preview-bar hidden"></div>
            </div>
          </div>
          <div id="botPlayer" class="player-bar"></div>
          <div class="ctrl-bar">
            <button class="ctrl-btn" id="btnFirst" title="第一步 (↑)">⏮</button>
            <button class="ctrl-btn" id="btnPrev" title="上一步 (←)">◀</button>
            <button class="ctrl-btn" id="btnNext" title="下一步 (→)">▶</button>
            <button class="ctrl-btn" id="btnLast" title="最后一步 (↓)">⏭</button>
            <span class="ctrl-sep"></span>
            <button class="ctrl-btn" id="btnFlip" title="翻转棋盘 (F)">⇅ 翻转</button>
            <button class="ctrl-btn accent" id="btnNextErr" title="跳到下一个关键错误 (N)">⚡ 下一个错误</button>
          </div>
        </section>

        <!-- 中：曲线 + 走法表 -->
        <section class="rv-mid-col card">
          <div class="mid-head">
            <span class="mid-label">胜率走势</span>
            <div id="critPills" class="crit-pills"></div>
          </div>
          <div id="graphBox" class="graph-box"></div>
          <div id="accStrip" class="acc-strip"></div>
          <div class="moves-scroll" id="movesList"></div>
        </section>

        <!-- 右：AI 教练面板 -->
        <section class="rv-coach-col card">
          <div class="coach-tabs">
            <button class="ctab active" data-ctab="move">单步精讲</button>
            <button class="ctab" data-ctab="summary">整盘总结</button>
          </div>
          <div id="coachBody" class="coach-body"></div>
        </section>
      </div>
    </div>
  `;

  function renderBoardAndEval() {
    const an = getAnalysis();
    let fen = baseFens[cur];
    let last = cur > 0 ? { from: baseHist[cur - 1].from, to: baseHist[cur - 1].to } : null;
    let badge = null;
    let arrows = [];

    if (preview) {
      fen = preview.fens[preview.idx + 1];
      const pm = preview.moves[preview.idx];
      last = pm ? { from: pm.from, to: pm.to } : null;
      if (pm) arrows.push({ from: pm.from, to: pm.to, color: '#4da3ff', opacity: 0.78 });
    } else if (an && cur > 0 && an.moves[cur - 1]) {
      const m = an.moves[cur - 1];
      const info = CLS[m.cls];
      if (['book', 'brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(m.cls)) {
        badge = { square: m.to, icon: info.icon, color: info.color, title: `${info.label}（胜率 -${m.loss}%）` };
      }
      if (m.bestUci && (m.cls === 'inaccuracy' || m.cls === 'mistake' || m.cls === 'blunder')) {
        arrows.push({ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), color: '#7bc043', opacity: 0.88 });
      }
    }

    renderBoard($('#board', root), {
      fen,
      orientation,
      last,
      badge,
      arrows,
      check: checkSquare(fen),
    });

    // 预览变化提示条
    const pb = $('#previewBar', root);
    if (preview) {
      pb.classList.remove('hidden');
      pb.innerHTML = `
        <span>演示${preview.kind === 'best' ? '推荐变化' : '对方应对'} (${preview.idx + 1}/${preview.moves.length})：<b>${esc(preview.sans[preview.idx])}</b></span>
        <div class="pb-acts">
          <button class="btn subtle xs" id="pvPrev" ${preview.idx === 0 ? 'disabled' : ''}>◀</button>
          <button class="btn subtle xs" id="pvNext" ${preview.idx >= preview.moves.length - 1 ? 'disabled' : ''}>▶</button>
          <button class="btn primary xs" id="pvExit">返回实战</button>
        </div>
      `;
      $('#pvPrev', pb)?.addEventListener('click', () => {
        if (preview.idx > 0) {
          preview.idx--;
          renderBoardAndEval();
          renderCoachPanel();
        }
      });
      $('#pvNext', pb)?.addEventListener('click', () => {
        if (preview.idx < preview.moves.length - 1) {
          preview.idx++;
          renderBoardAndEval();
          renderCoachPanel();
        }
      });
      $('#pvExit', pb)?.addEventListener('click', () => {
        preview = null;
        renderBoardAndEval();
        renderCoachPanel();
      });
    } else {
      pb.classList.add('hidden');
    }

    // 胜率条
    const pos = an?.positions?.[cur];
    const wp = pos ? Math.max(4, Math.min(96, winPct(pos.cp))) : 50;
    const fill = $('#evalFill', root);
    const whiteAtBottom = orientation === 'w';
    fill.style.height = (whiteAtBottom ? wp : 100 - wp) + '%';
    fill.classList.toggle('flipped', !whiteAtBottom);
    const txt = evalLabel(pos);
    const whiteAdv = !pos || pos.cp >= 0;
    $('#evalTxtTop', root).textContent = (whiteAdv && !whiteAtBottom) || (!whiteAdv && whiteAtBottom) ? txt : '';
    $('#evalTxtBot', root).textContent = (whiteAdv && whiteAtBottom) || (!whiteAdv && !whiteAtBottom) ? txt : '';

    // 上下棋手条
    const pBar = (color) => {
      const name = color === 'w' ? game.white : game.black;
      const elo = color === 'w' ? game.whiteElo : game.blackElo;
      const acc = an?.done ? an.acc?.[color] : null;
      const isMe = game.userColor === color;
      return `
        <div class="pb-left">
          <span class="sq-dot ${color} lg"></span>
          <span class="pb-name">${esc(name)}${isMe ? ' <em class="me-tag">你</em>' : ''}</span>
          ${elo ? `<span class="pb-elo">${elo}</span>` : ''}
        </div>
        ${acc != null ? `<span class="pb-acc">准确率 <b>${acc}%</b></span>` : ''}
      `;
    };
    const topColor = orientation === 'w' ? 'b' : 'w';
    $('#topPlayer', root).innerHTML = pBar(topColor);
    $('#botPlayer', root).innerHTML = pBar(orientation);
  }

  function renderProgress() {
    const el = $('#rvProg', root);
    const an = S.analyses[game.id];
    const err = Q.error[game.id];
    if (an?.done) {
      el.innerHTML = `<span class="done-chip">✓ Stockfish 深度 ${an.depth} 分析完成</span>`;
    } else if (Q.running?.id === game.id && Q.prog) {
      const pct = Math.round((Q.prog.n / Math.max(1, Q.prog.t)) * 100);
      el.innerHTML = `<div class="rv-pbar"><span>引擎分析中 ${Q.prog.n}/${Q.prog.t} (${pct}%)</span><div class="prog-bar"><span style="width:${pct}%"></span></div></div>`;
    } else if (isQueued(game.id)) {
      el.innerHTML = `<span class="badge-wait">排队等待引擎分析…</span>`;
    } else if (err) {
      el.innerHTML = `<span class="badge-err">${esc(err)}</span> <button class="btn subtle xs" id="retryBtn">重试</button>`;
      $('#retryBtn', el)?.addEventListener('click', () => enqueue(game));
    } else {
      el.innerHTML = `<button class="btn primary xs" id="startAnBtn">开始引擎分析</button>`;
      $('#startAnBtn', el)?.addEventListener('click', () => enqueue(game));
    }
  }

  function renderMidPanel() {
    const an = getAnalysis();
    const wins = baseFens.map((_, i) => (an?.positions?.[i] ? winPct(an.positions[i].cp) : null));
    evalGraph($('#graphBox', root), {
      wins,
      total: baseFens.length,
      moves: an?.moves || [],
      cur,
      onSelect: (ply) => setPly(ply, false),
    });

    // 关键错误快捷跳转
    const crits = an ? focusMoves(an, game.userColor, 4) : [];
    $('#critPills', root).innerHTML = crits.length
      ? crits
          .map(
            (m) =>
              `<button class="cpill ${cur === m.ply ? 'active' : ''}" data-ply="${m.ply}" style="--c:${CLS[m.cls].color}">${m.moveNo}${m.color === 'w' ? '.' : '…'}${esc(m.san)} <b>${CLS[m.cls].icon}</b></button>`
          )
          .join('')
      : an?.done
      ? `<span class="muted xs">暂无重点步</span>`
      : '';
    $$('.cpill', root).forEach((b) => b.addEventListener('click', () => setPly(+b.dataset.ply, true)));

    // 准确率简要条
    const accEl = $('#accStrip', root);
    if (an?.done) {
      const cw = countsOf(an.moves, 'w');
      const cb = countsOf(an.moves, 'b');
      accEl.innerHTML = `
        <div class="acc-mini">
          <span><i class="sq-dot w"></i><b>${an.acc.w}%</b></span>
          <span class="c-bl">${cw.blunder}??</span>
          <span class="c-mi">${cw.mistake}?</span>
          <span class="c-in">${cw.inaccuracy}?!</span>
        </div>
        <div class="acc-mini">
          <span><i class="sq-dot b"></i><b>${an.acc.b}%</b></span>
          <span class="c-bl">${cb.blunder}??</span>
          <span class="c-mi">${cb.mistake}?</span>
          <span class="c-in">${cb.inaccuracy}?!</span>
        </div>
      `;
    } else {
      accEl.innerHTML = `<span class="muted xs">正在逐着计算胜率与分级…</span>`;
    }

    // 走法表（两列：回合号 | 白 | 黑）
    let rows = '';
    for (let i = 0; i < baseHist.length; i += 2) {
      const num = i / 2 + 1;
      const cell = (idx) => {
        if (idx >= baseHist.length) return '<span class="mv-cell empty"></span>';
        const ply = idx + 1;
        const m = an?.moves?.[idx];
        const info = m ? CLS[m.cls] : null;
        const badge = info && ['book', 'brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(m.cls) ? `<i class="mv-ic" style="color:${info.color}">${info.icon}</i>` : '';
        return `<button class="mv-cell ${cur === ply ? 'active' : ''} ${m ? 'cls-' + m.cls : ''}" data-ply="${ply}">${esc(baseHist[idx].san)}${badge}</button>`;
      };
      rows += `<div class="mv-row"><span class="mv-no">${num}.</span>${cell(i)}${cell(i + 1)}</div>`;
    }
    const listEl = $('#movesList', root);
    listEl.innerHTML = rows;
    $$('.mv-cell[data-ply]', listEl).forEach((b) =>
      b.addEventListener('click', () => setPly(+b.dataset.ply, false))
    );
    const activeEl = $('.mv-cell.active', listEl);
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  }

  function renderCoachPanel() {
    $$('.ctab', root).forEach((b) => b.classList.toggle('active', b.dataset.ctab === tab));
    const body = $('#coachBody', root);
    const an = getAnalysis();
    const cfg = settings.get();

    if (tab === 'summary') {
      if (!an?.done) {
        body.innerHTML = `<div class="coach-empty"><p>引擎分析完成后，可查看整盘统计与 AI 教练总结。</p></div>`;
        return;
      }
      const cw = countsOf(an.moves, 'w');
      const cb = countsOf(an.moves, 'b');
      const crits = focusMoves(an, game.userColor, 4);
      body.innerHTML = `
        <div class="sum-wrap">
          <div class="sum-acc-grid">
            <div class="sum-acc-card">
              <div class="sa-top"><i class="sq-dot w"></i> ${esc(game.white)}</div>
              <div class="sa-val">${an.acc.w}<span>%</span></div>
              <div class="sa-counts">
                <span style="color:#7db9e8">book ${cw.book}</span>
                <span style="color:#69d5d0">!! ${cw.brilliant}</span>
                <span style="color:#75c6a0">! ${cw.great}</span>
                <span style="color:#e8c547">?! ${cw.inaccuracy}</span>
                <span style="color:#f08a3c">? ${cw.mistake}</span>
                <span style="color:#e5484d">?? ${cw.blunder}</span>
              </div>
            </div>
            <div class="sum-acc-card">
              <div class="sa-top"><i class="sq-dot b"></i> ${esc(game.black)}</div>
              <div class="sa-val">${an.acc.b}<span>%</span></div>
              <div class="sa-counts">
                <span style="color:#7db9e8">book ${cb.book}</span>
                <span style="color:#69d5d0">!! ${cb.brilliant}</span>
                <span style="color:#75c6a0">! ${cb.great}</span>
                <span style="color:#e8c547">?! ${cb.inaccuracy}</span>
                <span style="color:#f08a3c">? ${cb.mistake}</span>
                <span style="color:#e5484d">?? ${cb.blunder}</span>
              </div>
            </div>
          </div>

          <div class="sum-block">
            <div class="sb-head">
              <h4>本局重点步（点击跳转棋盘）</h4>
            </div>
            ${
              crits.length
                ? `<div class="crit-list">${crits
                    .map(
                      (m) => `
                  <button class="crit-item" data-jump="${m.ply}">
                    <span class="ci-badge" style="background:${CLS[m.cls].color}">${CLS[m.cls].icon}</span>
                    <div class="ci-main">
                      <div><b>第 ${m.moveNo} 回合 · ${SIDE[m.color]} ${esc(m.san)}</b> <small>胜率 ${m.win0}% → ${m.win1}%</small></div>
                      <div class="ci-sub">${m.uci === m.bestUci ? '引擎首选' : `推荐 <code>${esc(m.bestSan || '-')}</code>`}${m.tag ? ' · ' + TAGS[m.tag] : ''}</div>
                    </div>
                  </button>`
                    )
                    .join('')}</div>`
                : `<p class="muted">本局没有明显需要单独讲解的重点步。</p>`
            }
          </div>

          <div class="sum-block">
            <div class="sb-head">
              <h4>AI 教练整盘总结</h4>
              <button class="btn subtle xs" id="genSumBtn" ${streaming.summary ? 'disabled' : ''}>
                ${streaming.summary ? '生成中…' : an.summary ? '重新生成' : '✨ 生成整盘总结'}
              </button>
            </div>
            <div id="aiSummaryBody" class="ai-md">
              ${
                an.summary
                  ? md(an.summary) + (streaming.summary ? '<span class="cursor"></span>' : '')
                  : !cfg.apiKey
                  ? `<p class="muted">在 <a href="#/settings">设置</a> 中填入 DeepSeek API Key，即可生成整盘总结（这盘棋的走势、最大的 3 个问题、最该练的一件事）。</p>`
                  : `<p class="muted">点击右上角按钮，让 AI 教练基于引擎数据总结这盘棋最大的 3 个问题。</p>`
              }
            </div>
          </div>
        </div>
      `;
      $$('[data-jump]', body).forEach((b) =>
        b.addEventListener('click', () => {
          tab = 'move';
          setPly(+b.dataset.jump, true);
        })
      );
      $('#genSumBtn', body)?.addEventListener('click', () => runSummary(true));
      return;
    }

    // 单步精讲
    if (cur === 0) {
      const crits = an ? focusMoves(an, game.userColor, 4) : [];
      body.innerHTML = `
        <div class="coach-empty">
          <img src="assets/pieces/wN.svg" alt="" class="ce-ic">
          <h3>开局初始局面</h3>
          <p>使用键盘 <b>← / →</b> 逐步复盘，或点击下方关键错误直接定位。</p>
          ${
            crits.length
              ? `<div class="ce-btns">${crits
                  .map(
                    (m) =>
                      `<button class="btn subtle sm" data-jump="${m.ply}">第 ${m.moveNo} 回合 ${esc(m.san)} (${CLS[m.cls].label})</button>`
                  )
                  .join('')}</div>`
              : ''
          }
          ${an?.done ? `<button class="btn primary sm" id="goSumBtn" style="margin-top:10px">查看整盘总结</button>` : ''}
        </div>
      `;
      $$('[data-jump]', body).forEach((b) => b.addEventListener('click', () => setPly(+b.dataset.jump, true)));
      $('#goSumBtn', body)?.addEventListener('click', () => {
        tab = 'summary';
        renderCoachPanel();
      });
      return;
    }

    const mi = cur - 1;
    const m = an?.moves?.[mi];
    if (!m) {
      body.innerHTML = `<div class="coach-empty"><p>第 ${Math.floor(mi / 2) + 1} 回合 <b>${esc(baseHist[mi].san)}</b> — 引擎正在分析这一步…</p></div>`;
      return;
    }

    const info = CLS[m.cls];
    const fenBefore = baseFens[mi];
    const fenAfter = baseFens[mi + 1];
    const bestLabels = m.bestLine?.length ? numbered(fenBefore, m.bestLine.slice(0, 6)) : [];
    const replyLabels = m.replyLine?.length ? numbered(fenAfter, m.replyLine.slice(0, 6)) : [];
    const expText = an.explanations?.[mi];
    const isExpLoading = streaming.explain === mi;
    const chats = an.chats?.[mi] || [];

    body.innerHTML = `
      <div class="move-coach">
        <div class="mc-header">
          <div class="mc-badge" style="background:${info.color}">${info.icon}</div>
          <div class="mc-title">
            <div class="mc-row1">
              <strong>第 ${m.moveNo} 回合 · ${SIDE[m.color]} ${esc(m.san)}</strong>
              <span class="mc-cls" style="color:${info.color}">${info.label}</span>
            </div>
            <div class="mc-row2">
              <span>${PHASE_NAME[m.phase]}</span>
              <span>胜率 ${m.win0}% → ${m.win1}%${m.loss >= 1 ? `（-${m.loss}%）` : ''}</span>
              <span>评分 ${m.evalBefore} → ${m.evalAfter}</span>
            </div>
          </div>
        </div>

        ${
          m.tags?.length
            ? `<div class="mc-tags">${m.tags.map((t) => `<span class="mtag">${TAGS[t] || t}</span>`).join('')}</div>`
            : ''
        }

        <div class="pv-box">
          ${
            m.uci !== m.bestUci && bestLabels.length
              ? `<div class="pv-line">
                  <span class="pv-lbl best">推荐变化</span>
                  <div class="pv-chips">${bestLabels
                    .map(
                      (lab, idx) =>
                        `<button class="pv-chip ${preview?.kind === 'best' && preview.idx === idx ? 'active' : ''}" data-pv="best" data-idx="${idx}">${esc(lab)}</button>`
                    )
                    .join('')}</div>
                </div>`
              : ''
          }
          ${
            replyLabels.length
              ? `<div class="pv-line">
                  <span class="pv-lbl reply">${m.uci === m.bestUci ? '后续主变' : '对方应对'}</span>
                  <div class="pv-chips">${replyLabels
                    .map(
                      (lab, idx) =>
                        `<button class="pv-chip ${preview?.kind === 'reply' && preview.idx === idx ? 'active' : ''}" data-pv="reply" data-idx="${idx}">${esc(lab)}</button>`
                    )
                    .join('')}</div>
                </div>`
              : ''
          }
          <div class="pv-hint">点击上方任意着法，可在左侧棋盘逐步演示</div>
        </div>

        <div class="ai-card">
          <div class="ai-card-head">
            <span>✨ AI 教练讲解</span>
            ${
              an.done
                ? `<button class="btn subtle xs" id="explainBtn" ${isExpLoading ? 'disabled' : ''}>
                    ${isExpLoading ? '讲解中…' : expText ? '重新讲解' : '解读这一步'}
                  </button>`
                : `<span class="muted xs">等待引擎完成…</span>`
            }
          </div>
          <div id="aiExplainBody" class="ai-md">
            ${
              expText
                ? md(expText) + (isExpLoading ? '<span class="cursor"></span>' : '')
                : isExpLoading
                ? `<span class="muted">AI 教练正在结合引擎事实分析局面…</span><span class="cursor"></span>`
                : !cfg.apiKey
                ? `<p class="muted">配置 DeepSeek API Key 后，即可基于上方引擎事实用中文精准讲解这一步。<a href="#/settings">去设置 →</a></p>`
                : `<p class="muted">${focusMoves(an, game.userColor).some((move) => move.i === mi) ? '这是本局重点步。' : '这步未入选本局重点讲解；如有疑问仍可手动解读。'}点击「解读这一步」，AI 会依据引擎主变与局面事实作答。</p>`
            }
          </div>
        </div>

        <div class="chat-card">
          <div class="chat-head">💬 就这一步继续追问</div>
          <div id="chatList" class="chat-list">
            ${
              chats.length
                ? chats
                    .map((c, idx) => {
                      const isLastStream = streaming.chat && idx === chats.length - 1 && c.role === 'assistant';
                      return `<div class="chat-msg ${c.role}"><div class="cm-bubble" ${isLastStream ? 'id="chatStream"' : ''}>${
                        c.role === 'assistant' ? md(c.content) + (isLastStream ? '<span class="cursor"></span>' : '') : esc(c.content)
                      }</div></div>`;
                    })
                    .join('')
                : `<div class="quick-qs">
                    <button class="qq" data-q="${m.uci === m.bestUci ? '这步具体好在哪里？' : `为什么推荐 ${esc(m.bestSan || '这步')} 而不是我走的 ${esc(m.san)}？`}">${m.uci === m.bestUci ? '这步好在哪里？' : `为什么推荐 ${esc(m.bestSan || '这步')}？`}</button>
                    <button class="qq" data-q="实战中我应该怎么提前发现这个战术或威胁？">怎么提前发现？</button>
                    <button class="qq" data-q="能用更通俗的话再讲一遍吗？">更通俗讲一遍</button>
                  </div>`
            }
          </div>
          <form id="chatForm" class="chat-form">
            <input id="chatInput" type="text" placeholder="针对这一步提问（例如：如果我不吃那个兵会怎样？）" ${!an.done || streaming.chat ? 'disabled' : ''}>
            <button class="btn primary sm" type="submit" ${!an.done || streaming.chat ? 'disabled' : ''}>发送</button>
          </form>
        </div>
      </div>
    `;

    $$('.pv-chip', body).forEach((b) =>
      b.addEventListener('click', () => {
        const kind = b.dataset.pv;
        const idx = +b.dataset.idx;
        preview = buildPreview(kind, kind === 'best' ? fenBefore : fenAfter, kind === 'best' ? m.bestLine : m.replyLine, idx);
        renderBoardAndEval();
        renderCoachPanel();
      })
    );
    $('#explainBtn', body)?.addEventListener('click', () => runExplain(mi, true));
    $$('.qq', body).forEach((b) => b.addEventListener('click', () => runChat(mi, b.dataset.q)));
    $('#chatForm', body)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('#chatInput', body);
      const q = inp.value.trim();
      if (!q) return;
      inp.value = '';
      runChat(mi, q);
    });
  }

  function renderAll() {
    renderProgress();
    renderBoardAndEval();
    renderMidPanel();
    renderCoachPanel();
  }

  // 控制按钮事件
  $('#btnFirst', root).addEventListener('click', () => setPly(0));
  $('#btnPrev', root).addEventListener('click', () => setPly(cur - 1));
  $('#btnNext', root).addEventListener('click', () => setPly(cur + 1));
  $('#btnLast', root).addEventListener('click', () => setPly(baseFens.length - 1));
  $('#btnFlip', root).addEventListener('click', () => {
    orientation = orientation === 'w' ? 'b' : 'w';
    renderBoardAndEval();
  });
  $('#btnNextErr', root).addEventListener('click', () => {
    const an = getAnalysis();
    if (!an?.moves?.length) return toast('等待引擎分析…');
    const errs = an.moves.filter((m) => (!game.userColor || m.color === game.userColor) && (m.cls === 'mistake' || m.cls === 'blunder'));
    if (!errs.length) return toast('本局没有找到严重失误');
    const next = errs.find((m) => m.ply > cur) || errs[0];
    tab = 'move';
    setPly(next.ply, true);
  });
  $$('.ctab', root).forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.ctab;
      renderCoachPanel();
    })
  );

  // 键盘快捷键
  const onKey = (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (preview && preview.idx > 0) {
        preview.idx--;
        renderBoardAndEval();
        renderCoachPanel();
      } else setPly(cur - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (preview && preview.idx < preview.moves.length - 1) {
        preview.idx++;
        renderBoardAndEval();
        renderCoachPanel();
      } else setPly(cur + 1);
    } else if (e.key === 'ArrowUp' || e.key === 'Home') {
      e.preventDefault();
      setPly(0);
    } else if (e.key === 'ArrowDown' || e.key === 'End') {
      e.preventDefault();
      setPly(baseFens.length - 1);
    } else if (e.key === 'f' || e.key === 'F') {
      orientation = orientation === 'w' ? 'b' : 'w';
      renderBoardAndEval();
    } else if (e.key === 'n' || e.key === 'N') {
      $('#btnNextErr', root).click();
    } else if (e.key === 'Escape' && preview) {
      preview = null;
      renderBoardAndEval();
      renderCoachPanel();
    }
  };
  window.addEventListener('keydown', onKey);

  // 监听引擎进度刷新
  const onQ = () => {
    renderProgress();
    renderBoardAndEval();
    renderMidPanel();
    if (!streaming.explain && !streaming.summary && !streaming.chat) renderCoachPanel();
  };
  Q.listeners.add(onQ);

  renderAll();
  if (initPly != null) maybeAutoExplain();

  return () => {
    window.removeEventListener('keydown', onKey);
    Q.listeners.delete(onQ);
    aiRequest++;
    aiAbort?.abort();
    aiRollback?.();
  };
}
