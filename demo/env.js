// Lets the real server code run inside the page: SQLite in memory, and cookies that a browser would otherwise strip.
import { SCHEMA } from '../server/schema.js';
globalThis.process ||= { env: {} };
const mix = (h, k, v) => ({ get: n => (n.toLowerCase() === k ? v ?? null : h.get(n)) });
globalThis.Response = class extends Response { #h; constructor(b, i = {}) { super(b, i); this.#h = mix(super.headers, 'set-cookie', i.headers?.['set-cookie']); } get headers() { return this.#h; } };
globalThis.Request = class extends Request { #h; constructor(u, i = {}) { super(u, i); this.#h = mix(super.headers, 'cookie', i.headers?.cookie); } get headers() { return this.#h; } };
try { localStorage.getItem('x'); } catch { const m = new Map(); Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: k => void m.delete(k), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } } }); }
export function openDb(SQL, bytes, onWrite = () => {}) {
  const d = new SQL.Database(bytes), cache = new Map(); if (!bytes) d.exec(SCHEMA);
  const st = q => { let s = cache.get(q); if (!s) cache.set(q, (s = d.prepare(q))); return s; };
  return {
    async all(q, p = []) { const s = st(q), out = []; try { s.bind(p); while (s.step()) out.push(s.getAsObject()); } finally { s.reset(); } return out; },
    async batch(l) { d.exec('BEGIN'); try { for (const [q, p = []] of l) { const s = st(q); try { s.run(p); } finally { s.reset(); } } d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } onWrite(); },
    bytes() { cache.clear(); return d.export(); }, close: () => d.close(),
  };
}
// Bump when the example data changes shape, so an old saved demo is not opened with new code.
const KEY = 'db2'; const idb = f => new Promise((ok, no) => { const r = indexedDB.open('orchestra-demo', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onerror = () => no(r.error); r.onsuccess = () => { const q = f(r.result.transaction('s', 'readwrite').objectStore('s')); q.onsuccess = () => { ok(q.result); r.result.close(); }; q.onerror = () => no(q.error); }; });
export const saved = { get: () => idb(s => s.get(KEY)).catch(() => null), put: v => idb(s => s.put(v, KEY)).catch(() => {}), clear: () => idb(s => s.delete(KEY)).catch(() => {}) };
