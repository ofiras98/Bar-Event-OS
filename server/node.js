import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { nodeDb } from './db.js';
import { handle, tick } from './app.js';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
export const dirStore = dir => ({ put: async (n, b) => { const f = path.join(dir, n); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, b, { mode: 0o600 }); }, get: n => readFile(path.join(dir, n)) });
export async function makeEnv({ file, backupDir, backupKey, latency }) { return { db: await nodeDb(file, { latency }), store: backupDir ? dirStore(backupDir) : null, storeKind: backupDir ? 'תיקייה בשרת' : null, backupKey, emptyDb: () => nodeDb(':memory:') }; }
export function serve(env, port = 0, host = '127.0.0.1') {
  const root = path.resolve(import.meta.dirname, '../public');
  const srv = http.createServer(async (rq, rs) => {
    try {
      const url = new URL(rq.url, `http://${rq.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        const chunks = []; let n = 0; for await (const c of rq) { n += c.length; if (n > 3.2e6) { rs.writeHead(413).end(); return; } chunks.push(c); }
        if (process.env.TRUST_PROXY && rq.headers['x-forwarded-proto'] === 'https') url.protocol = 'https:';
        const r = await handle(new Request(url, { method: rq.method, headers: Object.entries(rq.headers).filter(([, v]) => typeof v === 'string'), body: n ? Buffer.concat(chunks) : undefined }), env); rs.writeHead(r.status, Object.fromEntries(r.headers)); rs.end(Buffer.from(await r.arrayBuffer())); return;
      }
      let f = path.normalize(path.join(root, decodeURIComponent(url.pathname))); if (f !== root && !f.startsWith(root + path.sep)) { rs.writeHead(404).end(); return; } if (f === root || !path.extname(f)) f = path.join(root, 'index.html');
      const b = await readFile(f); rs.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': f.includes('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' }).end(b);
    } catch (e) { if (!rs.headersSent) rs.writeHead(e.code === 'ENOENT' ? 404 : 500); rs.end(); }
  }); return new Promise(r => srv.listen(port, host, () => r(srv)));
}
export function localKey(dir) { if (process.env.BACKUP_KEY) return process.env.BACKUP_KEY; const f = path.join(dir, 'backup.key'); if (!existsSync(f)) { mkdirSync(dir, { recursive: true }); writeFileSync(f, randomBytes(32).toString('base64'), { mode: 0o600 }); } return readFileSync(f, 'utf8'); }
if (process.argv[1] === import.meta.filename) {
  const dir = path.resolve(process.env.DATA_DIR || 'data'); mkdirSync(dir, { recursive: true });
  const env = await makeEnv({ file: path.join(dir, 'orchestra.sqlite'), backupDir: process.env.BACKUP_DIR || path.join(dir, 'backups'), backupKey: localKey(dir) }); await serve(env, Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1'); console.log(`Orchestra OS: http://localhost:${process.env.PORT || 8787}`); tick(env); setInterval(() => tick(env), 36e5);
}
