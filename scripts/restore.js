// npm run restore -- <backup.orc> <new-database.sqlite>   (BACKUP_KEY in the environment). Never overwrites a database.
// The photos are read from the "files" folder next to the backup, exactly as it lies in the backup storage.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { nodeDb } from '../server/db.js';
import { unseal, load, proof, readCopy } from '../server/backup.js';
const [src, out] = process.argv.slice(2), secret = process.env.BACKUP_KEY;
if (!src || !out || !secret) { console.error('usage: BACKUP_KEY=... npm run restore -- <backup.orc> <new.sqlite>'); process.exit(1); }
if (existsSync(out)) { console.error('The target already exists. Restore only into a new file.'); process.exit(1); }
const t0 = Date.now(), b = await unseal(new Uint8Array(await readFile(src)), secret), db = await nodeDb(out); await load(db, b.tables);
const store = { get: n => readFile(path.join(path.dirname(src), 'files', path.basename(n))) }, missing = []; let photos = 0;
if (b.version >= 2) for (const f of b.tables.files) { try { await db.batch([['UPDATE files SET data=? WHERE id=?', [await readCopy(store, b.biz, f, secret), f.id]]]); photos++; } catch (e) { missing.push({ id: f.id, name: f.name, why: e.code || e.message }); } } else photos = b.tables.files.length;
console.log(JSON.stringify({ business: b.biz, takenAt: b.at, ms: Date.now() - t0, photos, missing, proof: await proof(db, b.biz) }, null, 2));
if (missing.length) { console.error(`${missing.length} photos were not restored.`); process.exitCode = 2; }
