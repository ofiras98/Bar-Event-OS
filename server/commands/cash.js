import { need, fail, uid } from '../tx.js';
import { str, int } from './org.js';
import { assertMonthOpen } from './events.js';
import { zTotals, countTotal, centralSplit, wholeIls, envelopes, sum, normDoc, DENOMS } from '../../public/shared/calc.js';
import { ils, addDays } from '../../public/shared/calc.js';

async function open(tx, id) { const s = await tx.must(id, 'cashSession', 'ספירת הקופה'); need(s.data.status === 'open', 'הספירה כבר חתומה. תיקון נעשה בפתיחה מחדש מאושרת.', 'sealed'); return s; }
const cleanCount = (c, packs) => {
  const n = v => (v === '' || v == null ? null : int(v, 'כמות בספירה'));
  return { singles: Object.fromEntries(DENOMS.map(d => [d, n(c?.singles?.[d])])), packs: Object.fromEntries(packs.map(k => [k.id, n(c?.packs?.[k.id])])) };
};
// station: every register has its own Z. shop: one Z joins several registers, and each register (part) is still counted by itself.
export function unitsOf(bars, method) {
  const units = [], stations = [];
  for (const b of bars) {
    if (method === 'shop') {
      const regs = b.data.stations.length ? b.data.stations : [{ id: b.id, name: b.data.name }];
      for (const s of regs) {
        const key = s.shop ? 'shop_' + normDoc(s.shop) : b.id, uidv = 'u_' + key;
        let u = units.find(x => x.id === uidv);
        if (!u) {
          u = { id: uidv, barId: b.id, name: s.shop ? `חנות ${s.shop}` : b.data.name, parts: [] }; units.push(u);
          stations.push({ id: 'shop_' + key, barId: b.id, unitId: uidv, name: s.shop ? `חנות ${s.shop}` : 'חנות ' + b.data.name, terminal: s.terminal || '', state: 'active' });
        }
        u.parts.push({ id: s.id, barId: b.id, name: s.shop ? `${b.data.name} · ${s.name}` : s.name, state: 'active' });
      }
      continue;
    }
    for (const s of b.data.stations) {
      const uidv = 'u_' + (s.drawer ? b.id + '_' + s.drawer : s.id);
      if (!units.some(u => u.id === uidv)) units.push({ id: uidv, barId: b.id, name: s.drawer ? `${b.data.name} · מגירה ${s.drawer}` : `${b.data.name} · ${s.name}` });
      stations.push({ id: s.id, barId: b.id, unitId: uidv, name: s.name, terminal: s.terminal, state: 'active' });
    }
  }
  return { units, stations };
}
export const activeParts = u => (u.parts?.length ? u.parts.filter(x => x.state !== 'idle') : [{ id: null, barId: u.barId, name: u.name }]);
// All the counts of one unit together. Missing counts are listed by register.
function unitCount(u, counts, packs) {
  const units = {}; let total = 0, missing = 0; const none = [];
  for (const part of activeParts(u)) {
    const c = counts.find(x => x.data.unitId === u.id && (x.data.part || null) === part.id); if (!c) { none.push(part.id ? `${u.name} · ${part.name}` : u.name); continue; }
    const t = countTotal(c.data.count, packs); total += t.total; missing += t.missing; for (const [d, n] of Object.entries(t.units)) units[d] = (units[d] || 0) + n;
  }
  return { total, missing, none, units, complete: !missing && !none.length };
}
// The one calculation used by the screen preview, the signature and the reports.
export function closingOf(session, zs, counts, central, business) {
  const d = session.data, issues = [], warn = [], auto = d.tipMode === 'auto';
  const act = d.stations.filter(s => s.state === 'active'), units = d.units.filter(u => act.some(s => s.unitId === u.id));
  for (const s of d.stations) if (s.state === 'idle' && !s.reason) issues.push(`חסרה סיבה לעמדה ${s.name} שלא עבדה`);
  const live = zs.filter(z => !z.data.void);
  for (const s of act) if (!live.some(z => z.data.stations.includes(s.id))) issues.push(`חסר זד לעמדה ${s.name}`);
  for (const z of live) { if (z.data.alert && !z.data.explain) issues.push(`זד ${z.data.numbers.join(', ')}: ${z.data.alert}`); if (z.data.stations.length > 1 && !z.data.allocated) warn.push(`זד ${z.data.numbers.join(', ')} שמור כקבוצה עד אישור הקצאה`); }
  const rows = live.map(z => ({ id: z.id, barId: z.data.barId, stations: z.data.stations, numbers: z.data.numbers, ...zTotals(z.data) }));
  const t = { netCash: sum(rows, r => r.netCash), cashSales: sum(rows, r => r.cashSales), credit: sum(rows, r => r.credit), creditTip: sum(rows, r => r.creditTip), revenue: sum(rows, r => r.revenue) };
  const drawers = units.map(u => {
    const ct = unitCount(u, counts, d.packs);
    const st = act.filter(s => s.unitId === u.id).map(s => s.id), own = rows.filter(r => r.stations.every(s => st.includes(s)));
    const shared = rows.some(r => r.stations.some(s => st.includes(s)) && !r.stations.every(s => st.includes(s)));
    const move = sum(d.transfers || [], x => (x.to === u.id ? x.amount : 0) - (x.from === u.id ? x.amount : 0)), paid = sum(d.payouts || [], x => (x.unitId === u.id ? x.amount : 0));
    const opening = d.opening?.[u.id] || 0, expected = shared || !own.length ? null : sum(own, r => r.cashSales) + opening + move - paid;
    const exactDiff = ct.complete && expected != null ? ct.total - expected : null, diff = exactDiff == null ? null : wholeIls(exactDiff), g = d.gaps?.[u.id];
    for (const x of ct.none) issues.push(`חסרה ספירה: ${x}`); if (ct.missing) issues.push(`הספירה לא הושלמה: ${u.name} (${ct.missing} ערכים ריקים)`);
    if ((auto ? diff < 0 : diff) && !g?.note) issues.push(`פער של ${ils(diff)} ב${u.name} ללא הסבר`);
    return { ...u, opening, expected, counted: ct.complete ? ct.total : null, units: ct.units, sum: ct.total, diff, exactDiff, handling: g?.handling || 'inside', note: g?.note || '' };
  });
  const cen = central ? countTotal(central.data.count, d.packs) : null;
  if (!cen) issues.push('חסרה ספירה מרכזית'); else if (!cen.complete) issues.push(`הספירה המרכזית לא הושלמה (${cen.missing} ערכים ריקים)`);
  let split = null, env = null;
  if (cen?.complete) {
    split = centralSplit({ central: cen.total, netCash: t.netCash, creditTip: t.creditTip, tipPaid: sum(d.payouts || [], x => x.amount), opening: sum(drawers, u => u.opening), gapInside: auto ? 0 : sum(drawers, u => (u.handling === 'envelope' && u.diff > 0 ? 0 : u.exactDiff)) });
    if (split.cashTip < 0) warn.push(`טיפ מזומן שלילי נרשם: ${ils(split.cashTip)}`);
    if (split.deposit >= 0) { env = envelopes(cen.units, split.deposit, split.tipEnvelope); if (!env) issues.push('אי אפשר להרכיב את המעטפות מהשטרות שנספרו. צריך לפרוט.'); }
  }
  const bars = [...new Set(rows.map(r => r.barId))].map(b => { const x = rows.filter(r => r.barId === b); return { barId: b, cashSales: sum(x, r => r.cashSales), credit: sum(x, r => r.credit), revenue: sum(x, r => r.revenue), netCash: sum(x, r => r.netCash), creditTip: sum(x, r => r.creditTip) }; });
  const counted = {}; for (const u of drawers) for (const [k, n] of Object.entries(u.units)) counted[k] = (counted[k] || 0) + n;
  return { tipMode: auto ? 'auto' : 'separate', countedUnits: counted, countedTotal: sum(drawers, u => u.sum), ready: !issues.length, issues, warn, rows, bars, drawers, central: cen?.complete ? cen.total : null, centralUnits: cen?.units || null, ...t, split, envelopes: env };
}
export async function closing(tx, s) {
  const [zs, counts, central, biz] = [await tx.list('zreport', { parent: s.id }), await tx.list('cashCount', { parent: s.id }), await tx.get('cen_' + s.id), await tx.get(tx.biz)];
  return closingOf(s, zs, counts, central, biz);
}
export const cash = {
  async 'cash.open'(tx, p, a) {
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('cash.manage', { venue: e.venue }); need(e.data.status !== 'cancelled', 'האירוע בוטל');
    const v = await tx.must(e.venue, 'venue'), method = p.method || v.data.cashMethod; need(method !== 'none', 'באירוע ללא קופה החיוב מנוהל בעסקה ולא בזדים'); await assertMonthOpen(tx, e.company, e.data.date);
    const id = 'cash_' + e.id; need(!(await tx.get(id)), 'כבר נפתחה ספירה לאירוע הזה', 'duplicate');
    const ids = p.bars || e.data.bars.map(b => b.barId), bars = (await tx.list('bar', { parent: v.id })).filter(b => ids.includes(b.id)); need(bars.length, 'צריך לבחור ברים שעבדו');
    const { units, stations } = unitsOf(bars, method); need(stations.length, 'לברים שנבחרו לא הוגדרו עמדות');
    const each = sum(Object.entries(v.data.floatPer), ([d, n]) => d * n);
    tx.put('cashSession', id, { eventId: e.id, date: e.data.date, method, configRev: v.rev, tipMode: v.data.tipMode || 'separate', tipDeducted: v.data.tipDeducted, packs: v.data.packs, floatPer: v.data.floatPer, floatTarget: v.data.floatTarget, units, stations, opening: Object.fromEntries(units.map(u => [u.id, p.opening?.[u.id] ?? each * activeParts(u).length])), transfers: [], payouts: [], gaps: {}, status: 'open', history: [] }, { venue: v.id, company: v.company, parent: e.id });
    return { id };
  },
  async 'cash.setup'(tx, p, a) {
    const s = await open(tx, p.id); a.require('cash.manage', { venue: s.venue }); tx.expect(s, p.baseRev); const d = s.data, n = {};
    if (p.add) {
      const bar = await tx.must(p.add.barId, 'bar', 'הבר'); need(bar.venue === s.venue, 'הבר לא שייך ללוקיישן'); need(str(p.add.name), 'צריך שם עמדה');
      if (d.method === 'shop') { const u = d.units.find(x => x.id === p.add.unitId) || d.units.find(x => x.barId === bar.id); if (u) { n.units = d.units.map(x => (x.id === u.id ? { ...x, parts: [...(x.parts || []), { id: uid('st'), barId: bar.id, name: str(p.add.name, 60), state: 'active', added: { by: a.id, at: tx.now } }] } : x)); n.opening = { ...d.opening, [u.id]: (d.opening[u.id] || 0) + int(p.add.opening || 0, 'פריטת פתיחה') }; tx.set(s, n, { reason: str(p.reason) }); return; } }
      const id = uid('st'), unit = d.method === 'shop' ? d.units.find(u => u.barId === bar.id)?.id || 'u_' + bar.id : p.add.unitId || 'u_' + id;
      if (!d.units.some(u => u.id === unit)) { n.units = [...d.units, { id: unit, barId: bar.id, name: d.method === 'shop' ? bar.data.name : `${bar.data.name} · ${str(p.add.name)}` }]; n.opening = { ...d.opening, [unit]: int(p.add.opening || 0, 'פריטת פתיחה') }; }
      n.stations = [...d.stations, { id, barId: bar.id, unitId: unit, name: str(p.add.name, 60), terminal: str(p.add.terminal, 40), state: 'active', added: { by: a.id, at: tx.now } }];
    }
    if (p.station) { need(p.station.state === 'active' || str(p.station.reason), 'עמדה שלא עבדה דורשת סיבה'); if (p.station.state === 'idle') need(!(await tx.list('zreport', { parent: s.id })).some(z => !z.data.void && z.data.stations.includes(p.station.id)), 'כבר נרשם זד לעמדה הזו'); n.stations = d.stations.map(x => (x.id === p.station.id ? { ...x, state: p.station.state === 'idle' ? 'idle' : 'active', reason: str(p.station.reason) } : x)); }
    if (p.part) { need(p.part.state === 'active' || str(p.part.reason), 'קופה שלא עבדה דורשת סיבה'); const u = d.units.find(x => x.id === p.part.unitId); need(u?.parts?.some(x => x.id === p.part.id), 'הקופה לא נמצאה'); const idle = p.part.state === 'idle'; if (idle) need(activeParts(u).length > 1, 'זו הקופה האחרונה בחנות. אפשר לסמן את החנות כולה.'); if (idle) need(!(await tx.get(`cnt_${s.id}_${u.id}_${p.part.id}`)), 'הקופה הזו כבר נספרה'); n.units = d.units.map(x => (x.id === u.id ? { ...x, parts: x.parts.map(y => (y.id === p.part.id ? { ...y, state: idle ? 'idle' : 'active', reason: str(p.part.reason) } : y)) } : x)); }
    if (p.opening) n.opening = { ...d.opening, ...Object.fromEntries(Object.entries(p.opening).map(([k, v]) => [k, int(v, 'פריטת פתיחה')])) };
    if (p.transfer) { const amount = int(p.transfer.amount, 'סכום', { min: 1 }); need(p.transfer.from !== p.transfer.to && [p.transfer.from, p.transfer.to].every(u => d.units.some(x => x.id === u)), 'צריך מקור ויעד שונים'); n.transfers = [...d.transfers, { from: p.transfer.from, to: p.transfer.to, amount, by: a.id, at: tx.now }]; }
    if (p.payout) { need(str(p.payout.reference), 'תשלום טיפ מוקדם דורש אסמכתה'); n.payouts = [...d.payouts, { unitId: p.payout.unitId, amount: int(p.payout.amount, 'סכום', { min: 1 }), reference: str(p.payout.reference), by: a.id, at: tx.now }]; }
    if (p.gap) { need(str(p.gap.note), 'צריך להסביר את הפער'); n.gaps = { ...d.gaps, [p.gap.unitId]: { note: str(p.gap.note), handling: p.gap.handling === 'envelope' ? 'envelope' : 'inside', by: a.id, at: tx.now } }; }
    tx.set(s, n, { reason: str(p.reason) });
  },
  async 'z.save'(tx, p, a) {
    const s = await open(tx, p.sessionId); a.require('cash.manage', { venue: s.venue }); const old = p.id ? await tx.must(p.id, 'zreport', 'הזד') : null; if (old) { tx.expect(old, p.baseRev); need(old.parent === s.id, 'הזד שייך לספירה אחרת'); }
    const st = (p.stations || []).map(id => { const x = s.data.stations.find(y => y.id === id); need(x && x.state === 'active', 'העמדה אינה פעילה בספירה'); return x; }); need(st.length, 'צריך לבחור עמדה');
    const numbers = (Array.isArray(p.numbers) ? p.numbers : String(p.numbers || '').split(/[,\s]+/)).map(normDoc).filter(Boolean); need(numbers.length, 'צריך מספר זד');
    const terminal = normDoc(p.terminal || st[0].terminal || st[0].id), source = str(p.source, 30) || 'manual', keys = numbers.map(n => `z|${s.venue}|${terminal}|${n}|${s.data.date}`), id = old?.id || uid('z');
    if (old) for (const k of old.data.keys) if (!keys.includes(k)) tx.release(k, old.id);
    for (const k of keys) await tx.unique(k, id, 'הזד הזה כבר נרשם למסוף הזה באותו יום עסקי');
    for (const z of await tx.list('zreport', { parent: s.id })) if (z.id !== id && !z.data.void) need(!z.data.stations.some(x => p.stations.includes(x) && z.data.numbers.some(n => numbers.includes(n))), 'הזד כבר נרשם לעמדה הזו', 'duplicate');
    let alert = null; const prev = (await tx.list('zreport', { venue: s.venue, since: addDays(s.data.date, -45), until: s.data.date })).filter(z => z.id !== id && !z.data.void && z.data.terminal === terminal && z.data.date <= s.data.date).sort((x, y) => x.data.date.localeCompare(y.data.date) || x.data.last - y.data.last).at(-1);
    const nums = numbers.map(Number).filter(Number.isFinite), first = Math.min(...nums), last = Math.max(...nums);
    if (prev && nums.length && Number.isFinite(prev.data.last)) { if (first <= prev.data.last) alert = `המספר נמוך או שווה לזד הקודם (${prev.data.last}). איפוס?`; else if (first > prev.data.last + 1) alert = `דילוג מזד ${prev.data.last}`; }
    tx.put('zreport', id, { barId: st[0].barId, stations: p.stations, numbers, last: nums.length ? last : null, terminal, source, date: s.data.date, netCash: int(p.netCash, 'מזומן בזד', { min: -1e12 }), credit: int(p.credit, 'מכירות באשראי', { min: -1e12 }), creditTip: s.data.tipMode === 'auto' && p.creditTip == null ? 0 : int(p.creditTip, 'טיפ אשראי'), tipDeducted: p.tipDeducted ?? s.data.tipDeducted, alert, explain: str(p.explain), allocated: st.length > 1 ? !!p.allocated : true, keys, file: p.file || old?.data.file || null, void: false }, { venue: s.venue, company: s.company, parent: s.id, prev: old });
    tx.linkFile(p.file, id); return { id, alert };
  },
  async 'z.void'(tx, p, a) { const z = await tx.must(p.id, 'zreport', 'הזד'); const s = await open(tx, z.parent); a.require('cash.manage', { venue: s.venue }); tx.expect(z, p.baseRev); need(str(p.reason), 'ביטול זד דורש סיבה'); for (const k of z.data.keys) tx.release(k, z.id); tx.set(z, { void: true }, { reason: str(p.reason) }); },
  async 'cash.count'(tx, p, a) {
    const s = await open(tx, p.sessionId); a.require('cash.count', { venue: s.venue }); const u = s.data.units.find(x => x.id === p.unitId); need(u, 'יחידת הספירה לא נמצאה'); const parts = activeParts(u), part = parts.find(x => x.id === (p.part || null)) || (parts.length === 1 ? parts[0] : null); need(part, 'צריך לבחור איזו קופה נספרת'); need(a.barOk(part.barId), 'הבר לא הוקצה לך', 'denied');
    const id = `cnt_${s.id}_${u.id}${part.id ? '_' + part.id : ''}`, old = await tx.get(id); if (old) tx.expect(old, p.baseRev ?? 0);
    tx.put('cashCount', id, { unitId: u.id, part: part.id, count: cleanCount(p.count, s.data.packs), cupTip: p.cupTip ? int(p.cupTip, 'טיפ בכוס') : null, by: a.id, at: tx.now }, { venue: s.venue, parent: s.id, prev: old, reason: str(p.reason) });
    return { id };
  },
  async 'cash.central'(tx, p, a) { const s = await open(tx, p.sessionId); a.require('cash.count', { venue: s.venue }); const id = 'cen_' + s.id, old = await tx.get(id); if (old) tx.expect(old, p.baseRev ?? 0); tx.put('centralCount', id, { count: cleanCount(p.count, s.data.packs), by: a.id, at: tx.now }, { venue: s.venue, parent: s.id, prev: old }); return { id }; },
  async 'cash.sign'(tx, p, a) {
    const s = await open(tx, p.id); a.require('cash.sign', { venue: s.venue }); tx.expect(s, p.baseRev); need(p.declare === true, 'צריך לאשר את ההצהרה'); await assertMonthOpen(tx, s.company, s.data.date);
    const c = await closing(tx, s); if (!c.ready) fail('not-ready', 'אי אפשר לחתום עדיין', { issues: c.issues }); const version = (s.data.closing?.version || s.data.history.at(-1)?.version || 0) + 1;
    tx.set(s, { status: 'signed', closing: { ...c, version, signedBy: a.id, signedName: a.m.name, signedAt: tx.now, date: s.data.date } }, { reason: 'חתימה' }); return { revenue: c.revenue, version };
  },
  async 'cash.verify'(tx, p, a) { const s = await tx.must(p.id, 'cashSession', 'ספירת הקופה'); a.require('cash.verify', { venue: s.venue }); tx.expect(s, p.baseRev); need(s.data.status === 'signed', 'אפשר לבדוק רק ספירה חתומה'); need(s.data.closing.signedBy !== a.id, 'החותם לא יכול לבדוק את עצמו', 'sod'); tx.set(s, { status: 'verified', verified: { by: a.id, at: tx.now, note: str(p.note) } }); },
  async 'cash.reopen'(tx, p, a) { const s = await tx.must(p.id, 'cashSession', 'ספירת הקופה'); a.require('fin.close', { venue: s.venue }); tx.expect(s, p.baseRev); need(['signed', 'verified'].includes(s.data.status), 'הספירה כבר פתוחה'); need(str(p.reason), 'פתיחה מחדש דורשת סיבה'); await assertMonthOpen(tx, s.company, s.data.date); tx.set(s, { status: 'open', closing: null, verified: null, history: [...s.data.history, { ...s.data.closing, reopenedBy: a.id, reopenedAt: tx.now, reason: str(p.reason) }] }, { reason: str(p.reason) }); },
  async 'floats.alert'(tx, p, a) { const s = await tx.must(p.id, 'cashSession'); a.require('cash.manage', { venue: s.venue }); const e = await tx.must(s.parent, 'event'); const v = int(p.value, 'סכום'); for (const m of new Set([e.data.manager, a.id].filter(Boolean))) tx.notify({ member: m, title: `חסרה פריטה לאירוע הבא: ${ils(v)}`, link: '#/cash/' + s.id, level: 'attention', dedupe: `float:${s.id}:${m}:${v}` }); },
};
