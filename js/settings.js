// 设置页面：DeepSeek Key、引擎深度、棋盘主题、默认账号、本地缓存管理
import { db, settings } from './storage.js';
import { streamChat } from './ai.js';
import { S, $, $$, esc, toast } from './util.js';
import { cancelAll } from './queue.js';

const THEMES = [
  { id: 'green', name: '经典翠绿', l: '#ebecd0', d: '#739552' },
  { id: 'wood', name: '胡桃木纹', l: '#f0d9b5', d: '#b58863' },
  { id: 'slate', name: '深空岩灰', l: '#dee3e6', d: '#64748b' },
  { id: 'blue', name: '暮光海蓝', l: '#e4edf5', d: '#4f7cac' },
];

export async function renderSettings(root) {
  let showKey = false;
  let testing = false;

  const paint = () => {
    const cfg = settings.get();
    root.innerHTML = `
      <div class="container settings-wrap">
        <div class="page-head">
          <div>
            <h1>设置</h1>
            <p class="sub">API Key 只保存在当前浏览器；使用 AI 功能时，浏览器会将 Key 和棋局事实发送给 DeepSeek。</p>
          </div>
        </div>

        <div class="set-grid">
          <section class="card set-card">
            <h3>DeepSeek AI 配置</h3>
            <div class="field">
              <label for="apiKey">DeepSeek API Key</label>
              <div class="key-row">
                <input id="apiKey" type="${showKey ? 'text' : 'password'}" placeholder="sk-xxxxxxxxxxxxxxxx" value="${esc(cfg.apiKey)}" autocomplete="off">
                <button class="btn subtle sm" id="toggleKey" type="button">${showKey ? '隐藏' : '显示'}</button>
                <button class="btn subtle sm" id="testKey" type="button" ${testing ? 'disabled' : ''}>${testing ? '测试中…' : '测试连接'}</button>
              </div>
              <small class="help">在 <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener">platform.deepseek.com</a> 获取你的 API Key。</small>
            </div>

            <div class="field">
              <label for="modelSel">模型选择</label>
              <select id="modelSel">
                <option value="deepseek-chat" ${cfg.model === 'deepseek-chat' ? 'selected' : ''}>deepseek-chat（推荐，速度快、讲解清晰）</option>
                <option value="deepseek-reasoner" ${cfg.model === 'deepseek-reasoner' ? 'selected' : ''}>deepseek-reasoner（深度推理，速度较慢）</option>
              </select>
            </div>

            <div class="field inline-field">
              <div>
                <label for="autoExplain">定位到重大错误时自动触发 AI 讲解</label>
                <small class="help">点击关键错误或按 N 跳转时，自动用中文讲解该步失误。</small>
              </div>
              <input id="autoExplain" type="checkbox" class="switch" ${cfg.autoExplain ? 'checked' : ''}>
            </div>
          </section>

          <section class="card set-card">
            <h3>Stockfish 引擎与棋盘外观</h3>
            <div class="field">
              <label for="depthRange">引擎分析深度：<strong id="depthVal">${cfg.depth}</strong></label>
              <input id="depthRange" type="range" min="10" max="18" step="1" value="${cfg.depth}">
              <small class="help">深度 12 最快（约 20 秒/盘）；深度 14 均衡推荐（约 40 秒/盘）；深度 16+ 更精准但耗时更长。</small>
            </div>

            <div class="field">
              <label>棋盘配色</label>
              <div class="theme-grid">
                ${THEMES.map(
                  (t) => `
                  <button type="button" class="theme-card ${cfg.boardTheme === t.id ? 'active' : ''}" data-theme="${t.id}">
                    <span class="swatch">
                      <i style="background:${t.l}"></i><i style="background:${t.d}"></i>
                      <i style="background:${t.d}"></i><i style="background:${t.l}"></i>
                    </span>
                    <span>${t.name}</span>
                  </button>`
                ).join('')}
              </div>
            </div>
          </section>

          <section class="card set-card">
            <h3>默认棋手账号</h3>
            <div class="two-col-fields">
              <div class="field">
                <label for="ccUser">chess.com 用户名</label>
                <input id="ccUser" type="text" placeholder="你的 chess.com 用户名" value="${esc(cfg.chesscomUser)}">
              </div>
              <div class="field">
                <label for="liUser">Lichess 用户名</label>
                <input id="liUser" type="text" placeholder="你的 Lichess 用户名" value="${esc(cfg.lichessUser)}">
              </div>
            </div>
            <div class="set-save-row">
              <button id="saveBtn" class="btn primary">保存设置</button>
            </div>
          </section>

          <section class="card set-card danger-zone">
            <h3>本地数据管理</h3>
            <p class="sub">所有导入的对局与引擎分析结果都存在浏览器本地 IndexedDB 中，刷新不会丢失。</p>
            <div class="dz-acts">
              <button id="clearAnalyses" class="btn subtle sm">仅清空分析缓存</button>
              <button id="clearAll" class="btn danger sm">清空全部本地对局与分析</button>
            </div>
          </section>
        </div>
      </div>
    `;

    $('#toggleKey', root).addEventListener('click', (event) => {
      showKey = !showKey;
      $('#apiKey', root).type = showKey ? 'text' : 'password';
      event.currentTarget.textContent = showKey ? '隐藏' : '显示';
    });

    $('#depthRange', root).addEventListener('input', (e) => {
      $('#depthVal', root).textContent = e.target.value;
    });

    $$('.theme-card', root).forEach((b) =>
      b.addEventListener('click', () => {
        const th = b.dataset.theme;
        settings.set({ boardTheme: th });
        document.body.dataset.board = th;
        $$('.theme-card', root).forEach((card) => card.classList.toggle('active', card.dataset.theme === th));
        toast('已切换棋盘配色');
      })
    );

    const save = () => {
      settings.set({
        apiKey: $('#apiKey', root).value.trim(),
        model: $('#modelSel', root).value,
        depth: +$('#depthRange', root).value,
        autoExplain: $('#autoExplain', root).checked,
        chesscomUser: $('#ccUser', root).value.trim(),
        lichessUser: $('#liUser', root).value.trim(),
      });
    };

    $('#saveBtn', root).addEventListener('click', () => {
      save();
      toast('设置已保存');
    });

    $('#testKey', root).addEventListener('click', async () => {
      save();
      const c = settings.get();
      if (!c.apiKey) return toast('请先输入 API Key');
      testing = true;
      paint();
      try {
        const txt = await streamChat({
          apiKey: c.apiKey,
          model: c.model,
          messages: [{ role: 'user', content: '只回复“连接成功”四个字。' }],
          maxTokens: 20,
        });
        toast('DeepSeek 测试通过：' + txt.trim().slice(0, 20));
      } catch (e) {
        toast(e.message || '连接失败', 4500);
      } finally {
        testing = false;
        paint();
      }
    });

    $('#clearAnalyses', root).addEventListener('click', async () => {
      cancelAll();
      await db.clear('analyses');
      S.analyses = {};
      localStorage.removeItem('qiwu.statsDiag');
      toast('已清空所有分析缓存');
    });

    $('#clearAll', root).addEventListener('click', async () => {
      cancelAll();
      await db.clear('analyses');
      await db.clear('games');
      S.analyses = {};
      localStorage.removeItem('qiwu.statsDiag');
      toast('已清空全部本地数据');
    });
  };

  paint();
  return () => {};
}
