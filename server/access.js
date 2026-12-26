// Who may do what, and what each member is allowed to see. Unknown record types are never returned.
import { SENSITIVE } from '../public/shared/perms.js';
import { Err } from './tx.js';
export const today = (tz, d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Jerusalem' }).format(d);

export class Access {
  constructor({ member, role, business, mfa }) {
    this.member = member; this.m = member.data; this.business = business; this.mfa = mfa; this.id = member.id;
    this.owner = this.m.role === 'role_owner';
    this.set = new Set([...(role?.data.perms || []), ...(this.m.extra || [])]);
    for (const p of this.m.deny || []) this.set.delete(p);
    this.today = today(business.data.tz);
  }
  active() { return this.m.status === 'active' && (!this.m.from || this.m.from <= this.today) && (!this.m.to || this.m.to >= this.today); }
  venueOk(v) { return !v || !this.m.venues?.length || this.m.venues.includes(v); }
  barOk(b) { return !b || !this.m.bars?.length || this.m.bars.includes(b); }
  has(p, venue) { return (this.set.has('*') || this.set.has(p)) && this.venueOk(venue); }
  any(ps, venue) { return ps.some(p => this.has(p, venue)); }
  require(p, { venue, bar, amount } = {}) {
    if (!this.has(p, venue) || !this.barOk(bar)) throw new Err('denied', 'אין לך הרשאה לפעולה הזו', 403, { perm: p });
    if (SENSITIVE.includes(p) && this.business.data.require2fa && !this.mfa) throw new Err('mfa', 'הפעולה דורשת כניסה עם אימות דו־שלבי', 403);
    if (amount != null && this.m.limit != null && !this.owner && amount > this.m.limit) throw new Err('limit', 'הסכום מעל סף האישור שלך', 403, { limit: this.m.limit });
  }
}
export function memberCan(member, role, business, perm, venue) { const a = new Access({ member, role, business, mfa: true }); return a.active() && a.has(perm, venue); }

const omit = (d, ...ks) => { const o = { ...d }; for (const k of ks) delete o[k]; return o; };
const lines = (d, k, ...ks) => ({ ...d, [k]: (d[k] || []).map(l => omit(l, ...ks)) });
const money = a => a.has('price.view');
const V = {
  business: (a, d) => (a.owner ? d : omit(d, 'backup')), company: () => true, venue: (a, d, r) => a.venueOk(r.id), bar: () => true, zone: () => true,
  role: a => a.has('members') || undefined,
  member: (a, d, r) => (a.has('members') || r.id === a.id ? true : !d.venues?.length || !a.m.venues?.length || d.venues.some(v => a.m.venues.includes(v)) ? { name: d.name, role: d.role, status: d.status, venues: d.venues } : null),
  template: a => a.any(['event.view', 'structure']),
  event: (a, d, r) => (d.visibility === 'private' ? r.created_by === a.id : a.has('event.view') && (a.any(['pay.view', 'fin.view', 'event.edit']) ? true : omit(d, 'specialTerms'))),
  privateNote: (a, d, r) => r.created_by === a.id, pref: (a, d, r) => r.created_by === a.id,
  barOpen: (a, d) => a.any(['bar.fill', 'bar.approve', 'event.approve']) && a.barOk(d.barId),
  request: (a, d) => a.any(['req.create', 'req.handle']) && a.barOk(d.barId),
  staffPlan: (a, d) => a.any(['event.edit', 'pay.view']) && (a.has('pay.view') ? true : lines(d, 'lines', 'rate')),
  job: (a, d) => a.any(['event.edit', 'pay.view', 'structure']) && (a.has('pay.view') ? true : omit(d, 'rate')),
  stockList: a => a.any(['bar.approve', 'event.run', 'structure']), menu: a => a.any(['event.edit', 'event.run', 'catalog', 'customer.view']),
  shift: (a, d) => (a.has('pay.view') ? true : a.has('event.approve') ? omit(d, 'cost') : null),
  cashSession: (a, d) => (a.any(['cash.manage', 'cash.sign', 'cash.verify', 'fin.view']) ? true : a.has('cash.count') ? { ...omit(d, 'closing', 'history', 'payouts', 'transfers', 'gaps', 'opening'), blind: true } : null),
  zreport: a => a.any(['cash.manage', 'cash.sign', 'cash.verify', 'fin.view']),
  cashCount: (a, d, r) => a.any(['cash.manage', 'cash.sign', 'cash.verify']) || (a.has('cash.count') && r.updated_by === a.id),
  centralCount: (a, d, r) => a.any(['cash.manage', 'cash.sign', 'cash.verify']) || (a.has('cash.count') && r.updated_by === a.id),
  product: (a, d) => a.any(['stock.view', 'stock.count', 'stock.manage', 'catalog', 'buy.edit', 'receive', 'price.view', 'bar.fill', 'req.create', 'invoice.view']) && (money(a) ? true : omit(d, 'stdCost')),
  supplier: a => a.any(['buy.edit', 'buy.approve', 'receive', 'catalog', 'invoice.view', 'equip.manage']),
  supplierItem: (a, d) => a.any(['buy.edit', 'buy.approve', 'receive', 'catalog', 'invoice.view']) && (money(a) ? true : omit(d, 'casePrice', 'benefit', 'invoiceDiscount', 'discountAmount', 'steps', 'history')),
  order: (a, d) => a.any(['buy.edit', 'buy.approve', 'receive', 'invoice.view']) && (money(a) ? true : omit(lines(d, 'lines', 'casePrice', 'net'), 'total', 'freight')),
  receipt: (a, d) => a.any(['receive', 'receive.approve', 'buy.edit', 'invoice.view']) && (money(a) ? true : omit(lines(d, 'lines', 'docPrice', 'agreed', 'benefit'), 'docTotal')),
  invoice: a => a.has('invoice.view'), claim: a => a.has('invoice.view'), credit: a => a.has('invoice.view'), benefit: a => a.has('invoice.view'),
  wish: a => a.any(['buy.edit', 'receive', 'stock.count', 'req.create']), settlement: a => a.has('invoice.view'), depositCount: a => a.any(['invoice.view', 'stock.manage']),
  depositMove: a => a.any(['invoice.view', 'stock.manage']),
  payment: (a, d) => (d.dir === 'in' ? a.any(['customer.view', 'fin.view']) : a.any(['invoice.view', 'fin.view'])),
  stockCount: a => a.any(['stock.view', 'stock.count', 'stock.manage']),
  stockLine: (a, d, r) => a.has('stock.manage') || (a.has('stock.count') && r.updated_by === a.id && omit(d, 'expected', 'diff')),
  transfer: a => a.any(['stock.view', 'stock.manage', 'receive']),
  recipe: a => a.any(['catalog', 'price.view']),
  customer: a => a.has('customer.view'), deal: a => a.has('customer.view'),
  expense: a => a.has('fin.view'), monthClose: a => a.has('fin.view'), adjustment: a => a.has('fin.view'),
  task: (a, d, r) => {
    const mine = [d.assignee, d.approver, ...(d.partners || []), r.created_by].includes(a.id);
    if (d.group === 'pay') return mine || a.has('pay.view');
    if (d.group === 'notes') return mine || a.has('notes.view');
    return mine || a.any(['task.view', 'task.manage']);
  },
  asset: (a, d) => a.any(['equip.report', 'equip.manage']) && (a.any(['price.view', 'equip.manage']) ? true : omit(d, 'price')),
  fault: (a, d) => a.any(['equip.report', 'equip.manage']) && (a.any(['price.view', 'equip.manage']) ? true : omit(d, 'cost')),
  equipCount: (a, d, r) => a.has('equip.manage') || r.created_by === a.id,
  summary: a => a.any(['event.run', 'event.approve']),
  thread: (a, d) => a.has('comm') && (!d.confidential || a.has('pay.view') || d.owner === a.id),
  message: a => a.has('comm'),
  agentSet: (a, d) => (a.any(['policy', 'comm']) ? true : { on: d.on }), agentAction: (a, d) => a.owner || d.by === a.id || d.for === a.id, integration: a => a.has('integrations'), importJob: a => a.any(['integrations', 'catalog']),
  sales: a => a.any(['fin.view', 'cash.manage']), histCount: a => a.any(['fin.view', 'cash.manage']),
};
export function view(a, r) {
  const f = V[r.type];
  if (!f || (r.venue && !a.venueOk(r.venue))) return null;
  const v = f(a, r.data, r);
  return !v ? null : v === true ? r.data : v;
}
