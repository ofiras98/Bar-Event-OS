// Reading invoices and delivery notes from a photo.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import { world, DAY, addDays } from './kit.js'; import { likeness, amounts, clean } from '../server/scan.js'; import { docReader } from '../server/reader.js';
const eq = assert.deepEqual; let k = 0;
const L = (name, qty, price, x = {}) => ({ code: '', name, unit: '', qty, packUnits: null, price, discountPct: null, total: qty == null || price == null ? null : Math.round(qty * price * 100) / 100, unclear: false, ...x });
const doc = (lines, x = {}) => { const net = lines.reduce((t, l) => t + (l.total || 0), 0), vat = Math.round(net * 18) / 100; return { docType: 'invoice', supplierName: 'Sup', supplierTaxId: '', buyerName: '', buyerTaxId: '', number: 'N' + ++k, allocNo: '', date: DAY, due: '', refs: [], pricesIncludeVat: false, discount: null, freight: null, deposit: null, rounding: null, net, vat, gross: Math.round((net + vat) * 100) / 100, unclear: [], ...x, lines }; };
async function setup() {
  const w = await world(); w.reads = 0; w.e.reader = async f => { w.reads++; if (w.next instanceof Error) throw w.next; return { data: typeof w.next === 'function' ? w.next(f) : w.next, use: { in: 1e6, out: 1e5 } }; };
  w.file = async (c = w.o, x = {}) => (await c.raw('POST', '/api/files?biz=' + w.o.biz, { name: 'a.jpg', mime: 'image/jpeg', data: Buffer.from('p' + ++k).toString('base64'), ...x })).body.id;
  w.scan = async (d, { c = w.o, kind = 'invoice', files } = {}) => { w.next = d; const r = await c.raw('POST', '/api/scan', { biz: w.o.biz, kind, files: files || [await w.file(c)] }); return r.status === 200 ? r.body.draft : { status: r.status, ...r.body }; };
  w.save = (d, x = {}, c = w.o) => c.do('invoice.save', { scanId: d.id, companyId: d.companyId, supplierId: d.supplierId, kind: d.docKind, number: d.number, allocNo: d.allocNo, date: d.date, lines: d.lines, discount: d.discount, freight: d.freight, deposit: d.deposit, vat: d.vat, gross: d.gross, ...x }); return w;
}
const txt = d => d.flags.map(f => f.text).join(' | ');

test('names match by meaning, and sizes must agree', () => {
  assert(likeness('וודקה סמירנוף 700 מ"ל', 'וודקה סמירנוף 700') > 0.9); assert(likeness('וודקה סמירנוף 1000', 'וודקה סמירנוף 700') < 0.5); assert(likeness('משקאות הצפון בע"מ', 'משקאות הצפון') > 0.9); assert(likeness('ליקר דובדבן', 'וודקה 700') < 0.3); eq(likeness('', 'x'), 0);
});
test('totals survive the different ways invoices are printed', () => {
  const a = (lines, x) => { const r = amounts(clean(doc(lines, x)), 0.18); return [r.ok, r.net, r.vat, r.discount, r.freight]; };
  eq(a([L('a', 2, 50)]), [true, 10000, 1800, 0, 0]);
  eq(a([L('a', 2, 59)], { pricesIncludeVat: true, net: 100, vat: 18, gross: 118 }), [true, 10000, 1800, 0, 0]);
  eq(a([L('a', 2, 59)], { net: 100, vat: 18, gross: 118 }), [true, 10000, 1800, 0, 0], 'the reader missed that prices include VAT');
  eq(a([L('a', 10, 10, { discountPct: 10, total: 100 })], { net: 90, vat: 16.2, gross: 106.2 }), [true, 9000, 1620, 0, 0], 'the reader copied the total before the row discount');
  eq(a([L('a', 1, 100)], { discount: 10, freight: 5, vat: 17.1, gross: 112.1 }), [true, 9500, 1710, 1000, 500]);
  eq(a([L('a', 1, 100.4)], { rounding: -0.4, vat: 18, gross: 118 }), [true, 10000, 1800, 40, 0]);
  eq(a([L('a', 1, 100)], { vat: null, gross: 100 }), [true, 10000, 0, 0, 0]); eq(a([L('a', 1, 100)], { gross: 181 })[0], false);
});
test('photo to finished invoice: cases become bottles, overcharge becomes a claim, one save', async () => {
  const w = await setup(), v = await w.product({ name: 'וודקה 700' }, { sku: 'V-12', caseUnits: 12, casePrice: 60000 }), g = await w.product({ name: 'ג׳ין 700' }, { sku: 'G-6', caseUnits: 6, casePrice: 36000 });
  const rc = (await w.o.do('receipt.save', { venueId: w.venue, zone: w.zone, supplierId: w.supplier, date: addDays(DAY, -2), docNumber: '0881', noOrderReason: 'x', lines: [{ itemId: v.item, delivered: 24, ok: 24 }, { itemId: g.item, delivered: 6, ok: 6 }] })).id; await w.o.do('receipt.approve', { id: rc, baseRev: 1 });
  const d = await w.scan(doc([L('וודקה 700 מ"ל', 2, 600, { code: 'V 12', unit: 'ארגז' }), L('ג׳ין 700', 6, 62)], { refs: ['881'] })); eq(d.lines.map(l => [l.qty, l.price, l.how, l.over, l.got]), [[24, 5000, 'code', 0, 24], [6, 6200, 'name', 1200, 6]]); eq([d.ok, d.supplierId, d.companyId, d.venueId, d.deliveries.sure], [true, w.supplier, w.company, w.venue, true]); assert(/12\.00|12/.test(txt(d)));
  const { id } = await w.save(d), r = await w.o.do('invoice.auto', { id, baseRev: 1 }); eq([r.match, r.claims], ['done', 1200]); const i = await w.o.get(id); eq([i.data.match, i.data.dispute, i.data.scanned, i.data.file], ['done', 1200, true, d.files[0]]);
  eq((await w.o.q('scans', { kind: 'invoice' })).list, []); eq((await w.o.try('invoice.save', { scanId: d.id, companyId: w.company, supplierId: w.supplier, number: 'zz', date: DAY, lines: d.lines })).error.code, 'scan-done');
  const again = await w.scan(doc([L('x', 1, 5)], { number: d.number })); assert(/כבר רשומה/.test(txt(again)));
});
test('billed more than received is shown before anything is saved, and the match waits for a person', async () => {
  const w = await setup(), v = await w.product({ name: 'וודקה 700' }, { casePrice: 5000 }); await w.receive(v.item, { delivered: 10, ok: 10 }); const d = await w.scan(doc([L('וודקה 700', 12, 50)])); eq([d.lines[0].got, d.lines[0].short, d.deliveries.sure], [10, 2, true]); assert(/לא התקבלה/.test(txt(d))); const { id } = await w.save(d); eq((await w.o.do('invoice.auto', { id, baseRev: 1 })).match, 'partial'); eq((await w.o.get(id)).data.dispute, null);
});
test('two deliveries that could fit are never matched by guess', async () => {
  const w = await setup(), v = await w.product({ name: 'וודקה 700' }, { casePrice: 5000 }); await w.receive(v.item, { delivered: 10, ok: 10 }); await w.receive(v.item, { delivered: 10, ok: 10 }); const d = await w.scan(doc([L('וודקה 700', 10, 50)])); eq(d.deliveries.sure, false); const { id } = await w.save(d); eq(await w.o.do('invoice.auto', { id, baseRev: 1 }).then(r => r.match), 'open'); eq((await w.o.get(id)).rev, 1);
});
test('a correction is remembered: supplier by tax id, product and pack size by the printed text', async () => {
  const w = await setup(), v = await w.product({ name: 'וודקה 700' }, { caseUnits: 12, casePrice: null }), one = () => doc([L('ABS BLUE', 2, 600)], { supplierName: 'North Imports', supplierTaxId: '514-000-011' }); const d = await w.scan(one()); eq([d.supplierId, d.lines[0].productId], [null, null]); await w.save(d, { supplierId: w.supplier, lines: [{ ...d.lines[0], productId: v.product, qty: 24, price: 5000 }] });
  const e = await w.scan(one()); eq([e.supplierId, e.supplierHow, e.lines[0].how, e.lines[0].qty, e.lines[0].price], [w.supplier, 'learned', 'learned', 24, 5000]); assert(![...(await w.o.all()).values()].some(r => /^doc(Tax|Memory)$/.test(r.type)), 'the memory stays on the server');
});
test('awkward cents: the saved total equals the printed total', async () => {
  const w = await setup(), v = await w.product({ name: 'טוניק' }, { caseUnits: 24, casePrice: 8350 }); const d = await w.scan(doc([L('טוניק', 1, 83.5, { unit: 'ארגז' })])); eq([d.lines[0].qty, d.lines[0].price, d.lines[0].total, d.ok], [24, 348, 8350, true]); const { id, gross } = await w.save(d); eq(gross, d.gross); eq((await w.o.get(id)).data.net, 8350); void v;
  const bad = await w.scan(doc([L('טוניק', 1, 83.5, { unit: 'ארגז' })], { gross: 200 })); eq(bad.ok, false); eq((await w.o.try('invoice.save', { scanId: bad.id, companyId: w.company, supplierId: w.supplier, number: '1', date: DAY, lines: bad.lines, vat: bad.vat, gross: bad.gross })).error.code, 'total');
});
test('warnings that save money or trouble', async () => {
  const w = await setup(); await w.product({ name: 'וודקה 700' }, { casePrice: 5000 }); const co = await w.o.get(w.company); await w.o.do('company.save', { id: w.company, baseRev: co.rev, name: 'Co', taxId: '515555555' }); const s = await w.o.get(w.supplier); await w.o.do('supplier.save', { ...s.data, id: s.id, baseRev: s.rev, taxId: '511111111' });
  const t = async x => txt(await w.scan(doc([L('וודקה 700', 200, 50)], { date: '2026-07-01', ...x }))); assert(/מספר הקצאה/.test(await t())); assert(!/מספר הקצאה/.test(await t({ allocNo: '123456789' }))); assert(/לא אחת החברות/.test(await t({ buyerTaxId: '519999999' }))); assert(/שונה מזה שרשום/.test(await t({ supplierTaxId: '512222222' }))); assert(/מע״מ במסמך/.test(await t({ vat: 1700, gross: 11700 }))); assert(/זיכוי/.test(await t({ docType: 'credit' })));
  const d = await w.scan(doc([L('וודקה 700', 2, 50), L('החזרה', -1, 50)], { gross: 59, vat: 9 })); eq([d.lines.length, d.discount, d.ok], [1, 5000, true]);
});
test('a delivery note fills the receiving form, without prices for people who may not see them', async () => {
  const w = await setup(), v = await w.product({ name: 'וודקה 700' }, { caseUnits: 6, casePrice: 30000 }), g = await w.product({ name: 'ג׳ין 700' }, { casePrice: 6000 }), ord = (await w.o.do('order.save', { venueId: w.venue, supplierId: w.supplier, delivery: DAY, lines: [{ itemId: v.item, cases: 2 }, { itemId: g.item, cases: 3 }] })).id; await w.o.do('order.approve', { id: ord, baseRev: 1 }); await w.o.do('order.sent', { id: ord, how: 'phone', baseRev: 2 });
  const rc = await w.member('receiver'), d = await w.scan(doc([L('וודקה 700', 2, 300, { unit: 'ארגז' })], { docType: 'delivery', number: '55' }), { c: rc, kind: 'receipt' }); eq([d.orderId, d.lines[0].itemId, d.lines[0].docQty, 'docPrice' in d.lines[0]], [ord, v.item, 12, false]); assert(!/50|300/.test(JSON.stringify(d.flags).replace(/scn_\w+/g, ''))); assert(/ג׳ין 700: הוזמנו 3, ולא מופיע/.test(txt(d)));
  assert(!(await w.scan(doc([L('וודקה 700', 2, null, { unit: 'ארגז' })], { docType: 'delivery', number: '56', net: null, vat: null, gross: null }), { c: rc, kind: 'receipt' })).lines[0].unclear, 'a note without prices is normal');
  const { id } = await rc.do('receipt.save', { scanId: d.id, venueId: w.venue, zone: w.zone, supplierId: w.supplier, orderId: ord, date: DAY, docNumber: '55', lines: [{ ...d.lines[0], delivered: 12, ok: 12 }] }); eq((await w.o.get(id)).data.file, d.files[0]); eq((await rc.raw('POST', '/api/scan', { biz: w.o.biz, kind: 'invoice', files: [await w.file(rc)] })).status, 403); assert(/כבר נקלטה/.test(txt(await w.scan(doc([L('וודקה 700', 2, 300)], { docType: 'delivery', number: '55' }), { kind: 'receipt' }))));
});
test('the same photo is paid for once, the monthly limit holds, and failures are explained', async () => {
  const w = await setup(), same = { data: Buffer.from('same').toString('base64') }; await w.scan(doc([L('a', 1, 5)]), { files: [await w.file(w.o, same)] }); await w.scan(null, { files: [await w.file(w.o, same)] }); eq(w.reads, 1); let q = await w.o.q('scans', { kind: 'invoice' }); eq([q.list.length, q.month.n, q.month.usd, q.on], [2, 1, 6, true]);
  await w.o.do('scan.drop', { id: q.list[0].id }); eq((await w.o.q('scans', { kind: 'invoice' })).list.length, 1); eq((await w.scan(new Error('boom'))).error.code, 'scan-down'); w.e.scanLimit = 2; eq((await w.scan(doc([]))).error.code, 'scan-limit'); w.e.reader = null; eq((await w.scan(doc([]))).error.code, 'scan-off');
});
test('who sees a photo: its owner and the unlimited office, nobody else', async () => {
  const w = await setup(); await w.product(); const a = await w.member('accounting'), all = await w.member('accounting', { venues: [] }); const d = await w.scan(doc([L('a', 1, 5)])); const st = async c => [(await c.raw('GET', `/api/q/scan?biz=${w.o.biz}&id=${d.id}`)).status, (await c.raw('GET', `/api/files/${d.files[0]}?biz=${w.o.biz}`)).status]; eq(await st(a), [404, 404]); eq(await st(all), [200, 200]); eq(await st(await w.member('bartender')), [404, 404]);
  eq((await a.raw('POST', '/api/scan', { biz: w.o.biz, files: d.files })).status, 404); await w.save(d, { supplierId: w.supplier, lines: d.lines }, all); eq((await w.o.raw('GET', `/api/files/${d.files[0]}?biz=${w.o.biz}`)).status, 200);
});
test('odd answers from the reader cannot break the form', async () => {
  const w = await setup(); for (const x of [null, [], 'x', { lines: 'x' }, { lines: [null, 5, {}], gross: 'x', date: '2026-99-99' }, { lines: [{ name: '<img src=x>'.repeat(99), qty: 1e300, price: -5, total: Infinity }], number: {}, refs: [1, null] }]) { const d = await w.scan(x); assert(d.id && Array.isArray(d.lines), JSON.stringify(d).slice(0, 200)); }
});
test('the real client: one request with the page, the fixed answer shape, and clear errors', async () => {
  const seen = []; let mode = 'ok'; const srv = http.createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; seen.push({ h: q.headers, url: q.url, b: JSON.parse(b) }); const out = (s, o) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); }, msg = (stop, t) => out(200, { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...(t ? [{ type: 'text', text: t }] : [])], stop_reason: stop, usage: { input_tokens: 10, output_tokens: 5 } }); if (mode === 'key') return out(401, { type: 'error', error: { type: 'authentication_error', message: 'no' } }); if (mode === 'down') return out(500, {}); if (mode === 'schema' && seen.length === 1) return msg('schema_enforcement_failed', '{"a":'); if (mode === 'refusal') return msg('refusal'); msg('end_turn', '{"number":"7"}'); });
  await new Promise(r => srv.listen(0, r)); srv.unref(); const rd = docReader({ key: 'k', model: 'm', baseURL: 'http://127.0.0.1:' + srv.address().port, maxRetries: 0 }), go = async m => { mode = m; seen.length = 0; const err = console.error; console.error = () => {}; try { return await rd([{ mime: 'image/jpeg', data: 'QQ==' }, { mime: 'application/pdf', data: 'QQ==' }]); } catch (e) { return e.code; } finally { console.error = err; } };
  eq(await go('ok'), { data: { number: '7' }, use: { in: 10, out: 5 } }); eq(seen[0].b.messages[0].content.map(c => c.type), ['image', 'document', 'text']); eq([seen[0].h.authorization, seen[0].b.output_config.format.type], ['Bearer k', 'json_schema']); eq((await go('schema')).use, { in: 20, out: 10 }); eq([await go('key'), await go('down'), await go('refusal')], ['scan-key', 'scan-down', 'scan-failed']); srv.close(); eq(docReader({ key: '', model: 'm' }), null);
});
