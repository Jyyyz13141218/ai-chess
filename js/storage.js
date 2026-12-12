// 本地存储：设置放 localStorage，对局与分析结果放 IndexedDB
const DB_NAME = 'qiwu';
const DB_VER = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('analyses')) db.createObjectStore('analyses', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export const db = {
  put: (store, obj) => tx(store, 'readwrite', (s) => s.put(obj)),
  get: (store, id) => tx(store, 'readonly', (s) => s.get(id)),
  del: (store, id) => tx(store, 'readwrite', (s) => s.delete(id)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  clear: (store) => tx(store, 'readwrite', (s) => s.clear()),
  async putMany(store, list) {
    const dbi = await openDB();
    return new Promise((resolve, reject) => {
      const t = dbi.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      list.forEach((o) => s.put(o));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
};

const DEFAULTS = {
  apiKey: '',
  model: 'deepseek-chat',
  depth: 14,
  chesscomUser: '',
  lichessUser: '',
  autoExplain: true,
  boardTheme: 'green',
  lastPlatform: 'chesscom',
};

export const settings = {
  get() {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('qiwu.settings') || '{}') };
    } catch {
      return { ...DEFAULTS };
    }
  },
  set(patch) {
    const next = { ...settings.get(), ...patch };
    localStorage.setItem('qiwu.settings', JSON.stringify(next));
    return next;
  },
};
