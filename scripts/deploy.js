// Creates what is missing on Cloudflare, applies migrations, uploads. Safe to run again. The resolved config stays out of git.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
const [bin, ...pre] = (process.env.WRANGLER || 'npx --yes wrangler@4').split(' '), conf = '.wrangler.deploy.toml';
const run = (args, quiet) => execFileSync(bin, [...pre, ...args], { encoding: 'utf8', stdio: ['ignore', quiet ? 'pipe' : 'inherit', 'inherit'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
const find = () => { const out = run(['d1', 'list', '--json'], true); return JSON.parse(out.slice(out.indexOf('['))).find(d => d.name === 'orchestra')?.uuid; };
let id = find(); if (!id) { run(['d1', 'create', 'orchestra']); id = find(); }
if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('D1 database id was not found');
if (!/^name:\s+orchestra-backups\s*$/m.test(run(['r2', 'bucket', 'list'], true))) run(['r2', 'bucket', 'create', 'orchestra-backups']);
writeFileSync(conf, readFileSync('wrangler.toml', 'utf8').replace('REPLACE_WITH_YOUR_D1_ID', id));
try { run(['d1', 'migrations', 'apply', 'orchestra', '--remote', '-c', conf]); run(['deploy', '-c', conf]); } finally { rmSync(conf, { force: true }); }
