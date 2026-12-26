// Regressions from the full QA round: hostile input, allocation numbers and the sales-against-count comparison.
import test from 'node:test'; import assert from 'node:assert/strict'; import { world, DAY, addDays } from './kit.js'; import { allocMissing } from '../public/shared/calc.js';
const eq = assert.deepEqual, b64 = s => Buffer.from(s).toString('base64');
test('broken input is refused politely, never as a server fault', async () => {
  const w = await world(), st = async (type, p) => (await w.o.try(type, p)).status;
  for (const p of [{ venueId: {} }, { venueId: [1] }, { stations: 'xyz' }, { stations: [null] }, { venueId: w.venue, name: 'B', stations: '2026-02-31' }]) { const s = await st('bar.save', p); assert(s >= 400 && s < 500, JSON.stringify(p) + s); }
  for (const q of ['pnl?from=x&to=y', 'plan?venue=' + w.venue + '&until=2026-13-40', 'plan?venue=' + w.venue + '&until=' + DAY + '&supplier=no&demand={', 'ledger', 'stock', 'range?after=1e999']) { const [n, s = ''] = q.split('?'), r = await w.o.raw('GET', `/api/q/${n}?biz=${w.o.biz}&${s}`); assert(r.status < 500, q + r.status); }
});
test('working hours stay within a real shift', async () => { const w = await world(), e = await w.event(); for (const hours of [-5, 60]) eq((await w.o.try('staff.save', { eventId: e, lines: [{ role: 'x', qty: 1, hours }] })).status, 422); });
test('a person limited to one venue gets the monthly discounts of that venue only', async () => {
  const w = await world(), v2 = (await w.o.do('venue.save', { name: 'V2', companyId: w.company, cashMethod: 'shop' })).id, { item } = await w.product({}, { benefit: 100 }, v2); const o = (await w.o.do('order.save', { venueId: v2, supplierId: w.supplier, delivery: DAY, needBy: DAY, lines: [{ itemId: item, cases: 2 }] })).id; await w.o.do('order.approve', { id: o, baseRev: 1 });
  const ac = await w.member('accounting'); eq((await w.o.q('benefits', { month: DAY.slice(0, 7) })).length, 1); eq((await ac.q('benefits', { month: DAY.slice(0, 7) })).length, 0); eq((await ac.raw('GET', `/api/q/settlement?biz=${ac.biz}&company=${w.company}&supplier=${w.supplier}&month=${DAY.slice(0, 7)}`)).status, 422);
});
test('a large tax invoice without an allocation number is flagged until the number arrives', async () => {
  const f = (date, net, x = {}) => allocMissing({ kind: 'invoice', date, net, vat: 1, ...x }); eq([f('2026-06-01', 500000), f('2026-06-01', 500001), f('2026-05-31', 900000), f('2026-05-31', 1000001), f('2023-01-01', 9e9), f('2026-07-01', 9e9, { vat: 0 }), f('2026-07-01', 9e9, { kind: 'proforma' }), f('2026-07-01', 9e9, { allocNo: '123456789' })], [false, true, false, true, false, false, false, false]);
  const w = await world(); await w.product(); const base = { companyId: w.company, supplierId: w.supplier, number: '9', date: '2026-06-10', lines: [{ venueId: w.venue, label: 'x', qty: 1, price: 600000 }] }; eq((await w.o.try('invoice.save', { ...base, allocNo: '12a' })).status, 422); const id = (await w.o.do('invoice.save', base)).id; assert(allocMissing((await w.o.get(id)).data));
  await w.o.do('invoice.finish', { id, baseRev: 1 }); await w.o.do('invoice.alloc', { id, baseRev: 2, allocNo: '123-456 789' }); const d = (await w.o.get(id)).data; eq([d.allocNo, d.match, allocMissing(d)], ['123456789', 'done', false]); const c = await w.member('counter'); eq((await c.try('invoice.alloc', { id, baseRev: 3, allocNo: '123456789' })).error.code, 'denied');
});
test('sales against the count: poured, explained and unexplained', async () => {
  const w = await world(), { product } = await w.product({ containerMl: 700, stdCost: 7000 }), d0 = addDays(DAY, -3), ev = await w.event({ date: addDays(DAY, -2) }), cnt = async (date, units) => { const id = (await w.o.do('count.open', { venueId: w.venue, date, kind: 'full', zones: [w.zone] })).id; await w.o.do('count.line', { countId: id, zone: w.zone, productId: product, units, note: 'x' }); await w.o.do('count.approve', { id, baseRev: 1, note: 'x', acceptAll: true }); return id; };
  await cnt(d0, 20); await w.o.do('recipe.save', { venueId: w.venue, name: 'Shot', price: 3000, yield: 1, packaging: 0, lines: [{ productId: product, ml: 70 }] }); const load = async csv => { const f = (await w.o.raw('POST', '/api/files?biz=' + w.o.biz, { name: 's.csv', mime: 'text/csv', data: b64(csv) })).body.id; return w.o.do('rows.load', { kind: 'sales', eventId: ev, fileId: f }); };
  await load('מוצר,כמות,סכום\nShot,50,1500\nWater,3,30'); await w.o.do('stock.write', { zone: w.zone, productId: product, kind: 'waste', qty: 1, reason: 'נשבר', date: addDays(DAY, -2) }); const c = await cnt(addDays(DAY, -1), 12);
  const recipe = [...(await w.o.all()).values()].find(r => r.type === 'recipe'); await w.o.do('recipe.save', { id: recipe.id, baseRev: recipe.rev, venueId: w.venue, name: 'Shot', price: 3000, yield: 1, packaging: 0, lines: [{ productId: product, ml: 350 }] }); // a later recipe must not rewrite past sales
  const g = await w.o.q('gaps', { id: c }), r = g.rows[0]; eq(r.linked, true); eq([r.expected, r.actual, r.logged, r.gap, r.value], [5e6, 7e6, 1e6, 2e6, 14000]); eq(g.noRecipe, [{ name: 'Water', qty: 3 }]);
  const cm = await w.member('counter'); eq((await cm.raw('GET', `/api/q/gaps?biz=${cm.biz}&id=${c}`)).body.error.code, 'denied');
});
test('the page preloads every module it needs, so a slow phone waits once and not once per file', async () => {
  const { readFileSync } = await import('node:fs'), path = await import('node:path'), root = new URL('../public', import.meta.url).pathname, need = new Set();
  (function walk(p) { if (need.has(p)) return; need.add(p); for (const [, m] of readFileSync(root + p, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export) [^;'\n]*from '([^']+)'/g)) walk(m.startsWith('/') ? m : path.posix.normalize(path.posix.join(path.posix.dirname(p), m))); })('/js/app.js'); need.delete('/js/app.js');
  eq([...readFileSync(root + '/index.html', 'utf8').matchAll(/modulepreload" href="([^"]+)"/g)].map(m => m[1]).sort(), [...need].sort());
});
