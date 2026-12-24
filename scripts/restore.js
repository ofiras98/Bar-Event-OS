// npm run restore -- <backup.orc> <new-database.sqlite>   (BACKUP_KEY in the environment). Never overwrites a database.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { nodeDb } from '../server/db.js';
import { unseal, load, proof } from '../server/backup.js';
const [src, out] = process.argv.slice(2);
if (!src || !out || !process.env.BACKUP_KEY) { console.error('usage: BACKUP_KEY=... npm run restore -- <backup.orc> <new.sqlite>'); process.exit(1); }
if (existsSync(out)) { console.error('The target already exists. Restore only into a new file.'); process.exit(1); }
const t0 = Date.now(), b = await unseal(new Uint8Array(await readFile(src)), process.env.BACKUP_KEY), db = await nodeDb(out);
await load(db, b.tables); console.log(JSON.stringify({ business: b.biz, takenAt: b.at, ms: Date.now() - t0, proof: await proof(db, b.biz) }, null, 2));
