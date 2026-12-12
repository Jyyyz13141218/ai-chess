// CC0 开局库：数据来自 lichess-org/chess-openings，见 README。
let bookPromise;
const FEATURED = ['Italian Game', 'Ruy Lopez', "Queen's Gambit", 'Sicilian Defense', 'French Defense', 'Caro-Kann Defense', "King's Indian Defense", 'London System', 'Scotch Game', 'English Opening', 'Pirc Defense', 'Scandinavian Defense', 'Vienna Game', 'Nimzo-Indian Defense'];
const ZH_NAMES = {
  'Italian Game': '意大利开局', 'Ruy Lopez': '西班牙开局', "Queen's Gambit": '后翼弃兵',
  'Sicilian Defense': '西西里防御', 'French Defense': '法兰西防御', 'Caro-Kann Defense': '卡罗康防御',
  "King's Indian Defense": '王印度防御', 'London System': '伦敦体系', 'Scotch Game': '苏格兰开局',
  'English Opening': '英国式开局', 'Pirc Defense': '皮尔茨防御', 'Scandinavian Defense': '斯堪的纳维亚防御',
  'Vienna Game': '维也纳开局', 'Nimzo-Indian Defense': '尼姆佐印度防御',
};

export function displayOpeningName(opening) {
  const prefix = Object.keys(ZH_NAMES).find((name) => opening.name.startsWith(name));
  return prefix ? `${ZH_NAMES[prefix]} · ${opening.name}` : opening.name;
}

function makeNode() {
  return { count: 0, children: new Map(), opening: null };
}

export async function loadOpeningBook() {
  if (!bookPromise) {
    bookPromise = fetch(new URL('../data/openings.json', import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error('开局库加载失败');
        return response.json();
      })
      .then((data) => {
        const root = makeNode();
        for (const opening of data.openings) {
          let node = root;
          for (const san of opening.moves) {
            if (!node.children.has(san)) node.children.set(san, makeNode());
            node = node.children.get(san);
            node.count++;
          }
          if (!node.opening || opening.name.length < node.opening.name.length) {
            node.opening = opening;
          }
        }
        return { root, openings: data.openings, source: data.source, revision: data.revision };
      })
      .catch((error) => {
        bookPromise = null;
        throw error;
      });
  }
  return bookPromise;
}

export function bookNode(book, sans) {
  if (!book) return null;
  let node = book.root;
  for (const san of sans) {
    node = node.children.get(san);
    if (!node) return null;
  }
  return node;
}

export function bookFlags(book, sans, maxPly = 24) {
  let node = book?.root;
  return sans.map((san, i) => {
    node = i < maxPly ? node?.children.get(san) : null;
    return !!node;
  });
}

export function nextBookMoves(book, sans, limit = 8) {
  const node = bookNode(book, sans);
  if (!node) return [];
  return [...node.children.entries()]
    .map(([san, child]) => ({ san, count: child.count, opening: child.opening }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function searchOpenings(book, query, limit = 30) {
  if (!book) return [];
  const q = query.trim().toLowerCase();
  if (!q) return FEATURED.map((name) => book.openings
    .filter((opening) => opening.name === name)
    .sort((a, b) => Math.abs(6 - a.moves.length) - Math.abs(6 - b.moves.length))[0])
    .filter(Boolean)
    .slice(0, limit);
  return book.openings
    .filter((opening) => `${opening.eco} ${displayOpeningName(opening)}`.toLowerCase().includes(q))
    .slice(0, limit);
}
