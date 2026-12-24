// Browser demo: the real app and the real server code in one page. npm install && npm run build → demo/dist
import { build } from 'esbuild'; import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const here = import.meta.dirname, pub = path.join(here, '../public'), out = path.join(here, 'dist'); rmSync(out, { recursive: true, force: true }); mkdirSync(out + '/fonts', { recursive: true });
await build({ entryPoints: [here + '/main.js'], bundle: true, format: 'iife', target: 'es2022', charset: 'utf8', outfile: out + '/demo.js', external: ['node:sqlite'], logLevel: 'warning', plugins: [{ name: 'app', setup(b) {
  b.onResolve({ filter: /^\// }, a => (a.kind === 'entry-point' ? null : { path: path.join(pub, a.path) }));
  b.onLoad({ filter: /public\/js\/.*\.js$/ }, a => ({ loader: 'js', contents: readFileSync(a.path, 'utf8').replaceAll("'/icon.svg'", "'icon.svg'").replace('location.reload()', 'globalThis.__demoLogout()') }));
} }] });
writeFileSync(out + '/app.css', readFileSync(pub + '/app.css', 'utf8').replaceAll('url(/fonts/', 'url(fonts/'));
cpSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-asm-memory-growth.js'), out + '/sqlite.js'); cpSync(here + '/index.html', out + '/index.html'); cpSync(pub + '/icon.svg', out + '/icon.svg');
for (const w of [400, 500, 600, 700]) for (const s of ['hebrew', 'latin']) cpSync(`${pub}/fonts/plex-${s}-${w}.woff2`, `${out}/fonts/plex-${s}-${w}.woff2`); cpSync(pub + '/fonts/LICENSE', out + '/fonts/LICENSE.txt');
