// One tiny interface over both stores: all(sql, params) and batch([[sql, params]]) which is atomic.
import { SCHEMA } from './schema.js';
import { Err } from './tx.js';
// A value the store cannot hold is bad input from the caller, not a server fault.
const ok = p => { for (const v of p) if (!(v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))) throw new Err('invalid', 'אחד השדות לא תקין', 400); return p; };
export async function nodeDb(path = ':memory:', { latency = 0 } = {}) {
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(path);
  d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  d.exec(SCHEMA);
  const cache = new Map();
  const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, (s = d.prepare(sql))); return s; };
  const wait = () => (latency ? new Promise(r => setTimeout(r, latency)) : null);
  return {
    async all(sql, p = []) { await wait(); return st(sql).all(...ok(p)); },
    async batch(list) {
      await wait();
      d.exec('BEGIN IMMEDIATE');
      try { for (const [sql, p = []] of list) st(sql).run(...ok(p)); d.exec('COMMIT'); }
      catch (e) { d.exec('ROLLBACK'); throw e; }
    },
    close: () => d.close(),
  };
}
export function d1Db(d1) {
  return {
    async all(sql, p = []) { return (await d1.prepare(sql).bind(...ok(p)).all()).results; },
    async batch(list) { await d1.batch(list.map(([sql, p = []]) => d1.prepare(sql).bind(...ok(p)))); },
  };
}
