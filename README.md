# 棋悟 · AI 国际象棋复盘教练

面向中文棋手的本地复盘网站。输入 Lichess 用户名，或粘贴 PGN，使用浏览器内 Stockfish 分析，再由 DeepSeek 根据引擎事实讲解重点步。

## 本地启动

需要 Python 3 和现代浏览器。在项目目录运行：

```bash
python3 server.py
```

打开 <http://localhost:8765>。macOS 也可双击 `启动棋悟.command`。不要直接用 `file://` 打开 `index.html`，浏览器会限制模块和 Web Worker。

## 当前功能

- 拉取 Lichess 最近标准对局，或粘贴 PGN。旧版已导入的 chess.com 对局仍可查看。
- Stockfish WASM 在浏览器内逐着评估，复盘界面重点呈现每盘少数关键步，显示进度和胜率曲线。
- 对开局库收录的着法标记 `book`；保守标记 `!` / `!!`，其余普通好棋不加符号。
- 点击推荐主变，在棋盘上逐步演示。
- 在「打谱」中自由走棋、搜索内置开局线路、回看和续走，并复制 PGN。
- 填写自己的 DeepSeek API Key 后，生成单步讲解、追问、整盘总结与多盘训练诊断。
- 设置保存在当前浏览器的 `localStorage`；对局和分析结果保存在 `IndexedDB`。

## 数据与费用

Key 不写入仓库，也不会发送给本项目的服务器。使用 AI 功能时，浏览器会直接把 Key 和当前棋局事实发送给 DeepSeek，按 DeepSeek 账户计费。不要在共享电脑上保存 Key。若 DeepSeek 阻止浏览器跨域请求，AI 功能会报连接错误；届时需要部署受控转发函数。

引擎评估和胜率是估计值；战术标签是程序根据浅层主变识别的候选类型，不能代替人工核对。较长的对局在较高深度下可能分析数分钟。

开局谱数据来自 [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)，固定在 `48a8c0e733facfdc9a3723fe882e51ec28014074`，以 CC0-1.0 发布。`book` 只表示匹配了收录谱线，`!` / `!!` 是本项目的保守启发式标记，并非赛事官方注解。打谱页还链接到 [Wikibooks Chess Opening Theory](https://en.wikibooks.org/wiki/Chess_Opening_Theory) 供进一步阅读。

## 部署

项目目前是无需构建的静态站点，可作为仓库根目录部署到 Vercel。当前实现使用原生 JavaScript 模块；设计方案中记录的 React + Vite + TypeScript 迁移尚未进行。部署和公开注册也尚未进行。
