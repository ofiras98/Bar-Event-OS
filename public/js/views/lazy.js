import { S } from '../store.js';
import { h, loading, note, btn } from '../ui.js';
const cache = new Map();
// Shows the last known answer at once and refreshes it when shared data has moved on.
export function lazy(key, load, draw) {
  key = S.biz + key; const box = h('div.col', { style: 'gap:18px' }), hit = cache.get(key), paint = d => { const a = document.activeElement; if (box.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) return; box.replaceChildren(...[draw(d)].flat(9).filter(Boolean)); }; if (hit) paint(hit.d); else box.append(loading());
  if (!hit || hit.seq !== S.seq) { const seq = S.seq; load().then(d => { if (cache.size > 60) cache.clear(); cache.set(key, { d, seq }); paint(d); }, e => { box.replaceChildren(note(e.message, 'bad'), h('div', btn('ניסיון חוזר', async () => paint(await load())))); }); } return box;
}
const st = {}; export const ui = (k, d) => (st[k] ??= d); export const setUi = (k, v) => { st[k] = v; };
