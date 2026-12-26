// Pure business arithmetic. Money is integer agorot. Quantities are integer micro-units (Q = one base unit).
export const Q = 1_000_000;
export const DENOMS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100];
export const toAg = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100));
export const toQ = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * Q));
export const sum = (a, f = x => x) => a.reduce((t, x) => t + (f(x) || 0), 0);
export const mulQ = (qty, price) => Math.round((qty / Q) * price);

// ---- staffing and opening ----
export const staffFor = (guests, ratio, min = 0) => Math.max(ratio > 0 ? Math.ceil(guests / ratio) : 0, min || 0);
export const reserve = (n, pct) => Math.ceil((n * (pct || 0)) / 100);
// How busy an event is expected to be. Each business can change the numbers in its policy.
export const STRENGTH = { calm: { label: 'רגוע', ratio: 130, factor: 0.8 }, normal: { label: 'רגיל', ratio: 100, factor: 1 }, strong: { label: 'חזק', ratio: 80, factor: 1.25 } };
export const strengthOf = (business, k) => { const b = STRENGTH[k] || STRENGTH.normal, o = business?.strength?.[STRENGTH[k] ? k : 'normal'] || {}; return { ...b, ratio: o.ratio || b.ratio, factor: o.factor || b.factor }; };
// The total is rounded once, for the whole event, and then divided. Each bar keeps its minimum or the number set by hand.
export function splitStaff(total, bars) {
  const out = bars.map(b => b.fixed ?? (b.min || 0)), open = bars.map((_, i) => i).filter(i => bars[i].fixed == null);
  const same = open.every(i => bars[i].weight > 0), w = i => (same ? bars[i].weight : 1);
  for (let left = total - sum(out); left > 0 && open.length; left--) {
    let best = open[0];
    for (const i of open) if (w(i) / (2 * out[i] + 1) > w(best) / (2 * out[best] + 1)) best = i;
    out[best]++;
  }
  return out;
}
// ---- bar readiness ----
export const WEIGHTS = { 1: 'רגילה', 3: 'חשובה', 5: 'קריטית' };
export const lineReady = l => l.have != null && (l.done || l.fill === 0);
const lineProgress = l => (lineReady(l) ? 1 : l.have != null && l.target > 0 ? Math.min(0.9, l.have / l.target) : 0);
export function itemProgress(i) {
  let v;
  if (i.kind === 'goods') v = i.lines.length ? sum(i.lines, lineProgress) / i.lines.length : 0;
  else if (i.kind === 'stock') v = lineProgress(i);
  else if (i.done) v = 1;
  else { const s = (i.sub || []).filter(x => typeof x === 'object'); v = s.length ? sum(s, x => (x.done ? 1 : 0)) / s.length : 0; }
  return i.photo && !i.file ? Math.min(v, 0.9) : v;
}
export const itemReady = i => itemProgress(i) >= 1;
// Weighted percentage. It reaches 100 only when everything is really done.
export function readiness(items) {
  const all = sum(items, i => i.weight || 1); if (!all) return 0;
  const p = (sum(items, i => (i.weight || 1) * itemProgress(i)) / all) * 100;
  return items.every(itemReady) ? 100 : Math.min(99, Math.floor(p));
}
// ---- expected consumption of a drinks menu ----
// lines: [{share, price, cost, parts: [{productId, qty}]}], qty is micro-units for one serving
export function menuPlan({ lines, guests, perGuest, factor = 1 }) {
  const shares = sum(lines, l => l.share), need = {}, servings = guests * perGuest * factor;
  const rows = lines.map(l => {
    const n = shares ? (servings * l.share) / shares : 0;
    for (const p of l.parts) need[p.productId] = (need[p.productId] || 0) + n * p.qty;
    return { ...l, servings: Math.round(n), sales: Math.round(n * (l.price || 0)), cost: l.cost == null ? null : Math.round(n * l.cost) };
  });
  return { rows, servings: Math.round(servings), sales: sum(rows, r => r.sales), cost: rows.some(r => r.cost == null) ? null : sum(rows, r => r.cost), need: Object.fromEntries(Object.entries(need).map(([k, v]) => [k, Math.round(v)])) };
}
export function refill(target, have) {
  if (have === '' || have == null || target == null) return { fill: null, over: null };
  return { fill: Math.max(0, target - have), over: Math.max(0, have - target) };
}
export function shiftSpan(date, start, end) {
  const next = !!(start && end && end <= start);
  return { next, endDate: next ? addDays(date, 1) : date };
}
export function addDays(d, n) {
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
export const monthOf = d => (d || '').slice(0, 7);
export function addMonths(m, n) {
  const [y, mo] = m.split('-').map(Number);
  const x = new Date(Date.UTC(y, mo - 1 + n, 1));
  return x.toISOString().slice(0, 7);
}
export const weekday = d => new Date(d + 'T12:00:00Z').getUTCDay();

// ---- cash ----
// tipDeducted: the source already subtracted the credit tip from the cash line.
export function zTotals(z) {
  const cashSales = z.netCash + (z.tipDeducted === false ? 0 : z.creditTip);
  return { cashSales, revenue: cashSales + z.credit, creditTip: z.creditTip, credit: z.credit, netCash: cashSales - z.creditTip };
}
// Coins are counted loose, in cups and in bank sleeves. The value differs by coin.
export const PACKS = [
  { id: 'cup1000', denom: 1000, units: 20, label: 'כוס ₪10', kind: 'cup' }, { id: 'cup500', denom: 500, units: 30, label: 'כוס ₪5', kind: 'cup' }, { id: 'cup100', denom: 100, units: 50, label: 'כוס ₪1', kind: 'cup' },
  { id: 'roll1000', denom: 1000, units: 25, label: 'שרוול ₪10', kind: 'roll' }, { id: 'roll500', denom: 500, units: 25, label: 'שרוול ₪5', kind: 'roll' }, { id: 'roll100', denom: 100, units: 50, label: 'שרוול ₪1', kind: 'roll' },
];
export const NOTES = [2000, 5000, 10000];
// packs: [{id, denom, units}] ; count: {singles:{denom:n|null}, packs:{id:n|null}}
export function countTotal(count, packs = [], denoms = DENOMS) {
  let total = 0, missing = 0;
  const units = {};
  for (const d of denoms) {
    const n = count?.singles?.[d];
    if (n == null || n === '') { missing++; continue; }
    total += d * Number(n);
    units[d] = (units[d] || 0) + Number(n);
  }
  for (const p of packs) {
    const n = count?.packs?.[p.id];
    if (n == null || n === '') { missing++; continue; }
    total += p.denom * p.units * Number(n);
    units[p.denom] = (units[p.denom] || 0) + p.units * Number(n);
  }
  return { total, missing, complete: missing === 0, units };
}
// Central count decides. Drawer differences left inside the cash are separated from the tip.
// Envelopes hold whole shekels: under 50 agorot rounds down, 50 and over rounds up. The sources keep their exact value.
export const wholeIls = ag => Math.sign(ag) * Math.round(Math.abs(ag) / 100) * 100 || 0;
// A negative tip balance is recorded as it is. The deposit stays full, the tip envelope is never below zero, and the float carries the rest.
export function centralSplit({ central, netCash, creditTip, tipPaid = 0, opening, gapInside = 0 }) {
  const tipDue = creditTip - tipPaid, exact = central - netCash - tipDue - opening - gapInside;
  const deposit = wholeIls(netCash), tips = wholeIls(tipDue + exact);
  return { deposit, creditTipDue: wholeIls(tipDue), cashTip: wholeIls(exact), tips, tipEnvelope: Math.max(0, tips), float: opening + Math.min(0, tips), unresolved: wholeIls(gapInside), rounding: Math.round(netCash + tipDue + exact - deposit - tips), sourceDeposit: netCash, sourceTips: tipDue + exact };
}
// Exact bounded change, preferring large notes.
export function compose(amount, avail, order = DENOMS) {
  const ds = order.filter(d => (avail[d] || 0) > 0);
  const dead = new Set();
  let steps = 0;
  const go = (i, rest) => {
    if (rest === 0) return {};
    if (i >= ds.length || ++steps > 200000) return null;
    const key = i + ':' + rest;
    if (dead.has(key)) return null;
    for (let n = Math.min(avail[ds[i]], Math.floor(rest / ds[i])); n >= 0; n--) {
      const r = go(i + 1, rest - n * ds[i]);
      if (r) return n ? { [ds[i]]: n, ...r } : r;
    }
    dead.add(key);
    return null;
  };
  return go(0, amount);
}
export function envelopes(units, deposit, tips) {
  const minus = (a, b) => Object.fromEntries(Object.entries(a).map(([d, n]) => [d, n - (b[d] || 0)]));
  const dep = compose(deposit, units);
  if (dep) {
    const left = minus(units, dep), tip = compose(tips, left);
    if (tip) return { deposit: dep, tips: tip, float: minus(left, tip) };
  }
  const tip = compose(tips, units);
  if (tip) {
    const left = minus(units, tip), d2 = compose(deposit, left);
    if (d2) return { deposit: d2, tips: tip, float: minus(left, d2) };
  }
  return null;
}
export function floatsReady(units, perRegister, target) {
  const need = Object.entries(perRegister).filter(([, n]) => n > 0);
  if (!need.length || !target) return { ready: 0, missing: [], missingValue: 0 };
  let ready = Infinity;
  const missing = [];
  for (const [d, n] of need) {
    const have = units[d] || 0;
    ready = Math.min(ready, Math.floor(have / n));
    const short = n * target - have;
    if (short > 0) missing.push({ denom: Number(d), units: short, value: short * Number(d) });
  }
  return { ready, missing, missingValue: sum(missing, m => m.value) };
}

// ---- purchasing ----
export function recommend({ demand, safety = 0, available, quarantine = 0, incoming = 0, caseUnits, multiple = 1, minCases = 0 }) {
  const raw = demand + safety - available - incoming;
  const need = Math.max(0, raw);
  const held = Math.min(need, Math.max(0, quarantine));
  const net = need - held;
  if (net <= 0) return { need, held, cases: 0, units: 0, surplus: 0 };
  let cases = Math.ceil(net / caseUnits);
  cases = Math.max(cases, minCases || 0);
  const m = multiple > 0 ? multiple : 1;
  cases = Math.ceil(cases / m) * m;
  return { need, held, cases, units: cases * caseUnits, surplus: cases * caseUnits - net };
}
export function lineClaims({ billed, price, matched, agreed }) {
  const missing = Math.max(0, billed - matched);
  const qtyClaim = mulQ(missing, price);
  const priceClaim = agreed == null ? 0 : Math.max(0, mulQ(matched, price - agreed));
  return { missing, qtyClaim, priceClaim, total: qtyClaim + priceClaim };
}
export const normDoc = s => String(s ?? '').normalize('NFKC').replace(/[^0-9A-Za-z\u0590-\u05ff]/g, '').replace(/^0+(?=.)/, '').toUpperCase();

// ---- tax authority allocation number ----
// A tax invoice above the threshold (before VAT) needs an allocation number, or the buyer cannot deduct its VAT.
export const ALLOC_FROM = [['2026-06-01', 500000], ['2026-01-01', 1000000], ['2025-01-01', 2000000], ['2024-05-05', 2500000]];
export function allocMissing(d) {
  if (!d || d.kind === 'proforma' || !(d.vat > 0) || d.allocNo) return false;
  const t = ALLOC_FROM.find(([from]) => d.date >= from); return !!t && d.net > t[1];
}
// ---- stock ----
export function countedQty({ packs = 0, packUnits = 1, units = 0, openMl = 0, containerMl = 0, openFraction = 0 }) {
  const open = openMl ? (containerMl > 0 ? openMl / containerMl : NaN) : openFraction;
  return Math.round((packs * packUnits + units + open) * Q);
}
// Waste is applied once: ml taken from the bottle = served / (1 - waste).
export function recipeUse(line) {
  const served = line.ml != null ? line.ml / line.containerMl : line.units;
  return Math.round((served / (1 - (line.wastePct || 0) / 100)) * Q);
}
export const recipeCost = (lines, yieldN = 1, packaging = 0) =>
  Math.round(sum(lines, l => mulQ(recipeUse(l), l.unitCost)) / (yieldN || 1)) + (packaging || 0);
export function depositState(moves) {
  const inn = moves.filter(m => m.qty > 0), out = moves.filter(m => m.qty < 0);
  const received = sum(inn, m => mulQ(m.qty, m.unitValue)), returned = -sum(out, m => mulQ(m.qty, m.unitValue));
  const credited = sum(moves, m => m.credit);
  return { units: sum(moves, m => m.qty), onSite: received - returned, returned, credited, due: returned - credited };
}

// ---- supplier terms ----
// One discount rule per item: a percentage, a sum per case, or both (the percentage first).
export const netCase = i => (i.casePrice == null ? null : i.casePrice * (1 - (i.invoiceDiscount || 0) / 100) - (i.discountAmount || 0));
export const netUnit = i => (i.casePrice == null ? null : Math.round(netCase(i) / i.caseUnits));
// Steps: [{from, amount}] for units from that number. marginal pays each part by its own step, retro pays everything by the step that was reached.
export function benefitSteps(units, base, steps = [], mode = null) {
  const s = [{ from: 1, amount: base }, ...steps].sort((a, b) => a.from - b.from); if (s.length === 1) return Math.round(units * base);
  if (!mode) return null;
  if (mode === 'retro') return Math.round(units * s.filter(x => x.from <= Math.max(1, units)).at(-1).amount);
  return Math.round(sum(s.map((x, i) => Math.max(0, Math.min(units, (s[i + 1]?.from ?? Infinity) - 1) - (x.from - 1)) * x.amount)));
}
// Our exact price for one unit: from the order when there is one, otherwise from the supplier's agreement. Only the discount that is on the document, never the monthly one.
export const unitCost = (item, ol) => { const v = ol && (ol.net ?? ol.casePrice) != null ? (ol.net ?? ol.casePrice * (1 - (item?.invoiceDiscount || 0) / 100)) / ol.caseUnits : item?.casePrice != null ? netCase(item) / item.caseUnits : null; return Number.isFinite(v) ? v : null; };
// What a delivery should cost by our prices, against the total printed on the paper. lines: [{qty, price, doc}], returns are negative.
export function docCheck(lines, { total = null, withVat = true, vat = 0 } = {}) {
  const known = lines.filter(l => l.qty && (l.price ?? l.doc) != null), at = k => sum(known, l => Math.round(l.qty * (l[k] ?? l.price ?? l.doc))), ours = at('price'), typed = at('doc'), all = incVat(ours, vat), diff = total == null ? null : total - (withVat ? all : ours);
  return { ours, vat: all - ours, gross: all, typed, typedGross: incVat(typed, vat), unpriced: lines.filter(l => l.qty && (l.price ?? l.doc) == null).length, diff, ok: diff == null ? null : Math.abs(diff) <= Math.max(100, sum(known, l => Math.abs(l.qty)) / 2) };
}
// Offers for the same product, compared for one needed quantity. The cost before benefits decides, the benefit is shown apart.
export function compareOffers(units, offers) {
  return offers.map(o => {
    const r = recommend({ demand: units, safety: 0, available: 0, caseUnits: o.caseUnits, multiple: o.multiple || 1, minCases: o.minCases || 0 }), goods = Math.round(r.cases * netCase(o)), freight = o.freight || 0, benefit = Math.round((o.benefitBy === 'case' ? r.cases : r.units) * (o.benefit || 0)), before = goods + freight;
    return { ...o, cases: r.cases, units: r.units, goods, freight, benefit, before, after: before - benefit, perUnit: Math.round((before - benefit) / r.units), deposit: r.cases * (o.deposit || 0), belowMin: !!o.minOrder && goods < o.minOrder };
  }).sort((a, b) => a.before - b.before);
}

// ---- finance ----
export const exVat = (gross, pct) => Math.round(gross / (1 + pct / 100));
export const incVat = (net, pct) => Math.round(net * (1 + pct / 100));
export function expenseFor(rule, { sales = 0, payers = 0, showsInMonth = 1 }) {
  if (rule.method === 'event') return rule.amount;
  if (rule.method === 'percent') return Math.round((sales * rule.percent) / 100);
  if (rule.method === 'guest') return rule.amount * payers;
  if (rule.method === 'monthly') return showsInMonth ? Math.round(rule.amount / showsInMonth) : rule.amount;
  return 0;
}
// A setup purchase is divided by years, and inside each year by the number of events in every season month.
// events: {'YYYY-MM': n}. expected: planned events in a season, so the cost of one event stays steady while the calendar fills up.
export function capitalMonth({ amount, years = 1, months = [], from, expected = 0 }, month, events) {
  const y0 = Number((from || month).slice(0, 4)), y = Number(month.slice(0, 4)), n = y - y0, season = (months.length ? [...months] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map(Number).sort((a, b) => a - b);
  const start = Number((from || `${y0}-01`).slice(5, 7)), list = season.filter(m => n > 0 || m >= start), use = list.length ? list : season, m = Number(month.slice(5, 7));
  if (n < 0 || n >= years || !use.includes(m)) return 0;
  const part = (k, of, v) => Math.round((v * (k + 1)) / of) - Math.round((v * k) / of), year = part(n, years, amount), ev = use.map(k => events[`${y}-${String(k).padStart(2, '0')}`] || 0), total = Math.max(sum(ev), expected || 0), at = use.indexOf(m);
  if (!sum(ev) && !expected) return part(at, use.length, year);
  const upto = k => Math.round((year * sum(ev.slice(0, k))) / total);
  return at === use.length - 1 ? year - upto(at) : upto(at + 1) - upto(at);
}
// A percentage agreement is always worked out on both bases. `basis` picks the one that is charged.
export function percentBoth(rule, sales, vat) {
  const net = exVat(sales, vat), gross = { sales, amount: expenseFor(rule, { sales }) }, before = { sales: net, amount: expenseFor(rule, { sales: net }) };
  return { percent: rule.percent, basis: rule.basis === 'net' ? 'net' : 'gross', gross, net: before };
}
export const dealCharge = ({ payers, price, extras = [] }) => payers * price + sum(extras, x => Math.round(x.qty * x.price));
export const ils = (ag, dec) => (ag == null ? '—' : (ag < 0 ? '\u2212' : '') + '₪' + (Math.abs(ag) / 100).toLocaleString('en-US', { minimumFractionDigits: dec ?? (ag % 100 ? 2 : 0), maximumFractionDigits: 2 }));
export const qty = q => (q == null ? '—' : (Math.round((q / Q) * 1000) / 1000).toLocaleString('en-US'));
