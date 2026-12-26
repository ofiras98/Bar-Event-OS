import test from 'node:test';
import assert from 'node:assert/strict';
import { world, DAY } from './kit.js';
import { docCheck, unitCost } from '../public/shared/calc.js';
const eq = assert.deepEqual, code = r => r.error?.code;
async function setup() { const w = await world(), p = await w.product({ name: 'Gin' }, { caseUnits: 6, casePrice: 60000, invoiceDiscount: 10 }); await w.receive(p.item, { ok: 10 }); const at = async () => (await w.o.q('stock', { venue: w.venue })).rows.find(r => r.product === p.product && r.zone === w.zone); const back = async (lines, x = {}) => (await w.o.do('receipt.save', { venueId: w.venue, zone: w.zone, supplierId: w.supplier, date: DAY, docType: 'return', noOrderReason: 'return', lines, ...x })).id; return { ...w, p, at, back }; }
const claims = async w => [...(await w.o.all()).values()].filter(r => r.type === 'claim' && r.data.kind === 'return');

test('goods typed with a minus leave the stock and open one claim at our price', async () => {
  const w = await setup(), id = await w.back([{ itemId: w.p.item, ok: 4 }, { itemId: w.p.item, ok: -3 }], { docType: 'delivery' }); await w.o.do('receipt.approve', { id, baseRev: 1 });
  const moves = await w.e.db.all("SELECT kind, sum(qty) q FROM moves WHERE product=? GROUP BY kind ORDER BY kind", [w.p.product]); eq(moves[1].q / moves[0].q, -3 / 14);
  const [c] = await claims(w); eq([c.data.amount, c.data.status], [3 * 9000, 'open']);
  const big = await w.back([{ itemId: w.p.item, ok: -50 }]); eq(code(await w.o.try('receipt.approve', { id: big, baseRev: 1 })), 'stock');
  eq((await w.o.try('receipt.save', { venueId: w.venue, zone: w.zone, supplierId: w.supplier, date: DAY, noOrderReason: 'x', lines: [{ itemId: w.p.item, ok: -1, held: 1 }] })).status, 422);
});
test('a return never fills the order, even on a line that belongs to it', async () => {
  const w = await setup(), ord = (await w.o.do('order.save', { venueId: w.venue, supplierId: w.supplier, delivery: DAY, lines: [{ itemId: w.p.item, cases: 1 }] })).id; await w.o.do('order.approve', { id: ord, baseRev: 1 }); await w.o.do('order.sent', { id: ord, how: 'x', baseRev: 2 });
  await w.receive(w.p.item, { ok: -2 }, ord); const o = (await w.o.get(ord)).data; eq([o.lines[0].received, o.status], [0, 'partial']);
});
test('a credit for a return that is already recorded does not take the stock down twice', async () => {
  const w = await setup(), id = await w.back([{ itemId: w.p.item, ok: -2 }]); await w.o.do('receipt.approve', { id, baseRev: 1 }); const [c] = await claims(w), n = async () => (await w.e.db.all('SELECT sum(qty) q FROM moves WHERE product=?', [w.p.product]))[0].q, before = await n();
  const cr = (await w.o.do('credit.save', { companyId: w.company, supplierId: w.supplier, number: 'C1', date: DAY, kind: 'return', amount: 18000, returnId: c.id })).id; eq(await n(), before);
  await w.o.do('claim.step', { id: c.id, status: 'approved', baseRev: 1 }); const inv = (await w.o.do('invoice.save', { companyId: w.company, supplierId: w.supplier, number: '9', date: DAY, lines: [{ venueId: w.venue, label: 'x', qty: 1, price: 50000 }] })).id;
  await w.o.do('credit.allocate', { id: cr, targetId: c.id, invoiceId: inv, amount: 18000 }); eq([(await w.o.get(c.id)).data.status, (await w.o.get(inv)).data.credited], ['settled', 18000]);
});
test('an invoice that already subtracts the returned goods closes the claim, and only once', async () => {
  const w = await setup(), id = await w.back([{ itemId: w.p.item, ok: -2 }]); await w.o.do('receipt.approve', { id, baseRev: 1 }); const line = (await w.o.get(id)).data.lines[0].id;
  const mk = async num => (await w.o.do('invoice.save', { companyId: w.company, supplierId: w.supplier, number: num, date: DAY, lines: [{ venueId: w.venue, productId: w.p.product, qty: 10, price: 9000 }, { venueId: w.venue, productId: w.p.product, qty: -2, price: 8000 }] })).id;
  const inv = await mk('1'), i = (await w.o.get(inv)).data; eq(i.net, 74000); await w.o.do('invoice.match', { id: inv, baseRev: 1, matches: [{ lineId: i.lines[1].id, receiptId: id, receiptLineId: line, qty: 2 }] }); eq((await claims(w))[0].data.status, 'settled');
  await w.o.do('invoice.finish', { id: inv, baseRev: 2 }); const under = [...(await w.o.all()).values()].filter(r => r.type === 'claim' && r.data.kind === 'price'); eq(under.map(c => c.data.amount), [2000]);
  const b = await mk('2'), j = (await w.o.get(b)).data; eq(code(await w.o.try('invoice.match', { id: b, baseRev: 1, matches: [{ lineId: j.lines[1].id, receiptId: id, receiptLineId: line, qty: 2 }] })), 'over');
});
test('the total on the paper is kept, compared with our prices, and hidden from whoever may not see prices', async () => {
  const w = await setup(), rc = await w.member('receiver'), id = (await rc.do('receipt.save', { venueId: w.venue, zone: w.zone, supplierId: w.supplier, date: DAY, noOrderReason: 'x', docTotal: 12000, docVat: 'net', lines: [{ itemId: w.p.item, ok: 1 }] })).id;
  eq((await rc.get(id)).data.docTotal, undefined); await rc.do('receipt.save', { id, baseRev: 1, zone: w.zone, date: DAY, noOrderReason: 'x', docTotal: null, docVat: 'gross', lines: [{ itemId: w.p.item, ok: 1 }] }); const d = (await w.o.get(id)).data; eq([d.docTotal, d.docVat], [12000, false]);
  eq(unitCost({ casePrice: 60000, caseUnits: 6, invoiceDiscount: 10 }), 9000); const c = docCheck([{ qty: 10, price: 9000, doc: 9500 }, { qty: -2, price: 9000 }], { total: 84960, vat: 18 }); eq([c.ours, c.gross, c.typed, c.diff, c.ok], [72000, 84960, 77000, 0, true]); eq(docCheck([{ qty: 10, price: 9000 }], { total: 100000, withVat: false, vat: 18 }).ok, false);
});
