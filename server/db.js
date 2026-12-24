// One tiny interface over both stores: all(sql, params) and batch([[sql, params]]) which is atomic.
import { SCHEMA } from './schema.js';
export async function nodeDb(path = ':memory:', { latency = 0 } = {}) {
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(path);
  d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  d.exec(SCHEMA);
  const cache = new Map();
  const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, (s = d.prepare(sql))); return s; };
  const wait = () => (latency ? new Promise(r => setTimeout(r, latency)) : null);
  return {
    async all(sql, p = []) { await wait(); return st(sql).all(...p); },
    async batch(list) {
      await wait();
      d.exec('BEGIN IMMEDIATE');
      try { for (const [sql, p = []] of list) st(sql).run(...p); d.exec('COMMIT'); }
      catch (e) { d.exec('ROLLBACK'); throw e; }
    },
    close: () => d.close(),
  };
}
export function d1Db(d1) {
  return {
    async all(sql, p = []) { return (await d1.prepare(sql).bind(...p).all()).results; },
    async batch(list) { await d1.batch(list.map(([sql, p = []]) => d1.prepare(sql).bind(...p))); },
  };
}
