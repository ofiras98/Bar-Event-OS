import { hasPhoto } from '../docs.js';
import { need, fail, uid } from '../tx.js';
import { str, isDate, int, venueOf, assignable, subs, weight } from './org.js';
import { goodsFor, requestLines, requestText } from './prep.js';
import { staffFor, refill, sum, addDays, dealCharge, monthOf, toQ, Q, splitStaff, STRENGTH, strengthOf, itemReady, lineReady } from '../../public/shared/calc.js';
export const ACTIVITIES = ['show', 'business', 'private', 'setup', 'meeting', 'workday'];
const time = t => { need(!t || /^([01]\d|2[0-3]):[0-5]\d$/.test(t), 'שעה לא תקינה'); return t || null; };

export async function assertMonthOpen(tx, company, date) {
  const c = await tx.get(`close_${company}_${monthOf(date)}`);
  if (c?.data.status === 'closed') fail('month-closed', `חודש ${monthOf(date)} סגור. צריך התאמה מאושרת.`, { month: monthOf(date) });
}
async function sealed(tx, eventId) {
  const cash = (await tx.list('cashSession', { parent: eventId })).find(s => ['signed', 'verified'].includes(s.data.status));
  const deal = (await tx.list('deal', { parent: eventId })).find(d => d.data.charge);
  return cash || deal || null;
}
// The event total is rounded once and then divided between the bars, by capacity. A number typed by hand stays.
function barPlan(bars, plan, total) {
  const rows = plan.map(b => {
    const bar = bars.get(b.barId); need(bar, 'בר לא פעיל בלוקיישן הזה');
    return { barId: b.barId, min: b.min == null || b.min === '' ? bar.data.min : int(b.min, 'מינימום'), want: b.want == null || b.want === '' ? null : int(b.want, 'ברמנים'), registers: int(b.registers ?? bar.data.registers, 'קופות') };
  });
  const n = splitStaff(total, rows.map(r => ({ min: r.min, fixed: r.want, weight: bars.get(r.barId).data.capacity })));
  return rows.map((r, i) => ({ ...r, staff: n[i] }));
}
async function build(tx, p, old) {
  const g = k => (k in p ? p[k] : old?.data[k]);
  const kind = old?.data.kind || (p.kind === 'workday' ? 'workday' : 'event');
  const venue = await venueOf(tx, g('venueId')); need(venue.data.status !== 'off', 'הלוקיישן בארכיון');
  const status = g('status') || 'draft';
  need(['draft', 'option', 'approved', 'cancelled'].includes(status), 'סטטוס לא מוכר');
  need(str(g('name')), 'צריך למלא שם'); need(isDate(g('date')), 'צריך לבחור תאריך');
  const activity = kind === 'workday' ? 'workday' : g('activity') || 'show'; need(ACTIVITIES.includes(activity), 'סוג פעילות לא מוכר');
  const audience = g('audience') === '' || g('audience') == null ? null : int(g('audience'), 'צפי קהל');
  const strength = STRENGTH[g('strength')] ? g('strength') : 'normal', business = await tx.get(tx.biz);
  const ratio = int(g('ratio') || strengthOf(business.data, strength).ratio, 'יחס ברמנים', { min: 1 }), total = staffFor(audience || 0, ratio);
  need(total <= 5000, 'היחס נותן יותר מ־5,000 ברמנים. צריך לבדוק את הקהל והיחס.');
  const menu = g('menuId') ? await tx.must(g('menuId'), 'menu', 'התפריט') : null, menuId = menu && menu.venue === venue.id ? menu.id : null;
  const bars = new Map((await tx.list('bar', { parent: venue.id })).filter(b => b.data.status === 'on').map(b => [b.id, b]));
  let plan = g('bars') || [];
  if (old && old.data.venueId !== venue.id) plan = 'bars' in p && p.bars.every(b => bars.has(b.barId)) ? p.bars : [];
  plan = barPlan(bars, plan, total);
  let manager = g('manager') || null;
  if (manager && (!old || p.manager || old.data.venueId !== venue.id)) manager = await assignable(tx, manager, 'event.view', venue.id);
  const customer = g('customerId') ? (await tx.must(g('customerId'), 'customer', 'הלקוח')).id : null;
  const data = { kind, activity, name: str(g('name'), 160), venueId: venue.id, date: g('date'), start: time(g('start')), end: time(g('end')), status, visibility: g('visibility') === 'private' && status === 'draft' ? 'private' : 'shared', manager, audience, audienceType: str(g('audienceType'), 80), limit: g('limit') ? int(g('limit'), 'מגבלת מקום') : null, ratio, strength, bars: plan, menuId, perGuest: menuId && Number(g('perGuest')) > 0 ? Number(g('perGuest')) : null, menuPrice: menuId && g('menuPrice') != null && g('menuPrice') !== '' ? int(g('menuPrice'), 'מחיר לאורח') : null,
    times: Object.fromEntries(['crew', 'setup', 'doors', 'show', 'stop'].map(k => [k, time(g('times')?.[k])])), artist: str(g('artist'), 160), producer: str(g('producer'), 160), customerId: customer, special: str(g('special'), 2000), reservePct: Number(g('reservePct')) || 0, parentEvent: g('parentEvent') || null, brief: old?.data.brief || null, specialTerms: str(g('specialTerms'), 1000) };
  if (data.limit && audience) need(audience <= data.limit, 'הצפי גבוה ממגבלת המקום', 'limit');
  return { data, venue };
}
const MATERIAL = ['date', 'venueId', 'audience', 'start', 'end', 'ratio', 'strength'];
async function apply(tx, old, p, a, reason) {
  const { data, venue } = await build(tx, p, old);
  const d0 = old.data, moved = data.date !== d0.date || data.venueId !== d0.venueId;
  if (data.status === 'approved' || d0.status === 'approved') a.require('event.approve', { venue: venue.id });
  const lock = moved || (data.status === 'cancelled' && d0.status !== 'cancelled') ? await sealed(tx, old.id) : null;
  if (lock && !p.correction) fail('sealed', 'יש סגירה כספית חתומה לאירוע. צריך מסלול תיקון מאושר.', { record: lock.id });
  if (lock) { a.require('fin.close', { venue: venue.id }); need(str(reason), 'תיקון אחרי חתימה דורש סיבה'); need(data.venueId === d0.venueId, 'אי אפשר להעביר לוקיישן אחרי חתימה'); }
  const changedBars = new Set(data.bars.filter(b => { const o = d0.bars.find(x => x.barId === b.barId); return !o || o.staff !== b.staff; }).map(b => b.barId));
  const material = MATERIAL.some(k => data[k] !== d0[k]) || data.status === 'cancelled';
  for (const o of await tx.list('barOpen', { parent: old.id })) {
    const gone = !data.bars.some(b => b.barId === o.data.barId);
    if ((material || changedBars.has(o.data.barId) || gone) && ['approved', 'submitted'].includes(o.data.status))
      tx.set(o, { status: 'review', history: [...o.data.history, { was: o.data.status, by: o.data.approvedBy || null, at: tx.now, note: 'התוכנית השתנתה' }], approvedBy: null }, { reason: 'שינוי מהותי בתוכנית' });
  }
  for (const s of await tx.list('staffPlan', { parent: old.id })) if (material && s.data.status === 'approved') tx.set(s, { status: 'review' }, { reason: 'שינוי מהותי בתוכנית' });
  if (data.manager && (moved || data.status !== d0.status)) tx.notify({ member: data.manager, title: data.status === 'cancelled' ? `האירוע ${data.name} בוטל` : `עודכן האירוע ${data.name}`, link: '#/event/' + old.id, level: 'attention', dedupe: `ev:${old.id}:${old.rev + 1}` });
  tx.set(old, data, { venue: venue.id, company: venue.company, reason });
  return { id: old.id };
}
export async function impact(tx, p) {
  const old = await tx.must(p.id, 'event', 'האירוע'), d0 = old.data;
  const { data } = await build(tx, { ...p, status: d0.status === 'approved' ? 'option' : d0.status }, old);
  const opens = await tx.list('barOpen', { parent: old.id });
  const orders = (await tx.list('order', { venue: d0.venueId, since: addDays(d0.date, -45) })).filter(o => !['closed', 'cancelled'].includes(o.data.status) && o.data.delivery);
  const others = (await tx.list('event', { venue: data.venueId, since: data.date, until: data.date })).filter(e => e.id !== old.id && e.data.status !== 'cancelled' && e.data.visibility !== 'private');
  return { staffBefore: sum(d0.bars, b => b.staff), staffAfter: sum(data.bars, b => b.staff), bars: data.bars, approvals: opens.filter(o => ['approved', 'submitted'].includes(o.data.status)).length,
    lateDeliveries: orders.filter(o => o.data.delivery > data.date).map(o => o.id), clashes: others.map(e => e.data.name), sealed: !!(await sealed(tx, old.id)), venueChanged: data.venueId !== d0.venueId,
    setups: (await tx.list('event', { venue: d0.venueId, since: addDays(d0.date, -60), until: addDays(d0.date, 60) })).filter(e => e.data.parentEvent === old.id).map(e => ({ id: e.id, name: e.data.name, date: e.data.date })) };
}
export const events = {
  async 'event.create'(tx, p, a) {
    const { data, venue } = await build(tx, p, null);
    a.require('event.edit', { venue: venue.id }); if (data.status === 'approved') a.require('event.approve', { venue: venue.id });
    if (p.parentEvent) await tx.must(p.parentEvent, 'event', 'האירוע הראשי');
    const id = p.newId && /^evt_[a-z0-9]{8,30}$/.test(p.newId) ? p.newId : uid('evt'); need(!(await tx.get(id)), 'האירוע כבר קיים', 'duplicate');
    tx.put('event', id, data, { venue: venue.id, company: venue.company });
    for (const t of p.tasks || []) tx.put('task', uid('tsk'), { title: str(t, 200), status: 'open', assignee: data.manager, partners: [], priority: 'normal', due: data.date, dependsOn: [], group: 'general', venueId: venue.id, sod: false, log: [] }, { venue: venue.id, parent: id });
    return { id };
  },
  async 'event.update'(tx, p, a) {
    const old = await tx.must(p.id, 'event', 'האירוע'); tx.expect(old, p.baseRev);
    need(old.data.visibility !== 'private' || old.created_by === a.id, 'האירוע לא נמצא', 'denied');
    a.require('event.edit', { venue: old.venue }); if (p.venueId) a.require('event.edit', { venue: p.venueId });
    return apply(tx, old, p, a, str(p.reason));
  },
  async 'event.duplicate'(tx, p, a) {
    const s = await tx.must(p.id, 'event', 'האירוע'); a.require('event.edit', { venue: s.venue });
    const { data, venue } = await build(tx, { ...s.data, date: p.date, name: p.name || s.data.name, status: 'draft', visibility: 'shared', parentEvent: p.link ? s.id : null }, null);
    const id = uid('evt'); tx.put('event', id, { ...data, brief: null }, { venue: venue.id, company: venue.company });
    return { id };
  },
  async 'brief.save'(tx, p, a) {
    const e = await tx.must(p.id, 'event', 'האירוע'); a.require('event.run', { venue: e.venue }); tx.expect(e, p.baseRev);
    let sections = p.sections;
    if (!sections) { const t = await tx.get('tpl_brief_' + e.data.activity); sections = e.data.brief?.sections || (t?.data.sections || []).map(s => ({ ...s })); }
    tx.set(e, { brief: { version: (e.data.brief?.version || 0) + 1, sections: sections.map(s => ({ id: s.id || uid('s'), title: str(s.title, 120), text: str(s.text, 2000), once: !!s.once })), at: tx.now, by: a.id, delivered: p.delivered ? { at: tx.now, by: a.id } : null } });
  },
  // ---- bar opening ----
  async 'bar.prepare'(tx, p, a) {
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('event.run', { venue: e.venue });
    for (const b of e.data.bars) {
      const id = `open_${e.id}_${b.barId}`; if (await tx.get(id)) continue;
      const bar = await tx.must(b.barId, 'bar', 'הבר'), biz = await tx.get(tx.biz), g = await goodsFor(tx, e, bar);
      const items = bar.data.checklist.map(c => ({ ...c, sub: subs(c.sub), have: null, done: false, by: null }));
      if (g.lines.length) items.unshift({ id: 'goods', title: 'סחורה בבר', kind: 'goods', weight: 5, listId: g.listId, lines: g.lines, sub: [], photo: false, done: false, by: null });
      tx.put('barOpen', id, { eventId: e.id, barId: b.barId, status: 'open', items, history: [], activity: e.data.activity, date: e.data.date, audience: e.data.audience, factor: strengthOf(biz.data, e.data.strength).factor }, { venue: e.venue, parent: e.id });
    }
  },
  async 'bar.item'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה');
    need(!['approved', 'submitted'].includes(o.data.status), 'הרשימה כבר הוגשה'); const it = o.data.items.find(i => i.id === p.itemId); need(it, 'הסעיף לא נמצא');
    if ('target' in p || p.remove || 'weight' in p || 'addSub' in p || p.dropSub) a.require('bar.approve', { venue: o.venue, bar: o.data.barId }); else a.require('bar.fill', { venue: o.venue, bar: o.data.barId });
    if (p.remove) { tx.set(o, { items: o.data.items.filter(i => i.id !== it.id) }); return; }
    const n = { ...it, sub: subs2(it.sub) };
    if ('weight' in p) n.weight = weight(p.weight);
    if ('addSub' in p) { need(str(p.addSub), 'צריך למלא תת־משימה'); need(it.kind !== 'goods' && it.kind !== 'stock', 'לסעיף הזה אין תת־משימות'); n.sub = [...n.sub, ...subs(p.addSub)]; n.done = false; }
    if (p.dropSub) { n.sub = n.sub.filter(s => s.id !== p.dropSub); n.done = n.sub.length > 0 && n.sub.every(s => s.done); }
    if ('target' in p) n.target = int(p.target, 'יעד');
    if ('have' in p) { n.have = p.have === '' || p.have == null ? null : int(p.have, 'קיים בפועל'); Object.assign(n, refill(n.target, n.have)); n.by = a.id; }
    if ('target' in p && n.have != null) Object.assign(n, refill(n.target, n.have));
    if (p.subId) { need(n.sub.some(s => s.id === p.subId), 'תת־המשימה לא נמצאה'); n.sub = n.sub.map(s => (s.id === p.subId ? { ...s, done: !!p.done, by: a.id } : s)); n.done = n.sub.every(s => s.done); n.by = a.id; }
    else if ('done' in p) { n.done = !!p.done; n.sub = n.sub.map(s => ({ ...s, done: !!p.done })); n.by = a.id; }
    if (p.file) { n.file = p.file; tx.linkFile(p.file, o.id); }
    tx.set(o, { status: o.data.status === 'returned' ? 'open' : o.data.status, items: o.data.items.map(i => (i.id === it.id ? n : i)) });
  },
  // One product row inside the goods task. The manager sets how much should be there, the bartender fills what there is.
  async 'bar.line'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה'); need(!['approved', 'submitted'].includes(o.data.status), 'הרשימה כבר הוגשה'); const it = o.data.items.find(i => i.id === p.itemId && i.kind === 'goods'); need(it, 'רשימת הסחורה לא נמצאה');
    const mgr = 'target' in p || p.remove || p.productId; a.require(mgr ? 'bar.approve' : 'bar.fill', { venue: o.venue, bar: o.data.barId }); let lines = it.lines;
    if (p.productId) { const pr = await tx.must(p.productId, 'product', 'המוצר'); need(pr.venue === o.venue, 'המוצר לא שייך ללוקיישן'); need(!lines.some(l => l.productId === pr.id), 'המוצר כבר ברשימה', 'duplicate'); lines = [...lines, { id: uid('gl'), productId: pr.id, title: pr.data.name, unit: pr.data.unit, target: int(p.target, 'כמות'), suggested: null, from: 0, have: null, fill: null, over: null, done: false }]; }
    else {
      const l = lines.find(x => x.id === p.lineId); need(l, 'הפריט לא נמצא'); const n = { ...l };
      if ('target' in p) n.target = int(p.target, 'כמות');
      if ('have' in p) { n.have = p.have === '' || p.have == null ? null : int(p.have, 'קיים במלאי'); n.done = false; n.by = a.id; }
      Object.assign(n, refill(n.target, n.have)); if ('target' in p && n.fill !== l.fill) n.done = false;
      if ('done' in p) { need(!p.done || n.have != null, 'קודם רושמים כמה קיים בבר'); n.done = !!p.done; n.by = a.id; }
      lines = p.remove ? lines.filter(x => x.id !== l.id) : lines.map(x => (x.id === l.id ? n : x));
    }
    tx.set(o, { status: o.data.status === 'returned' ? 'open' : o.data.status, items: o.data.items.map(i => (i.id === it.id ? { ...it, lines } : i)) });
  },
  // Swaps the whole goods list for another one. What was already counted for the same product is kept.
  async 'bar.goods'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה'); a.require('bar.approve', { venue: o.venue, bar: o.data.barId }); need(!['approved', 'submitted'].includes(o.data.status), 'הרשימה כבר הוגשה');
    const g = await goodsFor(tx, await tx.must(o.parent, 'event'), await tx.must(o.data.barId, 'bar'), p.listId || null), old = o.data.items.find(i => i.kind === 'goods'); need(g.lines.length, 'אין מוצרים ברשימה הזו');
    const lines = g.lines.map(l => { const w = old?.lines.find(x => x.productId === l.productId); return w?.have == null ? l : { ...l, have: w.have, ...refill(l.target, w.have), by: w.by }; }), it = { id: 'goods', title: 'סחורה בבר', kind: 'goods', weight: 5, sub: [], photo: false, done: false, by: null, ...old, listId: g.listId, lines };
    tx.set(o, { items: old ? o.data.items.map(i => (i.id === old.id ? it : i)) : [it, ...o.data.items] });
  },
  async 'bar.addItem'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה'); a.require('bar.approve', { venue: o.venue, bar: o.data.barId }); need(str(p.title), 'צריך למלא סעיף'); need(!['approved', 'submitted'].includes(o.data.status), 'הרשימה כבר הוגשה');
    tx.set(o, { items: [...o.data.items, { id: uid('ck'), title: str(p.title, 120), kind: p.target ? 'stock' : 'check', target: p.target ? int(p.target, 'יעד') : null, productId: p.productId || null, sub: p.target ? [] : subs(p.sub), weight: weight(p.weight), photo: !!p.photo, have: null, done: false }] });
  },
  async 'bar.submit'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה'); a.require('bar.fill', { venue: o.venue, bar: o.data.barId });
    need(['open', 'returned', 'review'].includes(o.data.status), 'הרשימה כבר הוגשה');
    const miss = o.data.items.filter(i => (i.kind === 'stock' ? i.have == null : i.kind === 'goods' ? !i.lines.every(lineReady) : !itemReady(i)) || (i.photo && !i.file)); if (miss.length) fail('missing', 'חסרים סעיפים: ' + miss.map(i => (i.kind === 'goods' ? `${i.title} (${i.lines.filter(l => !lineReady(l)).map(l => l.title).join(', ')})` : i.title)).join(', '));
    tx.set(o, { status: 'submitted', submittedBy: a.id, submittedAt: tx.now });
  },
  async 'bar.decide'(tx, p, a) {
    const o = await tx.must(p.id, 'barOpen', 'רשימת הפתיחה'); a.require('bar.approve', { venue: o.venue, bar: o.data.barId }); tx.expect(o, p.baseRev);
    need(o.data.status === 'submitted', 'אפשר לאשר רק רשימה שהוגשה'); need(o.data.submittedBy !== a.id || a.owner, 'מי שהגיש לא מאשר את עצמו', 'sod');
    const e = await tx.must(o.parent, 'event');
    if (p.approve) tx.set(o, { status: 'approved', approvedBy: a.id, approvedAt: tx.now, planRev: e.rev, history: [...o.data.history, { was: 'approved', by: a.id, at: tx.now }] });
    else { need(str(p.note), 'החזרה לתיקון דורשת הערה'); tx.set(o, { status: 'returned', note: str(p.note), history: [...o.data.history, { was: 'returned', by: a.id, at: tx.now, note: str(p.note) }] }); }
  },
  async 'request.create'(tx, p, a) {
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('req.create', { venue: e.venue, bar: p.barId }); need(e.data.bars.some(b => b.barId === p.barId), 'צריך לבחור בר פעיל באירוע');
    const want = await requestLines(tx, p, await venueOf(tx, e.venue)), lines = want.goods.length + want.change.length;
    const kind = lines ? (want.goods.length && want.change.length ? 'both' : want.goods.length ? 'goods' : 'change') : p.kind; need(['goods', 'change', 'both', 'transfer', 'shortage', 'issue'].includes(kind), 'צריך לבחור סוג בקשה'); need(lines || str(p.item) || str(p.note), 'צריך לבחור מה חסר');
    const id = uid('req'); const bar = await tx.must(p.barId, 'bar');
    tx.put('request', id, { eventId: e.id, barId: p.barId, kind, goods: want.goods, change: want.change, total: want.total, item: lines ? requestText(want).slice(0, 400) : str(p.item || p.note, 160), denom: p.denom || null, pack: str(p.pack, 60), qty: p.qty === '' || p.qty == null ? null : Number(p.qty), urgency: p.urgency === 'urgent' ? 'urgent' : 'normal', note: str(p.note, 500), status: 'new', assignee: null, log: [{ s: 'new', by: a.id, at: tx.now }] }, { venue: e.venue, parent: e.id });
    if (e.data.manager) tx.notify({ member: e.data.manager, title: `בקשה חדשה מ${bar.data.name}${lines ? ': ' + requestText(want).slice(0, 80) : ''}`, link: `#/event/${e.id}/requests`, level: p.urgency === 'urgent' ? 'blocking' : 'attention', dedupe: id });
    return { id };
  },
  async 'request.step'(tx, p, a) {
    const r = await tx.must(p.id, 'request', 'הבקשה'); a.require('req.handle', { venue: r.venue }); tx.expect(r, p.baseRev);
    const next = { new: ['accepted', 'cancelled'], accepted: ['working', 'delivered', 'cancelled'], working: ['delivered', 'cancelled'] }[r.data.status] || []; need(next.includes(p.status), 'המעבר הזה לא אפשרי');
    const assignee = p.assignee ? await assignable(tx, p.assignee, 'req.handle', r.venue) : r.data.assignee || a.id;
    tx.set(r, { status: p.status, assignee, log: [...r.data.log, { s: p.status, by: a.id, at: tx.now, note: str(p.note) }] });
  },
  // ---- staffing ----
  async 'staff.save'(tx, p, a) {
    const hoursOk = v => { const h = Number(v) || 0; need(h >= 0 && h <= 48, 'שעות העבודה צריכות להיות בין 0 ל־48'); return h; };
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('event.edit', { venue: e.venue });
    const id = 'staff_' + e.id, old = await tx.get(id); if (old) tx.expect(old, p.baseRev);
    const rateOk = a.has('pay.view', e.venue);
    const jobs = new Map((await tx.list('job')).map(j => [j.id, j])), prev = i => (old?.data.lines[i]?.role === str(p.lines[i].role, 60) ? old.data.lines[i].rate : null);
    // The cost comes from the position itself, so the same position always costs the same. Rows without a listed position keep a typed cost.
    const ln = (p.lines || []).map((l, i) => { const job = l.jobId ? jobs.get(l.jobId) : null; need(!l.jobId || job, 'התפקיד לא נמצא ברשימה'); need(!l.barId || e.data.bars.some(b => b.barId === l.barId), 'הבר לא פעיל באירוע'); return { jobId: job?.id || null, role: job ? job.data.name : str(l.role, 60), barId: l.barId || null, qty: int(l.qty, 'כמות'), hours: hoursOk(l.hours), arrive: time(l.arrive), rate: job ? job.data.rate : rateOk ? (l.rate == null || l.rate === '' ? null : int(l.rate, 'תעריף')) : prev(i) }; });
    need(ln.every(l => l.role), 'לכל שורה צריך תפקיד');
    tx.put('staffPlan', id, { lines: ln, status: 'draft', version: (old?.data.version || 0) + 1, why: str(p.why, 500) }, { venue: e.venue, parent: e.id, prev: old });
    return { id };
  },
  async 'staff.approve'(tx, p, a) { const s = await tx.must('staff_' + p.eventId, 'staffPlan', 'תוכנית הצוות'); a.require('event.approve', { venue: s.venue }); tx.expect(s, p.baseRev); tx.set(s, { status: 'approved', approvedBy: a.id, approvedAt: tx.now }); },
  async 'summary.save'(tx, p, a) {
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('event.run', { venue: e.venue }); const id = 'sum_' + e.id, old = await tx.get(id); if (old) tx.expect(old, p.baseRev);
    const d = old?.data || {}; const f = {}; for (const k of ['wins', 'exceptions', 'incidents', 'stars', 'lessons', 'staffNote']) f[k] = str(p[k] ?? d[k], 3000);
    const depts = { ...(d.depts || {}) }, log = [...(d.deptLog || [])]; if (p.dept) depts[str(p.dept, 40)] = { by: a.id, at: tx.now };
    if (p.undept) { const k = str(p.undept, 40); need(depts[k], 'המחלקה עוד לא אושרה'); log.push({ dept: k, was: depts[k], by: a.id, at: tx.now, note: str(p.note) }); delete depts[k]; }
    const ratings = p.ratings ? p.ratings.slice(0, 30).map(r => { const score = r.score == null || r.score === '' ? null : int(r.score, 'דירוג', { min: 1 }); need(score == null || score <= 5, 'דירוג הוא מ־1 עד 5'); return { id: str(r.id, 40), title: str(r.title, 160), score }; }) : d.ratings || [];
    tx.put('summary', id, { ...f, ratings, depts, deptLog: log.slice(-40), share: 'pending' }, { venue: e.venue, parent: e.id, prev: old });
  },
  // ---- customers and deals ----
  async 'customer.save'(tx, p, a) {
    a.require('customer.edit');
    const old = p.id ? await tx.must(p.id, 'customer', 'הלקוח') : null; if (old) tx.expect(old, p.baseRev); need(str(p.name), 'צריך למלא שם לקוח');
    const digits = s => String(s || '').replace(/\D/g, '').replace(/^972/, '0'), all = await tx.list('customer');
    const like = all.filter(c => c.id !== old?.id && ((digits(p.phone) && digits(c.data.phone) === digits(p.phone)) || (p.email && c.data.email === str(p.email).toLowerCase()) || c.data.name.replace(/\s+/g, ' ') === str(p.name).replace(/\s+/g, ' ')));
    if (like.length && !p.confirmNew && !old) fail('maybe-exists', 'ייתכן שהלקוח כבר קיים. צריך לבחור לקוח קיים או לאשר לקוח חדש.', { matches: like.map(c => ({ id: c.id, name: c.data.name, phone: c.data.phone })) });
    const id = old?.id || uid('cus');
    tx.put('customer', id, { name: str(p.name, 160), kind: str(p.kind, 40) || 'company', contact: str(p.contact, 160), phone: str(p.phone, 40), email: str(p.email, 160).toLowerCase(), producer: str(p.producer, 160), terms: str(p.terms, 500), prefs: str(p.prefs, 1000) }, { prev: old });
    return { id };
  },
  async 'deal.save'(tx, p, a) {
    const e = await tx.must(p.eventId, 'event', 'האירוע'); a.require('customer.edit', { venue: e.venue }); await tx.must(p.customerId, 'customer', 'הלקוח');
    const id = 'deal_' + e.id, old = await tx.get(id); if (old) { tx.expect(old, p.baseRev); need(!old.data.charge, 'החיוב כבר נסגר', 'sealed'); }
    const extras = (p.extras || []).map(x => ({ id: x.id || uid('x'), name: str(x.name, 120), productId: x.productId || null, qty: int(x.qty, 'כמות תוספת'), price: int(x.price, 'מחיר תוספת') })); need(extras.every(x => x.name), 'לכל תוספת צריך שם');
    const q = { guests: int(p.guests, 'כמות אורחים'), price: int(p.price, 'מחיר לאדם'), package: str(p.package, 160), barKind: str(p.barKind, 80), extras, vat: p.vat === 'net' ? 'net' : 'gross', advance: int(p.advance || 0, 'מקדמה'), validTo: p.validTo || null, terms: str(p.terms, 1000) };
    q.total = dealCharge({ payers: q.guests, price: q.price, extras });
    const last = old?.data.quotes.at(-1), strip = ({ v, at, by, ...x }) => JSON.stringify(x), changed = !last || strip(last) !== strip(q);
    const quotes = changed ? [...(old?.data.quotes || []), { ...q, v: (last?.v || 0) + 1, at: tx.now, by: a.id }] : old.data.quotes;
    tx.put('deal', id, { ...(old?.data || {}), customerId: p.customerId, source: str(p.source, 80), lead: p.lead || a.id, callback: p.callback || null, need: str(p.need, 1000), quotes, approval: changed ? null : old?.data.approval || null, status: changed ? 'quoted' : old.data.status }, { venue: e.venue, company: e.company, parent: e.id, prev: old });
    if (e.data.customerId !== p.customerId) tx.set(e, { customerId: p.customerId });
    return { id };
  },
  async 'deal.approve'(tx, p, a) {
    const d = await tx.must(p.id, 'deal', 'העסקה'); a.require('deal.approve', { venue: d.venue, amount: d.data.quotes.at(-1)?.total }); tx.expect(d, p.baseRev); const q = d.data.quotes.at(-1);
    need(q && !d.data.charge, 'אין הצעה לאישור'); need(!q.validTo || q.validTo >= a.today, 'תוקף ההצעה עבר'); need(str(p.reference), 'צריך אסמכתה לאישור הלקוח');
    tx.set(d, { approval: { v: q.v, by: a.id, at: tx.now, reference: str(p.reference) }, status: 'approved' });
  },
  async 'deal.close'(tx, p, a) {
    const d = await tx.must(p.id, 'deal', 'העסקה'); a.require('deal.approve', { venue: d.venue }); tx.expect(d, p.baseRev); need(!d.data.charge, 'החיוב כבר נסגר', 'sealed'); need(d.data.approval, 'צריך קודם אישור לקוח לגרסה האחרונה');
    const q = d.data.quotes.find(x => x.v === d.data.approval.v), e = await tx.must(d.parent, 'event'); await assertMonthOpen(tx, d.company, e.data.date);
    const attended = int(p.attended, 'נוכחים'), payers = int(p.payers, 'משלמים'); need(attended === payers || str(p.explain), 'צריך הסבר להבדל בין נוכחים למשלמים');
    const base = dealCharge({ payers, price: q.price, extras: q.extras }), vat = (await tx.get(tx.biz)).data.vat; const total = q.vat === 'net' ? Math.round(base * (1 + vat / 100)) : base;
    tx.set(d, { status: 'charged', charge: { v: q.v, attended, payers, explain: str(p.explain), service: payers * q.price, extras: sum(q.extras, x => x.qty * x.price), base, vatBasis: q.vat, total, date: e.data.date, by: a.id, at: tx.now } });
    return { total };
  },
  // Links a sold extra to stock once, even when a count already absorbed it.
  async 'deal.useStock'(tx, p, a) {
    const d = await tx.must(p.id, 'deal', 'העסקה'); a.require('stock.manage', { venue: d.venue }); const x = (d.data.approval ? d.data.quotes.find(q => q.v === d.data.approval.v) : d.data.quotes.at(-1)).extras.find(i => i.id === p.extraId); need(x, 'התוספת לא נמצאה');
    const e = await tx.must(d.parent, 'event'), product = await tx.must(p.productId, 'product', 'המוצר'); const zone = await tx.must(p.zone, null, 'האזור'); need(zone.venue === d.venue && ['zone', 'bar'].includes(zone.type), 'האזור לא שייך ללוקיישן');
    const used = d.data.stockUsed || {}; need(!used[x.id], 'התוספת כבר נגרעה מהמלאי', 'duplicate'); await assertMonthOpen(tx, d.company, e.data.date);
    const src = `extra:${d.id}:${x.id}`, base = { product: product.id, zone: zone.id, venue: d.venue, company: d.company, date: e.data.date, doc: d.id };
    let counted = false;
    for (const l of await tx.list('stockLine', { venue: d.venue, since: e.data.date })) if (l.data.approvedAt && l.data.productId === product.id && l.data.zone === zone.id && l.data.date >= e.data.date) counted = true;
    await tx.balance(product.id, zone.id);
    tx.move({ ...base, source: src, qty: -toQ(x.qty), kind: 'extra' });
    if (counted) tx.move({ ...base, source: src + ':counted', qty: toQ(x.qty), kind: 'reclass' });
    tx.set(d, { stockUsed: { ...used, [x.id]: { productId: product.id, zone: zone.id, counted } } });
    return { counted };
  },
  async 'payment.add'(tx, p, a) {
    const amount = int(p.amount, 'סכום', { min: 1 }); need(isDate(p.date), 'צריך תאריך'); const t = await tx.must(p.targetId, null, 'המסמך'); need(['deal', 'invoice'].includes(t.type), 'אי אפשר לשייך לכאן תשלום');
    a.require('fin.edit', { venue: t.venue, amount: t.type === 'invoice' ? amount : undefined }); if (t.type === 'invoice') need(await hasPhoto(tx, t), 'חסר צילום של החשבונית. בלי צילום אי אפשר לרשום תשלום.', 'photo');
    const paid = sum(await tx.list('payment', { parent: t.id }), x => x.data.amount);
    const total = t.type === 'deal' ? (t.data.charge ? t.data.charge.total : t.data.approval ? t.data.quotes.find(q => q.v === t.data.approval.v).total : 0) : t.data.gross - (t.data.credited || 0);
    need(paid + amount <= total, `הסכום גבוה מהיתרה הפתוחה (₪${(total - paid) / 100})`, 'over');
    const id = uid('pay'); tx.put('payment', id, { dir: t.type === 'deal' ? 'in' : 'out', amount, date: p.date, method: str(p.method, 40), reference: str(p.reference, 120) }, { venue: t.venue, company: t.company, parent: t.id });
    if (paid + amount === total && (t.type === 'invoice' || t.data.charge)) tx.set(t, { settled: true });
    return { id, balance: total - paid - amount };
  },
};
const subs2 = v => subs(v).map((s, i) => ({ ...s, done: !!(v[i]?.done ?? false), ...(v[i]?.by ? { by: v[i].by } : {}) }));
export { addDays, Q };
