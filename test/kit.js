import { handle } from '../server/app.js';
import { nodeDb } from '../server/db.js';
import { DENOMS, addDays } from '../public/shared/calc.js';
import { today } from '../server/access.js';
export const DAY = today('Asia/Jerusalem');
let n = 0;
// ORC_URL=http://localhost:8787 runs the same tests over HTTP against a running server or Worker (test environments only).
const type_ = b => b?.type;
export async function env(latency = 0) { const m = new Map(); return { db: await nodeDb(':memory:', { latency }), store: { put: async (k, v) => m.set(k, v), get: async k => m.get(k) }, blobs: m, backupKey: 'test-key', emptyDb: () => nodeDb(':memory:') }; }
export class Client {
  constructor(e) { this.e = e; }
  async raw(method, path, body) { const U = process.env.ORC_URL; if (U && body?.email) body = { ...body, email: (this.e.tag ||= Math.random().toString(36).slice(2, 9)) + body.email }; if (U && type_(body) === 'member.save') body = { ...body, payload: { ...body.payload, email: this.e.tag + body.payload.email } }; const r = await (U ? fetch : q => handle(q, this.e))(new Request((U || 'http://t') + path, { method, headers: { cookie: this.cookie || '', 'x-orchestra': '1', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })); const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0]; const ct = r.headers.get('content-type'); return { status: r.status, body: ct?.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer()) }; }
  async signup(email, name = email) { const r = await this.raw('POST', '/api/auth/signup', { email, name, password: 'correct-horse-9' }); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return this; }
  async try(type, payload, requestId = 'r' + ++n) { const r = await this.raw('POST', '/api/cmd', { requestId, businessId: this.biz, type, payload }); return r.status === 200 ? r.body : { error: r.body.error, status: r.status }; }
  async do(type, payload, rid) { const r = await this.try(type, payload, rid); if (r.error) throw new Error(`${type}: ${r.error.code} ${r.error.message} ${JSON.stringify(r.error.details || '')}`); return r; }
  async q(name, p = {}) { const r = await this.raw('GET', `/api/q/${name}?` + new URLSearchParams({ biz: this.biz, ...p })); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body; }
  async all() { const m = new Map(); let since = 0; for (;;) { const r = (await this.raw('GET', `/api/sync?biz=${this.biz}&since=${since}`)).body; if (r.error) throw new Error(r.error.message); this.me = r.me; this.notes = r.notes; for (const x of r.records) m.set(x.id, x); since = r.seq; if (!r.more) return m; } }
  async get(id) { return (await this.all()).get(id); }
  async rev(id) { return (await this.get(id)).rev; }
}
export const count = (o = {}, packs = {}) => ({ singles: { ...Object.fromEntries(DENOMS.map(d => [d, 0])), ...o }, packs: { cup1000: 0, cup500: 0, cup100: 0, roll1000: 0, roll500: 0, roll100: 0, ...packs } });
export async function world({ latency = 0, stations = 2, bars = 1, method = 'station' } = {}) {
  const e = await env(latency), o = await new Client(e).signup('owner@t.co', 'Owner'); o.biz = (await o.raw('POST', '/api/business', { name: 'Biz' })).body.id;
  const company = (await o.do('company.save', { name: 'Co' })).id, venue = (await o.do('venue.save', { name: 'V1', companyId: company, cashMethod: method, floatPer: { 1000: 10 }, floatTarget: 20 })).id, barIds = [];
  for (let i = 0; i < bars; i++) barIds.push((await o.do('bar.save', { venueId: venue, name: 'Bar ' + i, min: 2, stations: Array.from({ length: stations }, (_, k) => ({ name: 'POS ' + k, terminal: `T${i}-${k}` })), checklist: [{ title: 'Ice' }] })).id);
  const zone = [...(await o.all()).values()].find(r => r.type === 'zone' && r.parent === venue).id;
  const w = { e, o, company, venue, bars: barIds, zone };
  w.member = async (role, extra = {}) => { const email = `m${++n}@t.co`, { id } = await o.do('member.save', { name: 'M' + n, email, role: 'role_' + role, venues: [venue], ...extra }); const c = await new Client(e).signup(email); c.biz = o.biz; await c.raw('POST', '/api/claim', { biz: o.biz }); await o.do('member.status', { id, status: 'active', baseRev: await o.rev(id) }); c.id = id; return c; };
  w.event = async (p = {}) => (await o.do('event.create', { name: 'Show', venueId: venue, date: DAY, status: 'approved', activity: 'show', audience: 500, bars: barIds.map((b, i) => ({ barId: b, alloc: i ? 0 : 500 })), ...p })).id;
  w.product = async (p = {}, item = {}, ven = venue) => { const product = (await o.do('product.save', { venueId: ven, name: 'P' + ++n, unit: 'בקבוק', stdCost: 1000, ...p })).id; w.supplier ||= (await o.do('supplier.save', { name: 'Sup' })).id; return { product, item: (await o.do('item.save', { productId: product, supplierId: w.supplier, sku: 'S' + n, caseUnits: 1, casePrice: 1000, ...item })).id }; };
  w.order = async (item, cases, p = {}) => { const id = (await o.do('order.save', { venueId: venue, supplierId: w.supplier, delivery: DAY, lines: [{ itemId: item, cases }], ...p })).id; await o.do('order.approve', { id, baseRev: 1 }); await o.do('order.sent', { id, how: 'phone', baseRev: 2 }); return id; };
  w.receive = async (item, l, orderId, p = {}) => { const ord = orderId && (await o.get(orderId)); const id = (await o.do('receipt.save', { venueId: venue, zone, supplierId: w.supplier, date: DAY, orderId, noOrderReason: orderId ? '' : 'test', lines: [{ itemId: item, orderLineId: ord?.data.lines[0].id, ...l }], ...p })).id; await o.do('receipt.approve', { id, baseRev: 1 }); return id; };
  return w;
}
export { addDays };
