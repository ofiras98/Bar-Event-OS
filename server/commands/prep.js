// Bar preparation: which goods should be in the bar, menus for private and business events, and change or goods requests.
import { need, uid } from '../tx.js';
import { str, int, venueOf } from './org.js';
import { sum, strengthOf, addDays, PACKS, NOTES, recipeUse, menuPlan, recipeCost } from '../../public/shared/calc.js';

const load = d => (d.audience || 0) * (d.factor || 1);
const factorOf = (biz, e) => strengthOf(biz.data, e.data.strength).factor;

// The list that fits best: same kind of bar first, then same kind of activity. A list made for something else never wins.
export function pickList(lists, bar, activity) {
  const score = l => { const d = l.data; if ((d.barKind && d.barKind !== bar.data.kind) || (d.activity && d.activity !== activity)) return -1; return (d.barKind ? 2 : 0) + (d.activity ? 1 : 0); };
  return lists.filter(l => l.data.status === 'on' && score(l) >= 0).sort((a, b) => score(b) - score(a))[0] || null;
}
// Suggested quantity: the average of earlier events in the same bar when there are at least two, otherwise the list.
export async function goodsFor(tx, e, bar, listId) {
  const biz = await tx.get(tx.biz), factor = factorOf(biz, e), lists = await tx.list('stockList', { venue: e.venue }), list = listId ? lists.find(l => l.id === listId) : pickList(lists, bar, e.data.activity);
  need(!listId || list, 'רשימת הסחורה לא נמצאה'); const products = new Map((await tx.list('product', { venue: e.venue })).filter(p => p.data.status === 'on').map(p => [p.id, p]));
  const past = (await tx.list('barOpen', { venue: e.venue, since: addDays(e.data.date, -365) })).filter(o => o.data.barId === bar.id && o.parent !== e.id && o.data.status === 'approved' && (o.data.activity || 'show') === e.data.activity && (o.data.date || '') < e.data.date).slice(-8);
  const now = load({ audience: e.data.audience, factor }), avg = new Map();
  for (const o of past) for (const i of o.data.items) for (const l of i.kind === 'goods' ? i.lines : []) { const was = load({ audience: o.data.audience, factor: o.data.factor }), v = was && now ? (l.target / was) * now : l.target; if (!avg.has(l.productId)) avg.set(l.productId, []); avg.get(l.productId).push(v); }
  const ids = list ? list.data.lines.map(l => l.productId) : [...avg.keys()], lines = [];
  for (const id of ids) {
    const p = products.get(id); if (!p) continue; const a = avg.get(id) || [], base = list?.data.lines.find(l => l.productId === id)?.qty ?? 0, scale = (list?.data.guests && e.data.audience ? e.data.audience / list.data.guests : 1) * factor;
    const target = Math.ceil(a.length >= 2 ? sum(a) / a.length - 1e-9 : base * scale - 1e-9);
    lines.push({ id: uid('gl'), productId: id, title: p.data.name, unit: p.data.unit, target, suggested: target, from: a.length >= 2 ? a.length : 0, have: null, fill: null, over: null, done: false });
  }
  return { listId: list?.id || null, lines };
}
const COINS = [100, 500, 1000];
// One request may hold goods, change or both. The value of coins comes from the cup and sleeve sizes of the venue.
export async function requestLines(tx, p, venue) {
  const goods = [], change = [];
  for (const g of p.goods || []) {
    const pr = await tx.must(g.productId, 'product', 'המוצר'); need(pr.venue === venue.id, 'המוצר לא שייך ללוקיישן'); const qty = int(g.qty, `כמות של ${pr.data.name}`, { min: 1 }), by = g.by === 'case' ? 'case' : 'unit', size = by === 'case' ? pr.data.packUnits || 1 : 1;
    goods.push({ productId: pr.id, name: pr.data.name, unit: pr.data.unit, qty, by, size, units: qty * size });
  }
  for (const c of p.change || []) {
    const [d, by] = String(c.what || '').split(':'), denom = Number(d), qty = int(c.qty, 'כמות הפריטה', { min: 1 }); let value;
    if (by === 'note') { need(NOTES.includes(denom), 'שטר לא מוכר'); value = denom; }
    else { need(COINS.includes(denom) && ['cup', 'roll'].includes(by), 'מטבע לא מוכר'); const k = (venue.data.packs || []).find(x => x.denom === denom && (x.kind || 'cup') === by) || PACKS.find(x => x.denom === denom && x.kind === by); value = k.denom * k.units; }
    change.push({ denom, by, qty, each: value, value: value * qty });
  }
  return { goods, change, total: sum(change, c => c.value) };
}
const BY = { note: ['שטר', 'שטרות'], cup: ['כוס', 'כוסות'], roll: ['שרוול', 'שרוולים'] };
export const requestText = r => [...r.change.map(c => `₪${c.denom / 100}: ${c.qty} ${BY[c.by][c.qty === 1 ? 0 : 1]}`), ...r.goods.map(g => `${g.name}: ${g.qty} ${g.by === 'case' ? (g.qty === 1 ? 'מארז' : 'מארזים') : g.unit}`)].join(' · ');

// What a chosen menu means for one event: income, cost and quantities to prepare.
export async function menuOutlook(tx, e, a) {
  const m = e.data.menuId && (await tx.get(e.data.menuId)); if (!m || !e.data.audience) return null;
  const biz = await tx.get(tx.biz), products = new Map((await tx.list('product', { venue: e.venue })).map(p => [p.id, p])), lines = [];
  for (const l of m.data.lines) {
    const r = await tx.get(l.recipeId); if (!r) continue; const cs = r.data.lines.map(x => ({ ...x, unitCost: products.get(x.productId)?.data.stdCost }));
    lines.push({ recipeId: r.id, name: r.data.name, share: l.share, price: r.data.price, cost: cs.some(x => x.unitCost == null) ? null : recipeCost(cs, r.data.yield, r.data.packaging), parts: r.data.lines.map(x => ({ productId: x.productId, qty: Math.round(recipeUse(x) / (r.data.yield || 1)) })) });
  }
  const plan = menuPlan({ lines, guests: e.data.audience, perGuest: e.data.perGuest || m.data.perGuest, factor: strengthOf(biz.data, e.data.strength).factor }), byGuest = m.data.pricing === 'guest', revenue = byGuest ? e.data.audience * (e.data.menuPrice ?? m.data.price) : plan.sales, money = a.has('price.view') || a.has('fin.view') || a.has('customer.view');
  return { menu: m.data.name, pricing: m.data.pricing, perGuest: e.data.perGuest || m.data.perGuest, servings: plan.servings, rows: plan.rows.map(r => ({ recipeId: r.recipeId, name: r.name, servings: r.servings, ...(money ? { sales: byGuest ? null : r.sales } : {}) })), need: Object.entries(plan.need).map(([productId, q]) => ({ productId, name: products.get(productId)?.data.name, unit: products.get(productId)?.data.unit, qty: q, packUnits: products.get(productId)?.data.packUnits || 1 })), ...(money ? { revenue } : {}), ...(a.has('price.view') ? { cost: plan.cost } : {}) };
}
export const prep = {
  async 'stockList.save'(tx, p, a) {
    const old = p.id ? await tx.must(p.id, 'stockList', 'רשימת הסחורה') : null; if (old) tx.expect(old, p.baseRev); const v = await venueOf(tx, old ? old.venue : p.venueId); if (!a.has('structure')) a.require('bar.approve', { venue: v.id }); need(str(p.name), 'צריך לתת שם לרשימה');
    const lines = []; for (const l of p.lines || []) { if (!l.productId) continue; const pr = await tx.must(l.productId, 'product', 'המוצר'); need(pr.venue === v.id, 'המוצר לא שייך ללוקיישן'); need(!lines.some(x => x.productId === pr.id), `${pr.data.name} מופיע פעמיים ברשימה`); lines.push({ productId: pr.id, qty: int(l.qty || 0, `כמות של ${pr.data.name}`) }); } need(lines.length, 'צריך לפחות מוצר אחד ברשימה');
    const id = old?.id || uid('gls'); tx.put('stockList', id, { name: str(p.name, 80), activity: str(p.activity, 30) || null, barKind: str(p.barKind, 40) || null, guests: p.guests ? int(p.guests, 'כמות קהל') : null, lines, status: p.status === 'off' ? 'off' : 'on' }, { venue: v.id, company: v.company, prev: old }); return { id };
  },
  async 'menu.save'(tx, p, a) {
    const old = p.id ? await tx.must(p.id, 'menu', 'התפריט') : null; if (old) tx.expect(old, p.baseRev); const v = await venueOf(tx, old ? old.venue : p.venueId); a.require('catalog', { venue: v.id }); need(str(p.name), 'צריך לתת שם לתפריט');
    const lines = []; for (const l of p.lines || []) { if (!l.recipeId) continue; const r = await tx.must(l.recipeId, 'recipe', 'המשקה'); need(r.venue === v.id, 'המשקה לא שייך ללוקיישן'); lines.push({ recipeId: r.id, share: int(l.share ?? 1, 'חלק מהמכירות') }); } need(sum(lines, l => l.share) > 0, 'צריך לפחות משקה אחד עם חלק מעל אפס');
    const perGuest = Number(p.perGuest); need(perGuest > 0 && perGuest <= 50, 'צריך למלא כמה משקאות שותה אורח'); const pricing = p.pricing === 'guest' ? 'guest' : 'drink';
    const id = old?.id || uid('mnu'); tx.put('menu', id, { name: str(p.name, 80), pricing, price: pricing === 'guest' ? int(p.price, 'מחיר לאורח', { min: 1 }) : 0, perGuest, lines, status: p.status === 'off' ? 'off' : 'on' }, { venue: v.id, company: v.company, prev: old }); return { id };
  },
};
