// 多盘统计（我的弱点）：聚合已分析对局的错误类型、分阶段准确率、开局表现 + AI 训练诊断
import { TAGS, PHASE_NAME, CLS } from './analysis.js';
import { statsMessages, streamChat } from './ai.js';
import { db, settings } from './storage.js';
import { S, $, esc, md, toast, outcome } from './util.js';

function computeStats(games) {
  const analyzed = games.filter((g) => S.analyses[g.id]?.done);
  const tagCounts = {};
  const tagExamples = {};
  const phase = {
    opening: { moves: 0, loss: 0, errs: 0 },
    middlegame: { moves: 0, loss: 0, errs: 0 },
    endgame: { moves: 0, loss: 0, errs: 0 },
  };
  const openings = {};
  let totalMoves = 0;
  let totalBlunders = 0;
  let totalMistakes = 0;
  let totalInacc = 0;
  let accSum = 0;
  let accCnt = 0;
  let wdl = { win: 0, draw: 0, loss: 0 };

  for (const g of analyzed) {
    const an = S.analyses[g.id];
    const color = g.userColor; // null 表示未指定身份，统计双方
    const o = color ? outcome(g) : null;
    if (o) wdl[o]++;

    if (color) {
      if (an.acc[color] != null) {
        accSum += an.acc[color];
        accCnt++;
      }
    } else if (an.acc.w != null && an.acc.b != null) {
      accSum += (an.acc.w + an.acc.b) / 2;
      accCnt++;
    }

    const opName = (g.opening || '未识别开局').split(':')[0].trim();
    if (!openings[opName]) openings[opName] = { name: opName, games: 0, win: 0, loss: 0, draw: 0, accSum: 0, accN: 0 };
    openings[opName].games++;
    if (o) openings[opName][o]++;
    const gAcc = color ? an.acc[color] : (an.acc.w + an.acc.b) / 2;
    if (gAcc != null) {
      openings[opName].accSum += gAcc;
      openings[opName].accN++;
    }

    for (const m of an.moves) {
      if (color && m.color !== color) continue;
      totalMoves++;
      if (m.cls === 'blunder') totalBlunders++;
      else if (m.cls === 'mistake') totalMistakes++;
      else if (m.cls === 'inaccuracy') totalInacc++;

      const ph = phase[m.phase];
      if (ph) {
        ph.moves++;
        ph.loss += m.loss;
        if (m.cls === 'mistake' || m.cls === 'blunder') ph.errs++;
      }

      if (m.tag) {
        tagCounts[m.tag] = (tagCounts[m.tag] || 0) + 1;
        tagExamples[m.tag] = tagExamples[m.tag] || [];
        if (tagExamples[m.tag].length < 4) {
          tagExamples[m.tag].push({
            gameId: g.id,
            opp: color === 'w' ? g.black : color === 'b' ? g.white : `${g.white} vs ${g.black}`,
            ply: m.ply,
            moveNo: m.moveNo,
            san: m.san,
            bestSan: m.bestSan,
            loss: m.loss,
            cls: m.cls,
          });
        }
      }
    }
  }

  const tagList = Object.entries(tagCounts)
    .map(([k, count]) => ({ key: k, label: TAGS[k] || k, count, examples: tagExamples[k] || [] }))
    .sort((a, b) => b.count - a.count);

  const opList = Object.values(openings)
    .map((x) => ({ ...x, avgAcc: x.accN ? +(x.accSum / x.accN).toFixed(1) : null }))
    .sort((a, b) => b.games - a.games)
    .slice(0, 8);

  return {
    count: analyzed.length,
    avgAcc: accCnt ? +(accSum / accCnt).toFixed(1) : null,
    totalMoves,
    totalBlunders,
    totalMistakes,
    totalInacc,
    wdl,
    tagList,
    phase,
    opList,
  };
}

function statsTextForAI(st) {
  const lines = [];
  lines.push(`已分析对局数：${st.count} 盘（总步数 ${st.totalMoves} 步）`);
  if (st.count < 3) lines.push('样本不足 3 盘，以下错误类型只是线索，不能断定是反复出现的弱点。');
  if (st.avgAcc != null) lines.push(`平均准确率：${st.avgAcc}%`);
  lines.push(`战绩：${st.wdl.win} 胜 ${st.wdl.draw} 和 ${st.wdl.loss} 负`);
  lines.push(`错误汇总：漏着(??) ${st.totalBlunders} 次，失误(?) ${st.totalMistakes} 次，不准确(?!) ${st.totalInacc} 次`);
  lines.push('高频错误类型（按次数排序）：');
  if (st.tagList.length) {
    st.tagList.forEach((t) => lines.push(`- ${t.label}：${t.count} 次`));
  } else {
    lines.push('- 暂无严重失误记录');
  }
  lines.push('分阶段表现：');
  for (const [k, v] of Object.entries(st.phase)) {
    const avgLoss = v.moves ? (v.loss / v.moves).toFixed(1) : '0.0';
    lines.push(`- ${PHASE_NAME[k]}：${v.moves} 步，严重错误 ${v.errs} 次，平均每步胜率损失 ${avgLoss}%`);
  }
  if (st.opList.length) {
    lines.push('常见开局：');
    st.opList.slice(0, 5).forEach((o) => lines.push(`- ${o.name}：${o.games} 盘，平均准确率 ${o.avgAcc ?? '-'}%，${o.win}胜${o.draw}和${o.loss}负`));
  }
  return lines.join('\n');
}

export async function renderStats(root) {
  const games = await db.all('games');
  const st = computeStats(games);
  let diag = localStorage.getItem('qiwu.statsDiag') || '';
  let running = false;
  let abort = null;

  const paint = () => {
    const cfg = settings.get();
    if (!st.count) {
      root.innerHTML = `
        <div class="container">
          <div class="empty card">
            <img src="assets/pieces/wR.svg" alt="" class="empty-ic">
            <h3>还没有已分析的对局</h3>
            <p>先回到首页导入并分析至少 1 盘对局（建议 3–10 盘），这里会自动汇总你反复犯的错误类型。</p>
            <a class="btn primary" href="#/" style="margin-top:12px">前往导入对局</a>
          </div>
        </div>
      `;
      return;
    }

    const maxTag = st.tagList[0]?.count || 1;
    const totalWdl = st.wdl.win + st.wdl.draw + st.wdl.loss;
    const winRate = totalWdl ? Math.round((st.wdl.win / totalWdl) * 100) : null;

    root.innerHTML = `
      <div class="container stats-wrap">
        <div class="page-head">
          <div>
            <h1>我的弱点画像</h1>
            <p class="sub">基于已分析的 ${st.count} 盘对局记录错误趋势${st.count < 3 ? '；建议至少分析 3 盘后再判断反复出现的弱点' : ''}</p>
          </div>
          <button id="diagBtn" class="btn primary" ${running ? 'disabled' : ''}>
            ${running ? '<span class="spin"></span> AI 诊断中…' : diag ? '✨ 重新生成 AI 训练计划' : '✨ 生成 AI 教练诊断'}
          </button>
        </div>

        <section class="kpi-grid">
          <div class="kpi card">
            <span class="kpi-lbl">已分析对局</span>
            <strong class="kpi-val">${st.count}<small> 盘</small></strong>
            <span class="kpi-sub">${totalWdl ? `${st.wdl.win}胜 ${st.wdl.draw}和 ${st.wdl.loss}负（胜率 ${winRate}%）` : `${st.totalMoves} 步`}</span>
          </div>
          <div class="kpi card">
            <span class="kpi-lbl">平均准确率</span>
            <strong class="kpi-val accent">${st.avgAcc ?? '-'}<small>%</small></strong>
            <span class="kpi-sub">不同对局长度与引擎深度会影响数值</span>
          </div>
          <div class="kpi card">
            <span class="kpi-lbl">平均每盘漏着 (??)</span>
            <strong class="kpi-val danger">${(st.totalBlunders / st.count).toFixed(1)}</strong>
            <span class="kpi-sub">累计 ${st.totalBlunders} 次漏着 · ${st.totalMistakes} 次失误</span>
          </div>
          <div class="kpi card">
            <span class="kpi-lbl">最多错误类型</span>
            <strong class="kpi-val sm">${st.tagList[0] ? esc(st.tagList[0].label.split('（')[0]) : '暂无'}</strong>
            <span class="kpi-sub">${st.tagList[0] ? `出现 ${st.tagList[0].count} 次${st.count < 3 ? ' · 样本较少' : ''}` : '暂未记录严重失误'}</span>
          </div>
        </section>

        ${
          diag || running
            ? `<section class="card diag-card">
                <div class="card-head"><h3>✨ AI 教练诊断与一周训练计划</h3></div>
                <div id="diagBody" class="ai-md">${md(diag)}${running ? '<span class="cursor"></span>' : ''}</div>
              </section>`
            : !cfg.apiKey
            ? `<div class="hint-strip card">提示：在 <a href="#/settings">设置</a> 中填入 DeepSeek API Key，即可根据下方统计生成专属的一周训练计划。</div>`
            : ''
        }

        <div class="stats-2col">
          <section class="card">
            <div class="card-head">
              <h3>反复出现的错误类型</h3>
              <span class="muted xs">点击具体案例可直接回看那一手</span>
            </div>
            ${
              st.tagList.length
                ? `<div class="tag-bars">
                    ${st.tagList
                      .map(
                        (t) => `
                      <div class="tbar-item">
                        <div class="tbar-top">
                          <span class="tbar-name">${esc(t.label)}</span>
                          <span class="tbar-cnt">${t.count} 次</span>
                        </div>
                        <div class="tbar-track"><span style="width:${Math.max(6, (t.count / maxTag) * 100)}%"></span></div>
                        <div class="tbar-ex">
                          ${t.examples
                            .map(
                              (ex) =>
                                `<a class="ex-chip" href="#/review/${encodeURIComponent(ex.gameId)}?ply=${ex.ply}" title="对阵 ${esc(ex.opp)}，推荐 ${esc(ex.bestSan || '-')}">
                                  <i style="color:${CLS[ex.cls].color}">${CLS[ex.cls].icon}</i> 第${ex.moveNo}回合 ${esc(ex.san)} (-${ex.loss}%)
                                </a>`
                            )
                            .join('')}
                        </div>
                      </div>`
                      )
                      .join('')}
                  </div>`
                : `<p class="muted">目前没有明显的严重错误，继续保持！</p>`
            }
          </section>

          <div class="stats-right-col">
            <section class="card">
              <div class="card-head"><h3>分阶段失误分布</h3></div>
              <div class="phase-grid">
                ${['opening', 'middlegame', 'endgame']
                  .map((k) => {
                    const p = st.phase[k];
                    const avgLoss = p.moves ? (p.loss / p.moves).toFixed(1) : '0.0';
                    const errRate = p.moves ? ((p.errs / p.moves) * 100).toFixed(1) : '0.0';
                    return `
                      <div class="phase-card">
                        <div class="ph-title">${PHASE_NAME[k]}</div>
                        <div class="ph-num">${p.errs}<small> 次失误</small></div>
                        <div class="ph-sub">失误率 ${errRate}% · 均损 ${avgLoss}%</div>
                      </div>`;
                  })
                  .join('')}
              </div>
            </section>

            <section class="card">
              <div class="card-head"><h3>常见开局表现</h3></div>
              <div class="op-table">
                ${st.opList
                  .map(
                    (o) => `
                  <div class="op-row">
                    <span class="op-name" title="${esc(o.name)}">${esc(o.name)}</span>
                    <span class="op-g">${o.games} 盘</span>
                    <span class="op-acc">${o.avgAcc != null ? o.avgAcc + '%' : '-'}</span>
                    <span class="op-wdl"><b class="c-win">${o.win}</b>/<b class="c-draw">${o.draw}</b>/<b class="c-loss">${o.loss}</b></span>
                  </div>`
                  )
                  .join('')}
              </div>
            </section>
          </div>
        </div>
      </div>
    `;

    $('#diagBtn', root)?.addEventListener('click', async () => {
      const c = settings.get();
      if (!c.apiKey) return toast('请先在「设置」中填入 DeepSeek API Key');
      if (abort) abort.abort();
      abort = new AbortController();
      running = true;
      diag = '';
      paint();
      try {
        const full = await streamChat({
          apiKey: c.apiKey,
          model: c.model,
          messages: statsMessages(statsTextForAI(st)),
          signal: abort.signal,
          onToken: (_, txt) => {
            diag = txt;
            const box = $('#diagBody', root);
            if (box) box.innerHTML = md(txt) + '<span class="cursor"></span>';
          },
        });
        diag = full;
        localStorage.setItem('qiwu.statsDiag', full);
      } catch (e) {
        if (e.name !== 'AbortError') toast(e.message || '生成失败', 4500);
      } finally {
        running = false;
        paint();
      }
    });
  };

  paint();
  return () => {
    if (abort) abort.abort();
  };
}
