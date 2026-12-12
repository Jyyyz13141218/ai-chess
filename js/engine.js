// Stockfish 引擎封装（在浏览器 Web Worker 中运行）
const BASE = new URL('../vendor/stockfish/', import.meta.url).href;

function wasmSupported() {
  try {
    if (typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function') {
      const mod = new WebAssembly.Module(Uint8Array.of(0x0, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));
      return mod instanceof WebAssembly.Module;
    }
  } catch {}
  return false;
}

export class Engine {
  constructor() {
    this.worker = new Worker(BASE + (wasmSupported() ? 'stockfish.wasm.js' : 'stockfish.js'));
    this.handlers = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      this.handlers.forEach((h) => h(line));
    };
    this.queue = Promise.resolve();
    this.ready = this._init();
    this.busy = false;
    this.currentMultiPV = 1;
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  waitFor(predicate, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.handlers.delete(h);
        reject(new Error('引擎响应超时'));
      }, timeout);
      const h = (line) => {
        if (predicate(line)) {
          clearTimeout(t);
          this.handlers.delete(h);
          resolve(line);
        }
      };
      this.handlers.add(h);
    });
  }

  async _init() {
    const ok = this.waitFor((l) => l === 'uciok' || l.startsWith('uciok'), 60000);
    this.send('uci');
    await ok;
    this.send('setoption name Hash value 32');
    const rd = this.waitFor((l) => l.startsWith('readyok'));
    this.send('isready');
    await rd;
  }

  async newGame() {
    await this.ready;
    this.send('ucinewgame');
    const rd = this.waitFor((l) => l.startsWith('readyok'));
    this.send('isready');
    await rd;
  }

  /**
   * 分析一个局面。返回 { lines: [{multipv, depth, score:{type:'cp'|'mate', value}, pv:[uci...]}], bestmove }
   * score 为“走棋方”视角。
   */
  analyse(fen, { depth = 14, multipv = 1, movetime = 0, onInfo } = {}) {
    const job = async () => {
      await this.ready;
      if (this.currentMultiPV !== multipv) {
        this.send(`setoption name MultiPV value ${multipv}`);
        this.currentMultiPV = multipv;
      }
      const lines = [];
      let resolveDone;
      const done = new Promise((r) => (resolveDone = r));
      const h = (line) => {
        if (line.startsWith('info') && line.includes(' pv ') && line.includes(' score ')) {
          if (/ (lowerbound|upperbound) /.test(line)) return;
          const d = +(line.match(/ depth (\d+)/) || [])[1];
          const mpv = +((line.match(/ multipv (\d+)/) || [])[1] || 1);
          const sm = line.match(/ score (cp|mate) (-?\d+)/);
          const pv = line.split(' pv ')[1].trim().split(/\s+/);
          if (!sm) return;
          lines[mpv - 1] = { multipv: mpv, depth: d, score: { type: sm[1], value: +sm[2] }, pv };
          onInfo && onInfo(lines.filter(Boolean), d);
        } else if (line.startsWith('bestmove')) {
          this.handlers.delete(h);
          resolveDone({ lines: lines.filter(Boolean), bestmove: line.split(/\s+/)[1] });
        }
      };
      this.handlers.add(h);
      this.busy = true;
      this.send('position fen ' + fen);
      this.send(movetime ? `go movetime ${movetime}` : `go depth ${depth}`);
      const res = await done;
      this.busy = false;
      return res;
    };
    const p = this.queue.then(job, job);
    this.queue = p.catch(() => {});
    return p;
  }

  stop() {
    if (this.busy) this.send('stop');
  }

  terminate() {
    this.worker.terminate();
  }
}

let liveEngine = null;
export function getLiveEngine() {
  if (!liveEngine) liveEngine = new Engine();
  return liveEngine;
}
