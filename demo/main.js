import { openDb, saved } from './env.js';
import { handle, tick } from '../server/app.js';
import { fill } from '../scripts/demo-data.js';
import { samples, sampleReader } from '../scripts/sample-docs.js'; import { DAY } from '../test/kit.js'; import { drawDoc } from './paper.js'; import { sampleBrain, sampleWa } from '../scripts/sample-agent.js';
globalThis.__sampleDoc = n => drawDoc(samples(DAY)[n], ['invoice-1.jpg', 'invoice-2.jpg', 'note.jpg'][n]);
globalThis.__waSample = { people: [['new', 'מישהו חדש'], ['972500000011', 'תמר, שכבר כתבה'], ['972500000012', 'איתי, עובד'], ['972500000001', 'מיכל, לקוחה']], send: async (who, text) => { const p = who === 'new' ? '9725' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') : who, jobs = []; env.defer = x => jobs.push(x); await env.wa.message(p, who === 'new' ? 'פונה חדש' : who === '972500000011' ? 'תמר' : who === '972500000012' ? 'איתי' : 'מיכל', text); await Promise.all(jobs); } };
const PASS = 'correct-horse-9', USERS = [['owner', 'בעל העסק'], ['event', 'מנהלת אירוע'], ['bar', 'מנהל בר'], ['bartender', 'ברמן'], ['accounting', 'הנהלת חשבונות'], ['counter', 'סופר קופות'], ['receiver', 'מקבל סחורה'], ['buyer', 'מנהל רכש']];
const $ = s => document.querySelector(s), say = (t, w) => { if (!$('#wait')) return; $('#wait p').textContent = t; if (w) $('#wait i').style.width = w + '%'; };
let env, cookie = '', stores = new Map(), timer = 0, app, store;
const keep = () => { clearTimeout(timer); timer = setTimeout(() => saved.put(env.db.bytes()), 1200); };
const real = globalThis.fetch.bind(globalThis);
const call = async (path, o = {}) => { const r = await handle(new Request('http://demo' + path, { method: o.method || 'GET', headers: { ...o.headers, cookie }, body: o.body }), env), c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return r; };
globalThis.fetch = (u, o) => (typeof u === 'string' && u.startsWith('/api/') ? call(u, o) : real(u, o));
const login = async who => { const r = await call('/api/auth/login', { method: 'POST', headers: { 'x-orchestra': '1', 'content-type': 'application/json' }, body: JSON.stringify({ email: who + '@demo.test', password: PASS }) }); if (!r.ok) throw new Error('login ' + r.status); };
const note = t => { const e = document.createElement('div'); e.className = 'demo-note'; e.textContent = t; document.body.append(e); setTimeout(() => e.remove(), 5000); };
globalThis.print = () => note('הדפסה תעבוד באפליקציה האמיתית. בדמו היא כבויה.');
async function as(who) { store?.stop(); document.querySelectorAll('dialog[open]').forEach(d => d.close()); await login(who); $('#who').value = who; location.hash = '#/home'; await app.boot(); }
globalThis.__demoLogout = () => as('owner');
addEventListener('click', async e => {
  const a = e.target.closest?.('a[href^="/api/"]'); if (!a) return; e.preventDefault(); const p = a.getAttribute('href');
  if (!p.startsWith('/api/files/')) return note('הורדת קבצים תעבוד באפליקציה האמיתית. בדמו היא כבויה.');
  const r = await call(p), b = await r.blob(); if (!r.ok || !b.type.startsWith('image/')) return note('הקובץ הזה לא נפתח בדמו.');
  const d = document.createElement('dialog'), i = new Image(), x = document.createElement('button'); x.className = 'btn'; x.textContent = 'סגירה'; x.onclick = () => d.close(); d.onclose = () => { URL.revokeObjectURL(i.src); d.remove(); }; i.src = URL.createObjectURL(b); i.alt = 'צילום מצורף'; i.style.cssText = 'max-width:100%;display:block;margin-bottom:12px'; d.style.padding = '16px'; d.append(i, x); document.body.append(d); d.showModal();
}, true);
async function start() {
  const SQL = await globalThis.initSqlJs(); const old = await saved.get(); let n = 0;
  const make = b => { const e = { brain: sampleBrain(700), wa: sampleWa(r => handle(r, e), 1500), db: openDb(SQL, b, () => { if (app) keep(); else say('מכין ערב לדוגמה…', Math.min(97, ++n / 5.6)); }), store: { put: async (k, v) => stores.set(k, v), get: async k => stores.get(k) }, storeKind: 'דמו', backupKey: 'demo', reader: sampleReader(DAY, 1200), emptyDb: async () => openDb(SQL) }; return e; };
  if (old) { try { env = make(old); await login('owner'); } catch { env = null; } }
  if (!env) { env = make(); env.brain = sampleBrain(); env.wa = sampleWa(r => handle(r, env)); await fill(env); env = Object.assign(make(env.db.bytes()), { store: env.store }); await tick(env); await login('owner'); saved.put(env.db.bytes()); }
  $('#who').replaceChildren(...USERS.map(([v, l]) => new Option(l, v))); $('#who').onchange = e => as(e.target.value).catch(x => note(x.message));
  $('#again').onclick = async () => { const b = $('#again'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'למחוק את מה ששיניתי?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'להתחיל מחדש'; }, 4000); return; } store.stop(); clearTimeout(timer); b.disabled = true; b.textContent = 'מכין…'; env = null; const keepApp = app; app = null; env = make(); env.brain = sampleBrain(); env.wa = sampleWa(r => handle(r, env)); await fill(env); env = make(env.db.bytes()); app = keepApp; cookie = ''; await as('owner'); keep(); b.disabled = false; b.dataset.sure = ''; b.textContent = 'להתחיל מחדש'; };
  if (!location.hash.startsWith('#/')) location.hash = '#/home';
  store = await import('/js/store.js'); app = await import('/js/app.js'); $('#wait').remove(); $('#demo').hidden = false;
}
start().catch(e => { console.error(e); say('הדמו לא נפתח בדפדפן הזה. כדאי לנסות דפדפן אחר או לרענן.'); });
