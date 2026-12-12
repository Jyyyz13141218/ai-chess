// 分析队列：一次只跑一盘，页面切换不中断
import { Engine } from './engine.js';
import { analyzeGame } from './analysis.js';
import { db, settings } from './storage.js';
import { S } from './util.js';

export const Q = {
  engine: null,
  queue: [],
  running: null,
  prog: null,
  partial: {},
  error: {},
  cancelled: new Set(),
  listeners: new Set(),
  global: null,
};

function notify() {
  Q.listeners.forEach((f) => {
    try {
      f();
    } catch (e) {
      console.error(e);
    }
  });
  Q.global && Q.global();
}

function getEngine() {
  if (!Q.engine) Q.engine = new Engine();
  return Q.engine;
}

export function isQueued(id) {
  return Q.running?.id === id || Q.queue.some((g) => g.id === id);
}

export function enqueue(game) {
  if (S.analyses[game.id]?.done || isQueued(game.id)) return;
  Q.cancelled.delete(game.id);
  delete Q.error[game.id];
  Q.queue.push(game);
  notify();
  pump();
}

export function cancel(id) {
  Q.queue = Q.queue.filter((game) => game.id !== id);
  if (Q.running?.id === id) {
    Q.cancelled.add(id);
    Q.engine?.stop();
  }
  delete Q.partial[id];
  delete Q.error[id];
  notify();
}

export function cancelAll() {
  for (const game of [...Q.queue, ...(Q.running ? [Q.running] : [])]) cancel(game.id);
}

async function pump() {
  if (Q.running || !Q.queue.length) return;
  const game = Q.queue.shift();
  Q.running = game;
  Q.prog = { id: game.id, n: 0, t: 1 };
  notify();
  try {
    const res = await analyzeGame(game, getEngine(), {
      depth: settings.get().depth,
      isCancelled: () => Q.cancelled.has(game.id),
      onProgress: (n, t, part) => {
        if (Q.cancelled.has(game.id)) return;
        Q.partial[game.id] = part;
        Q.prog = { id: game.id, n, t };
        notify();
      },
    });
    if (!Q.cancelled.has(game.id)) {
      await db.put('analyses', res);
      S.analyses[game.id] = res;
    }
    delete Q.partial[game.id];
  } catch (e) {
    if (!Q.cancelled.has(game.id)) {
      console.error(e);
      Q.error[game.id] = e.message || String(e);
    }
    delete Q.partial[game.id];
    try {
      Q.engine && Q.engine.terminate();
    } catch {}
    Q.engine = null;
  }
  Q.cancelled.delete(game.id);
  Q.running = null;
  Q.prog = null;
  notify();
  pump();
}
