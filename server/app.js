import { Tx, Err, uid, need, isRace } from './tx.js';
import * as auth from './auth.js';
import { view, today } from './access.js';
import { runCommand, loadAccess } from './core.js';
import { createBusiness } from './commands/org.js';
import { closing } from './commands/cash.js';
import { impact } from './commands/events.js';
import * as rep from './reports.js';
import { runBackup, copyFiles } from './backup.js';
import { gaps, gapCount, folder } from './docs.js';
import { readDoc, draftOf, waiting, maySee } from './scan.js';
import { addDays, monthOf, addMonths, sum, allocMissing } from '../public/shared/calc.js';
import { act, askAgent, agentQ } from './agent.js';
import { hook, flush, tidy, waQ } from './wa.js';
import { COLUMNS } from '../public/shared/template.js';
import { writeXlsx } from '../public/shared/xlsx.js';

const HEAD = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { ...HEAD, ...h } });
const cookie = (req, tok, age) => `orc=${tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
const tokenOf = req => /(?:^|;\s*)orc=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '')?.[1];
const pub = (r, v) => ({ id: r.id, type: r.type, venue: r.venue, company: r.company, parent: r.parent, day: r.day, rev: r.rev, at: r.updated_at, by: r.updated_by, cat: r.created_at, cby: r.created_by, data: v });
const parse = r => ({ ...r, data: JSON.parse(r.data) });
const MIME = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf|text\/csv|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|application\/vnd\.ms-excel)$/;
const xlsx = (name, sheets) => new Response(writeXlsx(sheets), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${name}.xlsx"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

async function me(db, s) {
  const [biz, inv] = await Promise.all([db.all("SELECT i.biz, i.member, r.data, b.data bd FROM member_index i JOIN records r ON r.biz=i.biz AND r.id=i.member JOIN records b ON b.biz=i.biz AND b.id=i.biz WHERE i.account=?", [s.id]), db.all('SELECT i.biz, b.data bd FROM member_index i JOIN records b ON b.biz=i.biz AND b.id=i.biz WHERE i.email=? AND i.account IS NULL', [s.email])]);
  return { account: { id: s.id, name: s.name, email: s.email, totp: !!s.totp_on, mfa: !!s.mfa }, businesses: biz.map(b => ({ id: b.biz, member: b.member, name: JSON.parse(b.bd).name, status: JSON.parse(b.data).status })), invites: inv.map(b => ({ id: b.biz, name: JSON.parse(b.bd).name })) };
}
async function bizTx(db, s, id) { const tx = new Tx(db, id, null, new Date().toISOString()); return [tx, await loadAccess(tx, s.id, !!s.mfa)]; }

const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const jsonOf = s => { try { const v = JSON.parse(s); if (v && typeof v === 'object') return v; } catch { /* falls through */ } throw new Err('invalid', 'הבקשה לא תקינה', 400); };
const period = q => { need(/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month || ''), 'צריך חודש'); return { from: q.month + '-01', to: rep.lastDay(q.month), company: q.company || null }; };
const Q = {
  ...agentQ, ...waQ,
  async paperwork(tx, a, q) { a.require('invoice.view'); return gaps(tx, period(q), r => !!view(a, r)); },
  async scan(tx, a, q) { return draftOf(tx, a, q.id); },
  async scans(tx, a, q) { return waiting(tx, a, q.kind === 'receipt' ? 'receipt' : 'invoice'); },
  async pnl(tx, a, q) { need(DAY_RE.test(q.from) && DAY_RE.test(q.to), 'טווח לא תקין'); a.require('fin.view', { venue: q.venue || null }); need(q.venue || !a.m.venues?.length, 'צריך לבחור לוקיישן שבהרשאתך', 'denied'); return rep.pnl(tx, { from: q.from, to: q.to, venue: q.venue || null, company: q.company || null }, a.today); },
  async forecast(tx, a, q) { a.require('fin.view', { venue: q.venue || null }); const r = await rep.forecast(tx, { venue: q.venue || null, company: q.company || null }, a.today); return r.filter(x => a.venueOk(x.venue)); },
  async stock(tx, a, q) { need(q.venue, 'צריך לבחור לוקיישן'); need(a.any(['stock.view', 'stock.manage', 'buy.edit'], q.venue), 'אין הרשאה למלאי', 'denied'); const rows = await rep.stockState(tx, q.venue); if (!a.has('price.view')) return { rows }; const c = await rep.costs(tx, a.today); return { rows, cost: Object.fromEntries([...new Set(rows.map(r => r.product))].map(p => [p, { v: c.of(p), ok: c.verified(p) }])) }; },
  async gaps(tx, a, q) { const c = await tx.must(q.id, 'stockCount', 'הספירה'); a.require('stock.manage', { venue: c.venue }); return rep.stockGap(tx, c.id, a.has('price.view'), a.today); },
  async ledger(tx, a, q) { need(q.venue && q.product, 'צריך לבחור לוקיישן ומוצר'); a.require('stock.view', { venue: q.venue }); return (await tx.db.all('SELECT * FROM moves WHERE biz=? AND venue=? AND product=? ORDER BY n DESC LIMIT 200', [tx.biz, q.venue, q.product])).map(({ unit_cost, ...m }) => (a.has('price.view') ? { ...m, unit_cost } : m)); },
  async plan(tx, a, q) { need(q.venue && DAY_RE.test(q.until), 'צריך לוקיישן ותאריך'); a.require('buy.edit', { venue: q.venue }); if (q.supplier) await tx.must(q.supplier, 'supplier', 'הספק'); return rep.planPurchase(tx, { venueId: q.venue, supplierId: q.supplier || null, until: q.until, demand: q.demand ? jsonOf(q.demand) : {} }, a.today, a.has('price.view')); },
  async benefits(tx, a, q) { a.require('invoice.view'); need(MONTH_RE.test(q.month), 'צריך חודש'); return (await rep.benefitReport(tx, q.month)).filter(b => a.venueOk(b.venue)); },
  async outlook(tx, a, q) {
    need(q.id || q.p, 'צריך אירוע'); const p = q.p ? jsonOf(q.p) : null, e = q.id ? await tx.must(q.id, 'event', 'האירוע') : { id: null, venue: p.venueId, data: {} }; need(e.data.visibility !== 'private' || e.created_by === a.id, 'האירוע לא נמצא', 'denied'); if (!a.has('event.run', e.venue)) a.require('event.edit', { venue: e.venue }); if (p?.venueId) need(a.venueOk(p.venueId), 'אין הרשאה ללוקיישן', 'denied');
    return rep.outlook(tx, a, { ...e, venue: p?.venueId || e.venue, data: { ...e.data, ...(p || {}) } }, a.today);
  },
  async compare(tx, a, q) { const p = await tx.must(q.product, 'product', 'המוצר'); a.require('price.view', { venue: p.venue }); const n = Number(q.units); need(n > 0 && n < 1e7, 'צריך כמות'); return rep.compare(tx, p.id, n, a.today); },
  async settlement(tx, a, q) { a.require('invoice.view'); a.require('price.view'); need(MONTH_RE.test(q.month), 'צריך חודש'); await tx.must(q.supplier, 'supplier', 'הספק'); await tx.must(q.company, 'company', 'החברה'); need((await tx.list('venue')).every(v => v.company !== q.company || a.venueOk(v.id)), 'החשבון כולל לוקיישנים שמחוץ להרשאה שלך', 'denied'); return rep.settlement(tx, { company: q.company, supplier: q.supplier, month: q.month }, a.today); },
  async impact(tx, a, q) { const p = jsonOf(q.p), e = await tx.must(p.id, 'event', 'האירוע'); a.require('event.edit', { venue: e.venue }); return impact(tx, p); },
  async closing(tx, a, q) { const s = await tx.must(q.id, 'cashSession', 'הספירה'); need(a.any(['cash.manage', 'cash.sign', 'cash.verify'], s.venue), 'אין הרשאה לסיכום הקופה', 'denied'); return closing(tx, s); },
  async history(tx, a, q) {
    const r = await tx.get(q.id); if (!r || !view(a, r)) throw new Err('missing', 'הרשומה לא נמצאה', 404); const v = await tx.db.all('SELECT rev,data,actor,cmd,reason,at FROM record_versions WHERE biz=? AND id=? ORDER BY rev DESC LIMIT 60', [tx.biz, r.id]); return v.map(x => ({ rev: x.rev, by: x.actor, cmd: x.cmd, reason: x.reason, at: x.at, data: view(a, { ...r, data: JSON.parse(x.data) }) })).filter(x => x.data);
  },
  // Older periods are loaded on demand, page by page.
  async range(tx, a, q) {
    let w, p; if (q.parent) { w = '(parent=?1 OR parent IN (SELECT id FROM records WHERE biz=?2 AND parent=?1) OR id=?1) AND biz=?2'; p = [q.parent, tx.biz]; } else { need(/^\d{4}-\d{2}-\d{2}$/.test(q.from) && /^\d{4}-\d{2}-\d{2}$/.test(q.to), 'טווח לא תקין'); w = 'biz=?1 AND day>=?2 AND day<=?3'; p = [tx.biz, q.from, q.to]; }
    const after = Number.isSafeInteger(Number(q.after)) ? Number(q.after) : 0, rows = await tx.db.all(`SELECT * FROM records WHERE ${w} AND seq>${after} ORDER BY seq LIMIT 800`, p); return { records: rows.map(parse).map(r => [r, view(a, r)]).filter(x => x[1]).map(([r, v]) => pub(r, v)), after: rows.length === 800 ? rows.at(-1).seq : null };
  },
  async backups(tx, a) { a.require('restore'); const runs = await tx.db.all('SELECT id,at,status,bytes,sha,counts,location,error,verified_at,actor FROM backups WHERE biz=? ORDER BY at DESC LIMIT 60', [tx.biz]); return { runs: runs.map(r => ({ ...r, counts: r.counts && JSON.parse(r.counts) })), configured: { store: !!tx.env.store, key: !!tx.env.backupKey, kind: tx.env.storeKind || null, drill: !!tx.env.emptyDb } }; },
  async audit(tx, a, q) { a.require('policy'); return tx.db.all('SELECT n,at,actor,cmd,result FROM log WHERE biz=? AND n<? ORDER BY n DESC LIMIT 100', [tx.biz, Number(q.before) || 1e15]); },
};
async function exportFile(tx, a, kind, q) {
  if (kind === 'template') { a.require('catalog'); return xlsx('orchestra-catalog-template', [{ name: 'קטלוג', rows: [COLUMNS.map(c => c[1])] }]); }
  a.require('export'); const n = v => (v == null ? '' : v / 100), nm = new Map(); for (const t of ['venue', 'company', 'supplier', 'customer', 'event', 'product']) for (const r of await tx.list(t)) nm.set(r.id, r.data.name); const opt = q.from ? { since: q.from, until: q.to } : {}, seen = async t => (await tx.list(t, opt)).filter(r => view(a, r)); let sheets, get = seen;
  if (kind === 'documents') Object.assign(q, period(q)), Object.assign(opt, { since: q.from, until: q.to }); const own = r => !q.company || kind !== 'documents' || !r.company || r.company === q.company; if (kind === 'documents') { const g = get; get = async t => (await g(t)).filter(own); }
  if (kind === 'accounting' || kind === 'documents') { a.require('invoice.view'); a.require('fin.view'); const inv = await get('invoice'); sheets = [{ name: 'חשבוניות', rows: [['חברה', 'ספק', 'סוג', 'מספר', 'מספר הקצאה', 'תאריך', 'לפני מע״מ', 'מע״מ', 'פיקדון', 'סה״כ', 'זוכה', 'התאמה', 'אושר'], ...inv.map(({ company, parent, data: d }) => [nm.get(company), nm.get(parent), d.kind, d.number, d.allocNo ? d.allocNo.slice(-9) : allocMissing(d) ? 'חסר' : '', d.date, n(d.net), n(d.vat), n(d.deposit), n(d.gross), n(d.credited), d.match, d.approved ? 'כן' : 'לא'])] }, { name: 'זיכויים', rows: [['חברה', 'ספק', 'מספר', 'תאריך', 'סוג', 'סכום', 'הוקצה'], ...(await get('credit')).map(({ company, parent, data: d }) => [nm.get(company), nm.get(parent), d.number, d.date, d.kind, n(d.amount), n(d.allocated)])] }, { name: 'תשלומים ותקבולים', rows: [['כיוון', 'תאריך', 'סכום', 'אמצעי', 'אסמכתה', 'מסמך'], ...(await get('payment')).map(({ parent, data: d }) => [d.dir === 'in' ? 'תקבול' : 'תשלום', d.date, n(d.amount), d.method, d.reference, parent])] }, { name: 'סגירות קופה', rows: [['תאריך', 'לוקיישן', 'אירוע', 'הכנסה', 'אשראי', 'מזומן נטו', 'טיפ אשראי', 'גרסה', 'נחתם על ידי'], ...(await get('cashSession')).filter(s => s.data.closing).map(({ venue, parent, data: { closing: c } }) => [c.date, nm.get(venue), nm.get(parent), n(c.revenue), n(c.credit), n(c.netCash), n(c.creditTip), c.version, c.signedName])] }]; if (q.from && q.to) { const pct = []; for (const venue of a.m.venues?.length ? a.m.venues : [null]) pct.push(...(await rep.pnl(tx, { from: q.from, to: q.to, venue }, a.today)).expenses.rows.filter(x => x.both)); sheets.push({ name: 'הסכמי אחוזים', rows: [['הסכם', 'אירוע', 'תאריך', 'אחוז', 'מכירות כולל מע״מ', 'מכירות לפני מע״מ', 'חיוב מכולל', 'חיוב מלפני', 'בסיס שנבחר', 'לחיוב'], ...pct.map(x => [[x.category, x.sub].filter(Boolean).join(' · '), nm.get(x.eventId), x.date, x.both.percent, n(x.both.gross.sales), n(x.both.net.sales), n(x.both.gross.amount), n(x.both.net.amount), x.both.basis === 'net' ? 'לפני מע״מ' : 'כולל מע״מ', n(x.amount)])] }); } }
  else if (kind === 'catalog') { a.require('price.view'); sheets = [{ name: 'קטלוג', rows: [COLUMNS.map(c => c[1]), ...(await tx.list('supplierItem')).filter(r => view(a, r)).map(i => { const p = nm.get(i.data.productId); return ['', p, nm.get(i.company), nm.get(i.venue), '', '', '', '', '', '', '', '', '', nm.get(i.parent), i.data.sku, '', i.data.caseUnits, n(i.data.casePrice), i.data.invoiceDiscount, n(i.data.benefit), i.data.benefitUnit || '', n(i.data.deposit), i.data.minCases, i.data.multiple, i.data.returnable ? 'כן' : '', i.data.frequent ? 'כן' : '']; })] }]; const ps = new Map((await tx.list('product')).map(p => [p.id, p.data])), its = (await tx.list('supplierItem')).filter(r => view(a, r)); its.forEach((i, k) => { const p = ps.get(i.data.productId), r = sheets[0].rows[k + 1]; Object.assign(r, { 0: p.code, 4: p.unit, 5: p.category, 6: p.barcode, 9: p.min ?? '', 10: p.target ?? '', 11: p.wastePct, 12: n(p.stdCost) }); }); }
  else throw new Err('missing', 'סוג ייצוא לא מוכר', 404);
  const log = () => tx.db.batch([['INSERT INTO log(biz,at,actor,cmd,result) VALUES(?,?,?,?,?)', [tx.biz, tx.now, a.id, 'export:' + kind, 'ok']]]);
  if (kind === 'documents') {
    const g = await gaps(tx, q, r => !!view(a, r)), row = (why, x) => [why, nm.get(x.supplier), x.number, x.date, n(x.gross ?? x.value)]; sheets.push({ name: 'מה חסר', rows: [['מה חסר', 'ספק', 'מספר מסמך', 'תאריך', 'סכום'], ...g.photo.map(x => row('צילום של החשבונית', x)), ...g.order.map(x => row('קישור להזמנה', x)), ...g.invoice.map(x => row('חשבונית לסחורה שהתקבלה, לפני מע״מ', x))] });
    const body = await folder(tx, q, nm, get, sheets); await log(); return new Response(body, { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="invoices-${q.month}.zip"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  await log(); return xlsx('orchestra-' + kind, sheets);
}
async function sync(tx, a, q) {
  if (q.policy && q.policy !== a.policy) return { reset: true, policy: a.policy };
  const since = Number(q.since) || 0, win = /^\d{4}-\d{2}-\d{2}$/.test(q.win || '') ? q.win : null, [mx] = await tx.db.all('SELECT COALESCE(max(seq),0) s FROM records WHERE biz=?', [tx.biz]);
  const rows = mx.s > since ? await tx.db.all(`SELECT * FROM records WHERE biz=? AND seq>? ${win ? 'AND (day IS NULL OR day>=? OR live=1)' : ''} ORDER BY seq LIMIT 800`, win ? [tx.biz, since, win] : [tx.biz, since]) : [], records = [], gone = []; for (const r of rows.map(parse)) { const v = view(a, r); if (v) records.push(pub(r, v)); else if (!win) gone.push(r.id); }
  const full = rows.length === 800, notes = await tx.db.all('SELECT id,title,link,level,at,read_at FROM outbox WHERE biz=? AND member=? ORDER BY at DESC LIMIT 40', [tx.biz, a.id]);
  return { policy: a.policy, seq: full ? rows.at(-1).seq : Math.max(mx.s, since), more: full, records, gone, notes, me: { id: a.id, name: a.m.name, role: a.m.role, perms: [...a.set], owner: a.owner, venues: a.m.venues || [], bars: a.m.bars || [], limit: a.m.limit ?? null, mfa: a.mfa, scan: !!tx.env?.reader, agent: tx.env?.brain?.kind || null, wa: tx.env?.wa?.kind || null }, today: a.today };
}
export async function handle(req, env) {
  const url = new URL(req.url), path = url.pathname, q = Object.fromEntries(url.searchParams), { db } = env;
  try {
    if (path === '/api/wa') return await hook(req, env, Q);
    let body = null;
    if (req.method === 'POST') { if (req.headers.get('x-orchestra') !== '1' || !/^application\/json/.test(req.headers.get('content-type') || '')) throw new Err('origin', 'בקשה לא תקינה', 400); if (Number(req.headers.get('content-length')) > 3e6) throw new Err('size', 'הבקשה גדולה מדי', 413); const raw = await req.text(); if (raw.length > 3e6) throw new Err('size', 'הבקשה גדולה מדי', 413); try { body = JSON.parse(raw); } catch { throw new Err('json', 'בקשה לא תקינה', 400); } } else if (req.method !== 'GET') throw new Err('method', 'לא נתמך', 405);
    if (path === '/api/health') { await db.all('SELECT 1'); return json({ ok: true }); }
    if (path === '/api/auth/signup' && body) return json({ ok: true }, 200, { 'set-cookie': cookie(req, await auth.signup(db, body, env.gate), 14 * 86400) });
    if (path === '/api/auth/login' && body) return json({ ok: true }, 200, { 'set-cookie': cookie(req, await auth.login(db, body), 14 * 86400) });
    const s = await auth.sessionOf(db, tokenOf(req)); if (!s) throw new Err('auth', 'צריך להיכנס מחדש', 401);
    if (path === '/api/me') return json(await me(db, s));
    if (path === '/api/auth/logout' && body) { await auth.logout(db, s); return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) }); }
    if (path === '/api/auth/totp' && body) return json(body.code ? (await auth.totpConfirm(db, s, body.code), { ok: true }) : await auth.totpStart(db, s));
    if (path === '/api/business' && body) { const id = uid('biz'), tx = new Tx(db, id, null, new Date().toISOString(), 'business.create'); const r = await createBusiness(tx, s, body); await db.batch(tx.statements()); return json(r); }
    if (path === '/api/claim' && body) {
      for (let i = 0; i < 6; i++) { const [ix] = await db.all('SELECT member FROM member_index WHERE biz=? AND email=? AND account IS NULL', [body.biz, s.email]); need(ix, 'אין פרופיל שממתין לדוא״ל הזה'); const tx = new Tx(db, body.biz, ix.member, new Date().toISOString(), 'member.claim'); const m = await tx.must(ix.member, 'member'); tx.set(m, { account: s.id, status: 'pending', claimedName: s.name }); tx.extra.push(['UPDATE member_index SET account=? WHERE biz=? AND member=? AND account IS NULL', [s.id, body.biz, ix.member]]); for (const o of await tx.list('member')) if (o.data.role === 'role_owner' && o.data.status === 'active') tx.notify({ member: o.id, title: `${m.data.name} מבקש/ת גישה`, link: '#/settings/people', level: 'attention' }); try { await db.batch(tx.statements()); return json({ ok: true }); } catch (e) { if (!isRace(e)) throw e; } } throw new Err('busy', 'נסו שוב', 503); }
    if (path === '/api/cmd' && body) { try { const r = await runCommand(db, s, body); if (String(body.type).startsWith('wa.')) await flush(env, body.businessId); return json(r); } catch (e) { if (e instanceof Err && e.status === 403) await db.batch([['INSERT INTO log(biz,at,actor,cmd,rid,result) VALUES(?,?,?,?,?,?)', [String(body.businessId || ''), new Date().toISOString(), s.id, String(body.type).slice(0, 60), String(body.requestId || '').slice(0, 80), e.code]]]); throw e; } }
    if (path === '/api/group') { const m = await me(db, s), out = []; for (const b of m.businesses) { try { const [tx, a] = await bizTx(db, s, b.id); if (!a.has('group.view') || !a.has('fin.view') || a.m.venues?.length) continue; const r = await rep.pnl(tx, { from: q.month + '-01', to: rep.lastDay(q.month) }, a.today); out.push({ id: b.id, name: b.name, gross: r.revenue.gross, net: r.revenue.net, profit: r.profit, partial: r.partial, foodCost: r.foodCost, laborCost: r.laborCost, owed: r.commitments.owed }); } catch (e) { if (!(e instanceof Err)) throw e; } } return json(out); }
    const [tx, a] = await bizTx(db, s, q.biz || body?.biz); tx.env = env;
    if (path === '/api/sync') return json(await sync(tx, a, q));
    if (path.startsWith('/api/q/')) { const f = Object.hasOwn(Q, path.slice(7)) && Q[path.slice(7)]; if (!f) throw new Err('missing', 'לא נמצא', 404); return json(await f(tx, a, q)); }
    if (path.startsWith('/api/export/')) return await exportFile(tx, a, path.slice(12), q);
    if (path === '/api/read' && body) { await db.batch([['UPDATE outbox SET read_at=?, status=? WHERE biz=? AND member=? AND read_at IS NULL', [tx.now, 'read', tx.biz, a.id]]]); return json({ ok: true }); }
    if (path === '/api/backup' && body) { a.require('restore'); return json(await runBackup(env, tx.biz, a.id)); }
    if (path === '/api/scan' && body) { const id = await readDoc(tx, a, env, body); return json({ id, draft: await draftOf(tx, a, id) }); }
    if (path === '/api/agent' && body) return json(await askAgent(tx, a, env, Q, body));
    if (path === '/api/files' && body) { need(MIME.test(body.mime || ''), 'סוג הקובץ לא נתמך. אפשר תמונה, PDF, Excel או CSV.'); let u8; try { u8 = Uint8Array.from(atob(body.data), c => c.charCodeAt(0)); } catch { throw new Err('file', 'הקובץ פגום'); } need(u8.length && u8.length <= 1.3e6, 'הקובץ גדול מדי (עד 1.3MB)'); const id = uid('fil'); await db.batch([['INSERT INTO files(id,biz,name,mime,size,sha,data,by,at) VALUES(?,?,?,?,?,?,?,?,?)', [id, tx.biz, String(body.name || 'file').slice(0, 160), body.mime, u8.length, await auth.sha256(u8), body.data, a.id, tx.now]]]); return json({ id }); }
    if (path.startsWith('/api/files/')) { const [f] = await db.all('SELECT * FROM files WHERE biz=? AND id=?', [tx.biz, path.slice(11)]); const r = f?.rec ? await tx.get(f.rec) : null; if (!f || !(f.rec ? r && view(a, r) : f.by === a.id || (await db.all("SELECT kind,by FROM scans WHERE biz=? AND status='ok' AND instr(files,?)>0", [tx.biz, JSON.stringify(f.id)])).some(x => maySee(a, x)))) throw new Err('missing', 'הקובץ לא נמצא', 404); return new Response(Uint8Array.from(atob(f.data), c => c.charCodeAt(0)), { headers: { 'content-type': f.mime, 'content-disposition': `${/^image\/(jpeg|png|webp)/.test(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } }); }
    throw new Err('missing', 'לא נמצא', 404);
  } catch (e) {
    if (e instanceof Err) return json({ error: { code: e.code, message: e.message, details: e.details } }, e.status);
    console.error(path, e?.stack || e); return json({ error: { code: 'server', message: 'משהו השתבש אצלנו. הפעולה לא נשמרה.' } }, 500);
  }
}
// Hourly job: escalation, maintenance, agreement renewals and the daily backup.
export async function tick(env) {
  for (const { id } of await env.db.all("SELECT id FROM records WHERE type='business'")) {
    try {
      const tx = new Tx(env.db, id, 'system', new Date().toISOString(), 'tick'), b = await tx.get(id), d = today(b.data.tz), owners = (await tx.list('member')).filter(m => m.data.role === 'role_owner' && m.data.status === 'active');
      for (const t of await tx.list('task')) if (t.data.due && t.data.due <= d && !['approved', 'cancelled'].includes(t.data.status)) { const link = '#/tasks/' + t.id, title = 'משימה באיחור: ' + t.data.title; tx.notify({ member: t.data.assignee, title: t.data.due === d ? 'משימה להיום: ' + t.data.title : title, link, level: 'attention', dedupe: `due:${t.id}:${d}` }); if (t.data.due <= addDays(d, -2)) tx.notify({ member: t.data.approver || t.created_by, title, link, level: 'attention', dedupe: `esc1:${t.id}:${t.data.due}` }); if (t.data.due <= addDays(d, -4)) for (const o of owners) tx.notify({ member: o.id, title, link, level: 'blocking', dedupe: `esc2:${t.id}:${t.data.due}:${o.id}` }); }
      await tidy(env, id); for (const x of await tx.list('agentAction', { until: addDays(d, -14) })) if (x.data.status === 'waiting') await act(env.db, id, 'agent.expire', async t => { const r = await t.get(x.id); if (r.data.status !== 'waiting') return false; t.set(r, { status: 'expired' }); }, 'system');
      for (const x of await tx.list('asset')) if (x.data.serviceNext && x.data.serviceNext <= d && x.data.owner) tx.notify({ member: x.data.owner, title: 'תחזוקה נדרשת: ' + x.data.name, link: '#/equipment/' + x.id, level: 'attention', dedupe: `svc:${x.id}:${x.data.serviceNext}` });
      for (const i of await tx.list('supplierItem')) if (i.data.validTo && i.data.validTo <= addDays(d, 14)) for (const o of owners) tx.notify({ member: o.id, title: 'הסכם ספק עומד לפוג', link: '#/catalog', dedupe: `agr:${i.id}:${i.data.validTo}:${o.id}` });
      if (d.slice(8) <= '05') { const m = monthOf(addDays(d.slice(0, 7) + '-01', -1)), g = await gaps(tx, { from: m + '-01', to: rep.lastDay(m) }), miss = gapCount(g); if (g.count || miss) for (const o of (await tx.list('member')).filter(x => ['role_owner', 'role_accounting'].includes(x.data.role) && x.data.status === 'active' && !x.data.venues?.length)) tx.notify({ member: o.id, title: miss ? `תיקיית החשבוניות של החודש שעבר מוכנה. חסרים ${miss} מסמכים או קישורים` : 'תיקיית החשבוניות של החודש שעבר מוכנה ומלאה', link: '#/invoices/papers', level: miss ? 'attention' : 'info', dedupe: `papers:${m}:${o.id}` }); }
      if (tx.extra.length) await env.db.batch(tx.extra); const [last] = await env.db.all('SELECT at FROM backups WHERE biz=? ORDER BY at DESC LIMIT 1', [id]); if (!last || Date.now() - Date.parse(last.at) > 23 * 36e5) await runBackup(env, id); else await copyFiles(env, id);
    } catch (e) { console.error('tick', id, e?.message); }
  }
}
export { sum, monthOf, addMonths };
