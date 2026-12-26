import { d1Db } from './db.js';
import { handle, tick } from './app.js';
import { docReader } from './reader.js';
let reader; // one client per isolate
const envOf = e => ({ reader: (reader ??= docReader({ key: e.READER_KEY, model: e.READER_MODEL })), scanLimit: e.SCAN_LIMIT, db: d1Db(e.DB), store: e.BACKUPS ? { put: (n, b) => e.BACKUPS.put(n, b), get: async n => (await e.BACKUPS.get(n)).arrayBuffer() } : null, storeKind: e.BACKUPS ? 'R2' : null, backupKey: e.BACKUP_KEY, gate: e.SIGNUP === 'open' ? null : { owner: e.OWNER_EMAIL } });
export default {
  fetch(req, e) { return new URL(req.url).pathname.startsWith('/api/') ? handle(req, envOf(e)) : e.ASSETS.fetch(req); },
  scheduled(_, e, ctx) { ctx.waitUntil(tick(envOf(e))); },
};
