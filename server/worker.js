import { d1Db } from './db.js';
import { handle, tick } from './app.js';
import { docReader } from './reader.js';
import { brainOf } from './brain.js';
import { waOf } from './wa.js';
let reader, brain; // one client per isolate
const envOf = (e, ctx) => ({ defer: p => ctx.waitUntil(p), brain: (brain ??= brainOf({ key: e.READER_KEY, model: e.AGENT_MODEL || e.READER_MODEL })), agentLimit: e.AGENT_LIMIT, wa: waOf({ token: e.WA_TOKEN, phoneId: e.WA_PHONE_ID, secret: e.WA_SECRET, verify: e.WA_VERIFY, biz: e.WA_BIZ, version: e.WA_VERSION }), reader: (reader ??= docReader({ key: e.READER_KEY, model: e.READER_MODEL })), scanLimit: e.SCAN_LIMIT, db: d1Db(e.DB), store: e.BACKUPS ? { put: (n, b) => e.BACKUPS.put(n, b), get: async n => (await e.BACKUPS.get(n)).arrayBuffer() } : null, storeKind: e.BACKUPS ? 'R2' : null, backupKey: e.BACKUP_KEY, gate: e.SIGNUP === 'open' ? null : { owner: e.OWNER_EMAIL } });
export default {
  fetch(req, e, ctx) { return new URL(req.url).pathname.startsWith('/api/') ? handle(req, envOf(e, ctx)) : e.ASSETS.fetch(req); },
  scheduled(_, e, ctx) { ctx.waitUntil(tick(envOf(e, ctx))); },
};
