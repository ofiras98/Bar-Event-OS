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
// A percentage agreement is always worked out on both bases. `basis` picks the one that is charged.
export function percentBoth(rule, sales, vat) {
  const net = exVat(sales, vat), gross = { sales, amount: expenseFor(rule, { sales }) }, before = { sales: net, amount: expenseFor(rule, { sales: net }) };
  return { percent: rule.percent, basis: rule.basis === 'net' ? 'net' : 'gross', gross, net: before };
}
export const dealCharge = ({ payers, price, extras = [] }) => payers * price + sum(extras, x => Math.round(x.qty * x.price));
export const ils = (ag, dec) => (ag == null ? '—' : (ag < 0 ? '\u2212' : '') + '₪' + (Math.abs(ag) / 100).toLocaleString('en-US', { minimumFractionDigits: dec ?? (ag % 100 ? 2 : 0), maximumFractionDigits: 2 }));
export const qty = q => (q == null ? '—' : (Math.round((q / Q) * 1000) / 1000).toLocaleString('en-US'));
