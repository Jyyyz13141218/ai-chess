// DeepSeek 调用 + 事实文本构造（AI 只负责解释，所有事实由程序/引擎给出）
import { PIECE_NAME, SIDE, CLS, TAGS, PHASE_NAME, pieceListText, pvText, criticalMoves, material } from './analysis.js';

export const SYSTEM_PROMPT = `你是一位耐心、严谨的国际象棋教练，学生水平约 800–1200 分（入门）。用中文回答。
铁律：
1. 你不能自己下棋或计算变化。所有走法、评估、子力数据都来自下面的【引擎事实】，只能引用其中出现过的走法（用标准代数记谱 SAN，如 Nf3、Bxf7+），绝不编造变化、不编造“威胁”。
2. 讲解必须针对这个具体局面：点名具体的棋子和格子（如“你的 c3 马”“f7 兵”），说明具体发生了什么（谁攻击了谁、谁没有保护、哪步将军/吃子）。禁止“要注意子力活跃”“要控制中心”这类放之四海皆准的空话，除非事实直接支持。
3. 如果事实不足以解释，直接说“引擎没有给出更多信息”，不要猜。
4. 像一位真人教练一样自然地说话，不要每次套同一组标题。语言通俗，少用术语；用到术语（如“牵制”“抽将”）时用括号简短解释一次。
5. 评分是引擎给出的；“胜率”是引擎评分换算出的获胜概率，用来说明局面好坏，不要再重新计算。开局谱招只表示数据库收录，不代表引擎首选。`;

const SAN_FIX = (s) => s;

function nm(t) {
  return PIECE_NAME[t] || t;
}

export function describeGameHeader(game) {
  const me = game.userColor ? `学生执${SIDE[game.userColor]}` : '学生身份未指定';
  const elo = (e) => (e ? `(${e})` : '');
  return `对局：白方 ${game.white}${elo(game.whiteElo)} vs 黑方 ${game.black}${elo(game.blackElo)}；${me}；结果 ${game.result}${game.termination ? '（' + game.termination + '）' : ''}；${game.timeControl || ''} ${game.opening ? '；开局：' + game.opening : ''}`;
}

export function moveFacts(game, analysis, mi) {
  const m = analysis.moves[mi];
  const fenBefore = analysis.fens[mi];
  const pl = pieceListText(fenBefore);
  const mat = material(fenBefore);
  const lines = [];
  lines.push('【引擎事实】');
  lines.push(describeGameHeader(game));
  lines.push(`当前讲解：第 ${m.moveNo} 回合，${SIDE[m.color]}走。阶段：${PHASE_NAME[m.phase]}。`);
  lines.push(`走棋前局面 FEN：${fenBefore}`);
  lines.push(`走棋前白方棋子：${pl.w}`);
  lines.push(`走棋前黑方棋子：${pl.b}`);
  lines.push(`走棋前子力（兵1马象3车5后9）：白 ${mat.w} / 黑 ${mat.b}`);
  lines.push(`实际走的棋：${m.san}${m.captured ? `（吃掉了对方的${nm(m.captured)}）` : ''}`);
  lines.push(`引擎评价：走前 ${SIDE[m.color]}胜率 ${m.win0}%（评分 ${m.evalBefore}）→ 走后 ${SIDE[m.color]}胜率 ${m.win1}%（评分 ${m.evalAfter}），胜率损失 ${m.loss}%，程序分级：${CLS[m.cls].label}`);
  if (m.isBook) lines.push('Lichess 开局库收录了这步作为谱招；谱招不一定是当前引擎首选。');
  if (m.uci !== m.bestUci && m.bestSan) {
    lines.push(`引擎推荐的最佳着：${m.bestSan}${m.bestCaptured ? `（吃${nm(m.bestCaptured)}）` : ''}`);
    lines.push(`推荐变化（引擎主变）：${pvText(fenBefore, m.bestLine)}`);
  } else if (m.uci === m.bestUci) {
    lines.push('这步就是引擎首选着法。');
    if (m.bestLine.length > 1) lines.push(`后续引擎主变：${pvText(fenBefore, m.bestLine)}`);
  }
  if (m.replyLine.length) {
    const fenAfter = analysis.fens[mi + 1];
    lines.push(`走完后对方的最佳应对（引擎主变）：${pvText(fenAfter, m.replyLine)}`);
  }
  const hs = (arr) => arr.map((h) => `${nm(h.piece)}(${h.square})被${h.attackers.map((a) => nm(a.split('@')[0]) + '(' + a.split('@')[1] + ')').join('、')}攻击，己方保护数 ${h.defenders}`).join('；');
  if (m.hangBefore.length) lines.push(`走之前，走棋方被攻击或可能被低价棋子交换的棋子（仅是候选风险，不代表必然丢子）：${hs(m.hangBefore)}`);
  if (m.hung.length) lines.push(`走之后，走棋方被攻击或可能被低价棋子交换的棋子（仅是候选风险，不代表必然丢子）：${hs(m.hung)}`);
  if (m.uci !== m.bestUci) {
    lines.push(`主变前几步子力差的最低变化（走棋方视角，启发式指标，并非已证明的最终得失）：实际走法 ${m.playedDelta >= 0 ? '+' : ''}${m.playedDelta}，推荐走法 ${m.bestDelta >= 0 ? '+' : ''}${m.bestDelta}`);
  }
  if (m.tags.length) lines.push(`程序标记的候选问题类型（需结合主变核对）：${m.tags.map((t) => TAGS[t]).join('、')}`);
  if (m.isMate) lines.push('这步棋将死了对方。');
  if (m.spent != null) lines.push(`这步用时约 ${m.spent} 秒，走后剩余 ${Math.round(m.left)} 秒。`);
  return lines.join('\n');
}

const STYLE = '请用自然中文讲 120–200 字，不要套固定标题。先说这一步最关键的具体变化，再对比实战与推荐走法，最后给一条下次能用的检查习惯。只挑最重要的一两个事实，不要罗列所有数据；如果事实不足，就坦白说明。';

export function explainMessages(game, analysis, mi) {
  const m = analysis.moves[mi];
  const kind = m.cls === 'book'
    ? '这是开局库收录的谱招。请解释它在该局面的具体作用；若引擎推荐不同走法，应明确说明。'
    : ['best', 'brilliant', 'great', 'excellent', 'good'].includes(m.cls)
    ? '这是一步不错的棋，请简要说明它好在哪、体现了什么思路。'
    : '这是学生的一步错棋，请讲解错在哪里。';
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${moveFacts(game, analysis, mi)}\n\n任务：${kind}\n${STYLE}` },
  ];
}

export function chatMessages(game, analysis, mi, history, question) {
  const m = analysis.moves[mi];
  return [
    { role: 'system', content: SYSTEM_PROMPT + '\n学生会就当前这一步继续追问。只依据事实回答；如果问题涉及事实里没有的变化，请明确说明“引擎事实里没有这条变化，不能确定”，并建议他在棋盘上自己试一试。回答简短（180 字内）。' },
    { role: 'user', content: moveFacts(game, analysis, mi) + `\n\n（以上是当前所讨论的一步。）` },
    { role: 'assistant', content: '好的，我已了解这一步的全部引擎事实，请提问。' },
    ...history,
    { role: 'user', content: question },
  ];
}

export function summaryMessages(game, analysis) {
  const color = game.userColor;
  const crit = criticalMoves(analysis, color, 3);
  const parts = [];
  parts.push('【引擎事实】');
  parts.push(describeGameHeader(game));
  parts.push(`准确率：白方 ${analysis.acc.w}%，黑方 ${analysis.acc.b}%`);
  const cnt = (c) => {
    const o = { inaccuracy: 0, mistake: 0, blunder: 0 };
    analysis.moves.filter((m) => m.color === c).forEach((m) => { if (m.cls in o) o[m.cls]++; });
    return `不准确 ${o.inaccuracy}，失误 ${o.mistake}，漏着 ${o.blunder}`;
  };
  parts.push(`白方：${cnt('w')}；黑方：${cnt('b')}`);
  if (!crit.length) parts.push(color ? '学生这盘棋没有胜率损失≥10% 的严重错误。' : '这盘棋没有胜率损失≥10% 的严重错误。');
  crit.forEach((m, k) => {
    parts.push(`\n—— 关键错误 ${k + 1}（${SIDE[m.color]}第 ${m.moveNo} 回合，${PHASE_NAME[m.phase]}）——`);
    parts.push(moveFacts(game, analysis, m.i).split('\n').slice(2).join('\n'));
  });
  const who = color ? `针对学生（${SIDE[color]}）` : '针对双方';
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `${parts.join('\n')}\n\n任务：${who}写整盘总结，总字数 400 字以内，格式：\n**这盘棋的走势**：一两句，说明谁在什么时候占优、转折点在哪一步（引用上面的关键错误）。\n**最大的 3 个问题**：逐条，每条点名具体回合和走法（如“第 14 回合 Qxb7?”），并概括错误类型。如果严重错误不足 3 个，只写实际存在的，不要凑数。\n**最该练的一件事**：一个具体可执行的训练建议。`,
    },
  ];
}

export function statsMessages(stats) {
  return [
    { role: 'system', content: SYSTEM_PROMPT.replace(/铁律：[\s\S]*?(?=\n5\.)/, '铁律：\n1. 只能依据下面统计数据发言，不要编造数据中没有的信息。\n2. 建议必须针对数据里最突出的问题，具体、可执行。\n3. 数据不足时直接说明。\n4. 语言通俗。') },
    {
      role: 'user',
      content: `${stats}\n\n任务：根据以上多盘统计，写一份教练诊断，400 字以内：\n**你最突出的 3 个问题**（按数据排序，引用具体数字）\n**一周训练计划**（3–4 条，具体到练什么、怎么练、每次多久）\n**一句鼓励**`,
    },
  ];
}

export async function streamChat({ apiKey, model = 'deepseek-chat', messages, onToken, signal, temperature = 0.3, maxTokens = 1200 }) {
  if (!apiKey) throw new Error('请先在「设置」中填写 DeepSeek API Key');
  let res;
  try {
    res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages, stream: true, temperature, max_tokens: maxTokens }),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('无法连接 DeepSeek（' + e.message + '）。请检查网络。');
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error?.message || '';
    } catch {}
    if (res.status === 401) throw new Error('API Key 无效，请到「设置」检查。');
    if (res.status === 402) throw new Error('DeepSeek 账户余额不足。');
    if (res.status === 429) throw new Error('请求过于频繁，请稍后再试。');
    throw new Error(`DeepSeek 返回错误 ${res.status}：${detail}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const t = j.choices?.[0]?.delta?.content;
        if (t) {
          full += t;
          onToken && onToken(t, full);
        }
      } catch {}
    }
  }
  return full;
}
