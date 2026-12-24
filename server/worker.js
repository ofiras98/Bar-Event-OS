import { d1Db } from './db.js';
import { handle, tick } from './app.js';
const envOf = e => ({ db: d1Db(e.DB), store: e.BACKUPS ? { put: (n, b) => e.BACKUPS.put(n, b), get: async n => (await e.BACKUPS.get(n)).arrayBuffer() } : null, storeKind: e.BACKUPS ? 'R2' : null, backupKey: e.BACKUP_KEY });
export default {
  fetch(req, e) { return new URL(req.url).pathname.startsWith('/api/') ? handle(req, envOf(e)) : e.ASSETS.fetch(req); },
  scheduled(_, e, ctx) { ctx.waitUntil(tick(envOf(e))); },
};
