// Encrypted copy of one business, stored outside the database and proven by loading it into an empty one.
import { sha256 } from './auth.js';
import { uid, Err, need } from './tx.js';
const TABLES = ['records', 'record_versions', 'uniques', 'moves', 'requests', 'outbox', 'files', 'member_index', 'log', 'scans'];
const pipe = async (u8, s) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(s)).arrayBuffer());
async function key(secret) { return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']); }
export async function dump(db, biz) {
  const t = {};
  for (const n of TABLES) { t[n] = []; for (let last = 0; ; ) { const r = await db.all(`SELECT rowid AS _r, * FROM ${n} WHERE biz=? AND rowid>? ORDER BY rowid LIMIT 1000`, [biz, last]); if (!r.length) break; last = r.at(-1)._r; for (const { _r, ...x } of r) t[n].push(x); } }
  t.accounts = await db.all('SELECT id,email,name,pass,totp,totp_on,created FROM accounts WHERE id IN (SELECT account FROM member_index WHERE biz=?)', [biz]); return t;
}
export async function load(db, t) { const list = []; for (const [n, rows] of Object.entries(t)) for (const r of rows) { const c = Object.keys(r); list.push([`INSERT INTO ${n}(${c.join(',')}) VALUES(${c.map(() => '?').join(',')})`, Object.values(r)]); } for (let i = 0; i < list.length; i += 5000) await db.batch(list.slice(i, i + 5000)); }
// The figures a business owner would compare after a restore.
export async function proof(db, biz) {
  const one = async (s, p = [biz]) => Object.values((await db.all(s, p))[0])[0] ?? 0, o = {};
  for (const n of TABLES) o[n] = await one(`SELECT count(*) FROM ${n} WHERE biz=?`);
  o.stockSum = await one('SELECT COALESCE(sum(qty),0) FROM moves WHERE biz=?'); o.revenue = await one("SELECT COALESCE(sum(json_extract(data,'$.closing.revenue')),0) FROM records WHERE biz=? AND type='cashSession'"); o.invoices = await one("SELECT COALESCE(sum(json_extract(data,'$.gross')),0) FROM records WHERE biz=? AND type='invoice'"); o.signatures = await one("SELECT count(*) FROM records WHERE biz=? AND type='cashSession' AND json_extract(data,'$.closing') IS NOT NULL"); o.members = await one("SELECT count(*) FROM records WHERE biz=? AND type='member'"); return o;
}
export async function seal(obj, secret) { const raw = await pipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream('gzip')), iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret), raw)), out = new Uint8Array(16 + c.length); out.set(new TextEncoder().encode('ORC1')); out.set(iv, 4); out.set(c, 16); return out; }
export async function unseal(u8, secret) { need(new TextDecoder().decode(u8.subarray(0, 4)) === 'ORC1', 'זה לא קובץ גיבוי של המערכת'); let raw; try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(4, 16) }, await key(secret), u8.subarray(16)); } catch { throw new Err('backup-key', 'הגיבוי לא נפתח: מפתח שגוי או קובץ פגום'); } return JSON.parse(new TextDecoder().decode(await pipe(new Uint8Array(raw), new DecompressionStream('gzip')))); }
export async function runBackup(env, biz, actor = 'system') {
  const { db, store, backupKey, emptyDb } = env, id = uid('bak'), at = new Date().toISOString();
  try {
    if (!store) throw new Error('לא הוגדר יעד אחסון חיצוני לגיבוי'); if (!backupKey) throw new Error('לא הוגדר מפתח הצפנה לגיבוי');
    const tables = await dump(db, biz), body = await seal({ biz, at, version: 1, tables }, backupKey), name = `${biz}/${at.replace(/[:.]/g, '-')}.orc`; await store.put(name, body);
    const back = await unseal(new Uint8Array(await store.get(name)), backupKey); let counts, verified = null;
    if (emptyDb) { const e = await emptyDb(); try { await load(e, back.tables); counts = await proof(e, biz); } finally { e.close?.(); } const now = {}; for (const n of TABLES) now[n] = tables[n].length; now.stockSum = tables.moves.reduce((t, m) => t + m.qty, 0); for (const k of Object.keys(now)) if (now[k] !== counts[k]) throw new Error(`השחזור לא תואם למקור: ${k}`); for (const f of back.tables.files) { const u = Uint8Array.from(atob(f.data), c => c.charCodeAt(0)); if ((await sha256(u)) !== f.sha) throw new Error('קובץ מקור פגום בגיבוי: ' + f.id); } verified = new Date().toISOString(); }
    else counts = Object.fromEntries(Object.entries(back.tables).map(([k, v]) => [k, v.length]));
    await db.batch([['INSERT INTO backups(id,biz,at,status,bytes,sha,counts,location,verified_at,actor) VALUES(?,?,?,?,?,?,?,?,?,?)', [id, biz, at, 'ok', body.length, await sha256(body), JSON.stringify(counts), name, verified, actor]]]); return { id, ok: true, verified, counts };
  } catch (e) {
    const owners = await db.all("SELECT id FROM records WHERE biz=? AND type='member' AND json_extract(data,'$.role')='role_owner' AND json_extract(data,'$.status')='active'", [biz]);
    await db.batch([['INSERT INTO backups(id,biz,at,status,error,actor) VALUES(?,?,?,?,?,?)', [id, biz, at, 'failed', String(e.message).slice(0, 300), actor]], ...owners.map(o => ['INSERT OR IGNORE INTO outbox(id,biz,dedupe,member,title,link,level,status,at) VALUES(?,?,?,?,?,?,?,?,?)', [uid('n'), biz, 'bak:' + at.slice(0, 13) + o.id, o.id, 'הגיבוי נכשל', '#/backups', 'blocking', 'pending', at]])]); return { id, ok: false, error: e.message };
  }
}
