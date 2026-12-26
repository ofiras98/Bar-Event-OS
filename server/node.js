import http from 'node:http';
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { promisify } from 'node:util'; import { Readable } from 'node:stream'; import { pipeline } from 'node:stream/promises'; import { gzip as gz } from 'node:zlib';
import { nodeDb } from './db.js';
import { handle, tick } from './app.js';
import { docReader } from './reader.js';
import { brainOf } from './brain.js';
import { waOf } from './wa.js';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const gzip = promisify(gz), packed = new Map(); // static files, compressed once per change
async function asset(f) { const s = await stat(f), k = s.mtimeMs + ':' + s.size, c = packed.get(f); if (c?.k === k) return c; const raw = await readFile(f), n = { k, raw, zip: /\.(js|mjs|css|html|svg|webmanifest)$/.test(f) ? await gzip(raw) : null, tag: `"${createHash('sha1').update(raw).digest('base64url')}"` }; packed.set(f, n); return n; }
export const dirStore = dir => ({ put: async (n, b) => { const f = path.join(dir, n); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, b, { mode: 0o600 }); }, get: n => readFile(path.join(dir, n)) });
export async function makeEnv({ file, backupDir, backupKey, latency, reader = docReader({ key: process.env.READER_KEY, model: process.env.READER_MODEL }), brain = brainOf({ key: process.env.READER_KEY, model: process.env.AGENT_MODEL || process.env.READER_MODEL }), wa = waOf({ token: process.env.WA_TOKEN, phoneId: process.env.WA_PHONE_ID, secret: process.env.WA_SECRET, verify: process.env.WA_VERIFY, biz: process.env.WA_BIZ, version: process.env.WA_VERSION }) }) { return { reader, brain, wa, agentLimit: process.env.AGENT_LIMIT, scanLimit: process.env.SCAN_LIMIT, db: await nodeDb(file, { latency }), store: backupDir ? dirStore(backupDir) : null, storeKind: backupDir ? 'תיקייה בשרת' : null, backupKey, emptyDb: () => nodeDb(':memory:') }; }
export function serve(env, port = 0, host = '127.0.0.1') {
  const root = path.resolve(import.meta.dirname, '../public');
  const srv = http.createServer(async (rq, rs) => {
    try {
      const url = new URL(rq.url, `http://${rq.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        const chunks = []; let n = 0; for await (const c of rq) { n += c.length; if (n > 3.2e6) { rs.writeHead(413).end(); return; } chunks.push(c); }
        if (process.env.TRUST_PROXY && rq.headers['x-forwarded-proto'] === 'https') url.protocol = 'https:';
        const r = await handle(new Request(url, { method: rq.method, headers: Object.entries(rq.headers).filter(([, v]) => typeof v === 'string'), body: n ? Buffer.concat(chunks) : undefined }), env); const hd = Object.fromEntries(r.headers); if (hd['content-type'] === 'application/zip') { rs.writeHead(r.status, hd); await pipeline(Readable.fromWeb(r.body), rs).catch(() => rs.destroy()); return; } let out = Buffer.from(await r.arrayBuffer()); if (out.length > 1400 && /json/.test(hd['content-type']) && /\bgzip\b/.test(rq.headers['accept-encoding'] || '')) { out = await gzip(out); hd['content-encoding'] = 'gzip'; hd.vary = 'accept-encoding'; } rs.writeHead(r.status, hd); rs.end(out); return;
      }
      let want; try { want = decodeURIComponent(url.pathname); } catch { want = '\0'; } if (want.includes('\0')) { rs.writeHead(400).end(); return; } let f = path.normalize(path.join(root, want)); if (f !== root && !f.startsWith(root + path.sep)) { rs.writeHead(404).end(); return; } if (f === root || !path.extname(f)) f = path.join(root, 'index.html');
      const b = await asset(f), zip = b.zip && /\bgzip\b/.test(rq.headers['accept-encoding'] || ''); if (rq.headers['if-none-match'] === b.tag) { rs.writeHead(304, { etag: b.tag }).end(); return; } rs.writeHead(200, { ...(zip ? { 'content-encoding': 'gzip' } : {}), etag: b.tag, vary: 'accept-encoding', 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': f.includes('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' }).end(zip ? b.zip : b.raw);
    } catch (e) { if (!rs.headersSent) rs.writeHead(e.code === 'ENOENT' ? 404 : 500); rs.end(); }
  }); return new Promise(r => srv.listen(port, host, () => r(srv)));
}
export function localKey(dir) { if (process.env.BACKUP_KEY) return process.env.BACKUP_KEY; const f = path.join(dir, 'backup.key'); if (!existsSync(f)) { mkdirSync(dir, { recursive: true }); writeFileSync(f, randomBytes(32).toString('base64'), { mode: 0o600 }); } return readFileSync(f, 'utf8'); }
if (process.argv[1] === import.meta.filename) {
  const dir = path.resolve(process.env.DATA_DIR || 'data'); mkdirSync(dir, { recursive: true });
  const env = await makeEnv({ file: path.join(dir, 'orchestra.sqlite'), backupDir: process.env.BACKUP_DIR || path.join(dir, 'backups'), backupKey: localKey(dir) }); await serve(env, Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1'); console.log(`Orchestra OS: http://localhost:${process.env.PORT || 8787}`); tick(env); setInterval(() => tick(env), 36e5);
}
