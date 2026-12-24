import { need, fail, uid, Err } from '../tx.js';
import { memberCan } from '../access.js';
import { DEFAULT_ROLES, PERMS } from '../../public/shared/perms.js';
import { DENOMS, PACKS, STRENGTH } from '../../public/shared/calc.js';
export const str = (v, max = 400) => String(v ?? '').trim().slice(0, max);
export const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(d));
export const int = (v, label, { min = 0, opt } = {}) => {
  if (v === '' || v == null) { if (opt) return null; fail('invalid', `חסר ערך: ${label}`); }
  const n = Number(v); need(Number.isSafeInteger(n) && n >= min, `ערך לא תקין: ${label}`); return n;
};
export const weight = w => ([1, 3, 5].includes(Number(w)) ? Number(w) : 1);
// Sub-tasks are typed as one line each and kept as records with their own tick.
export const subs = v => (Array.isArray(v) ? v : String(v || '').split('\n')).map(s => (typeof s === 'object' ? { id: s.id || uid('sb'), title: str(s.title, 160), done: false } : { id: uid('sb'), title: str(s, 160), done: false })).filter(s => s.title).slice(0, 40);
export const RATE_Q = ['מוכנות הברים בפתיחה', 'מהירות השירות והתורים', 'כמות הברמנים מול הקהל', 'סחורה: האם הספיקה', 'פריטה וקופות', 'תקינות הציוד', 'עבודת הצוות', 'שיתוף הפעולה עם ההפקה', 'הערב בסך הכול'];
export const JOBS = ['אחראי משמרת', 'אחראי בר', 'ברמן', 'בר־בק', 'ראנר', 'קופאי', 'מחסנאי', 'גיבוי'];
export const names = tx => async id => (await tx.get(id))?.data.name;
export const DEFAULT_BRIEF = { show: ['לוח זמנים ופתיחת דלתות', 'חלוקת ברים ואחראים', 'מחירון ומבצעים', 'בטיחות ומכירה לקטינים'], business: ['פרטי הלקוח ואיש הקשר', 'חבילה ותוספות', 'זמני הגשה'], private: ['פרטי המזמין', 'סוג הבר', 'סיום ופינוי'], setup: ['רשימת הקמה'], meeting: [] };

export async function createBusiness(tx, account, p) {
  need(str(p.name), 'צריך למלא שם עסק');
  const biz = tx.biz, owner = uid('mem');
  tx.actor = owner;
  tx.put('business', biz, { name: str(p.name), currency: 'ILS', tz: 'Asia/Jerusalem', vat: 18, require2fa: false, alerts: { foodCost: 22, labor: 15 }, benefitBasis: 'received' });
  for (const [k, r] of Object.entries(DEFAULT_ROLES)) tx.put('role', 'role_' + k, { ...r });
  tx.put('member', owner, { name: account.name, email: account.email, role: 'role_owner', status: 'active', venues: [], bars: [], account: account.id });
  tx.extra.push(['INSERT INTO member_index(biz,member,email,account) VALUES(?,?,?,?)', [biz, owner, account.email, account.id]]);
  for (const [k, s] of Object.entries(DEFAULT_BRIEF)) tx.put('template', 'tpl_brief_' + k, { kind: 'brief', activity: k, sections: s.map((t, i) => ({ id: 's' + i, title: t, text: '' })) });
  tx.put('template', 'tpl_summary', { kind: 'summary', activity: null, name: 'שאלות סיכום', sections: RATE_Q.map((t, i) => ({ id: 'q' + i, title: t, text: '' })), tasks: [] });
  for (const [i, name] of JOBS.entries()) tx.put('job', 'job_' + i, { name, rate: null, bar: ['אחראי בר', 'ברמן', 'בר־בק', 'קופאי'].includes(name), key: name === 'ברמן' ? 'bartender' : null, order: i, status: 'on' });
  return { id: biz };
}
const active = r => r && r.data.status !== 'off';
export async function venueOf(tx, id) { const v = await tx.must(id, 'venue', 'הלוקיישן'); return v; }

async function saveVenue(tx, p, a) {
  a.require('structure');
  const old = p.id ? await tx.must(p.id, 'venue', 'הלוקיישן') : null;
  if (old) tx.expect(old, p.baseRev);
  await tx.must(p.companyId, 'company', 'החברה');
  need(str(p.name), 'צריך למלא שם לוקיישן');
  need(['station', 'shop', 'none'].includes(p.cashMethod), 'צריך לבחור שיטת ספירה');
  const packs = (p.packs || old?.data.packs || PACKS).map(x => ({ id: str(x.id, 30) || uid('pk'), denom: int(x.denom, 'ערך אריזה'), units: int(x.units, 'יחידות באריזה', { min: 1 }), label: str(x.label, 60), kind: x.kind === 'roll' || /שרוול/.test(x.label) ? 'roll' : 'cup' }));
  for (const k of packs) { need(DENOMS.includes(k.denom), 'ערך אריזה לא מוכר'); need(k.denom !== 200, 'מטבעות ₪2 נספרים בבודדים בלבד'); }
  const float = {}; for (const [d, n] of Object.entries(p.floatPer || old?.data.floatPer || {})) if (n) { need(DENOMS.includes(Number(d)), 'ערך לא מוכר'); float[d] = int(n, 'הרכב פריטה'); }
  const data = { name: str(p.name), companyId: p.companyId, kind: p.kind === 'temp' ? 'temp' : 'fixed', address: str(p.address), hours: str(p.hours), cashMethod: p.cashMethod, tipDeducted: p.tipDeducted !== false, tipMode: p.tipMode || old?.data.tipMode || 'separate',
    packs, floatPer: float, floatTarget: int(p.floatTarget ?? old?.data.floatTarget ?? 0, 'יעד קופות'), color: str(p.color, 20) || '#00796b', from: p.from || null, to: p.to || null, countMode: p.countMode || 'full', status: old?.data.status || 'on', managers: p.managers || old?.data.managers || [] };
  const id = old?.id || uid('ven');
  tx.put('venue', id, data, { venue: id, company: p.companyId, prev: old });
  if (!old) tx.put('zone', uid('zon'), { name: 'מחסן ראשי', kind: 'warehouse', status: 'on' }, { venue: id, company: p.companyId, parent: id });
  return { id };
}
export const org = {
  async 'business.update'(tx, p, a) {
    a.require('policy');
    const b = await tx.must(tx.biz, 'business'); tx.expect(b, p.baseRev);
    const n = {};
    if ('name' in p) { need(str(p.name), 'צריך למלא שם עסק'); n.name = str(p.name); }
    if ('vat' in p) { need(p.vat >= 0 && p.vat < 100, 'שיעור מע״מ לא תקין'); n.vat = Number(p.vat); }
    if ('require2fa' in p) { need(!p.require2fa || a.mfa, 'קודם צריך להפעיל אימות דו־שלבי בחשבון שלך'); n.require2fa = !!p.require2fa; }
    if (p.strength) n.strength = Object.fromEntries(Object.keys(STRENGTH).map(k => { const x = p.strength[k] || {}, ratio = Number(x.ratio), factor = Number(x.factor); need(Number.isSafeInteger(ratio) && ratio > 0 && factor > 0 && factor <= 5, 'ערכי עוצמת האירוע לא תקינים'); return [k, { ratio, factor }]; }));
    if (p.alerts) n.alerts = { foodCost: Number(p.alerts.foodCost) || null, labor: Number(p.alerts.labor) || null };
    tx.set(b, n, { reason: str(p.reason) });
  },
  async 'company.save'(tx, p, a) {
    a.require('structure');
    const old = p.id ? await tx.must(p.id, 'company', 'החברה') : null; if (old) tx.expect(old, p.baseRev);
    need(str(p.name), 'צריך למלא שם חברה');
    const id = old?.id || uid('com');
    tx.put('company', id, { name: str(p.name), legalName: str(p.legalName) || str(p.name), taxId: str(p.taxId, 20), docs: str(p.docs), currency: 'ILS', status: old?.data.status || 'on' }, { company: id, prev: old });
    return { id };
  },
  'venue.save': saveVenue,
  async 'venue.duplicate'(tx, p, a) {
    a.require('structure');
    const src = await venueOf(tx, p.id), parts = p.parts || [];
    const { id } = await saveVenue(tx, { ...src.data, id: null, name: str(p.name) || src.data.name + ' (עותק)', companyId: p.companyId || src.data.companyId, managers: [], packs: parts.includes('cash') ? src.data.packs : undefined, floatPer: parts.includes('cash') ? src.data.floatPer : {}, floatTarget: parts.includes('cash') ? src.data.floatTarget : 0 }, a);
    if (parts.includes('bars')) for (const b of await tx.list('bar', { parent: src.id })) if (active(b)) tx.put('bar', uid('bar'), { ...b.data, stations: b.data.stations.map(s => ({ ...s, id: uid('st'), terminal: '' })) }, { venue: id, company: p.companyId || src.company, parent: id });
    return { id };
  },
  async 'venue.archive'(tx, p, a) {
    a.require('structure');
    const v = await venueOf(tx, p.id); tx.expect(v, p.baseRev);
    if (p.on) { need(str(p.reason), 'פתיחה מחדש דורשת סיבה'); tx.set(v, { status: 'on' }, { reason: str(p.reason) }); return; }
    const open = [];
    for (const s of await tx.list('cashSession', { venue: v.id })) if (s.data.status === 'open') open.push('ספירת קופה פתוחה');
    for (const s of await tx.list('stockCount', { venue: v.id })) if (s.data.status === 'open') open.push('ספירת מלאי פתוחה');
    for (const s of await tx.list('asset', { venue: v.id })) if (['out', 'broken'].includes(s.data.status)) open.push('ציוד שלא הוחזר: ' + s.data.name);
    for (const s of await tx.list('deal', { venue: v.id })) if (s.data.charge && (await tx.list('payment', { parent: s.id })).reduce((t, x) => t + x.data.amount, 0) < s.data.charge.total) open.push('חוב לקוח פתוח');
    if (open.length) fail('open-items', 'אי אפשר להעביר לארכיון לפני סגירת כל הפריטים', { items: open });
    tx.set(v, { status: 'off' }, { reason: str(p.reason) });
  },
  async 'bar.save'(tx, p, a) {
    a.require('structure');
    const old = p.id ? await tx.must(p.id, 'bar', 'הבר') : null; if (old) tx.expect(old, p.baseRev);
    const v = await venueOf(tx, old ? old.parent : p.venueId);
    need(str(p.name), 'צריך למלא שם בר');
    const st = (p.stations || []).map(s => ({ id: s.id || uid('st'), name: str(s.name, 60), terminal: str(s.terminal, 40), drawer: str(s.drawer, 40) || null, shop: str(s.shop, 40) || null }));
    need(st.every(s => s.name), 'לכל עמדה צריך שם');
    const id = old?.id || uid('bar');
    tx.put('bar', id, { name: str(p.name), kind: str(p.kind ?? old?.data.kind, 40), status: p.status === 'off' ? 'off' : 'on', min: int(p.min || 0, 'מינימום צוות'), capacity: int(p.capacity || 0, 'קיבולת'), registers: int(p.registers || st.length, 'קופות'), stations: st,
      checklist: (p.checklist || old?.data.checklist || []).map(c => ({ id: c.id || uid('ck'), title: str(c.title, 120), kind: c.kind === 'stock' ? 'stock' : 'check', productId: c.productId || null, target: c.kind === 'stock' ? Number(c.target) : null, sub: subs(c.sub), weight: weight(c.weight), photo: !!c.photo })) },
      { venue: v.id, company: v.company, parent: v.id, prev: old });
    return { id };
  },
  async 'zone.save'(tx, p, a) {
    a.require('structure');
    const old = p.id ? await tx.must(p.id, 'zone', 'המחסן') : null; if (old) tx.expect(old, p.baseRev);
    const v = await venueOf(tx, old ? old.parent : p.venueId); need(str(p.name), 'צריך למלא שם מחסן');
    const id = old?.id || uid('zon');
    tx.put('zone', id, { name: str(p.name), kind: 'warehouse', status: p.status === 'off' ? 'off' : 'on' }, { venue: v.id, company: v.company, parent: v.id, prev: old });
    return { id };
  },
  async 'template.save'(tx, p, a) {
    a.require('structure');
    const old = p.id ? await tx.must(p.id, 'template', 'התבנית') : null; if (old) tx.expect(old, p.baseRev);
    const id = old?.id || uid('tpl');
    tx.put('template', id, { kind: old?.data.kind || str(p.kind, 20) || 'brief', activity: old?.data.activity || str(p.activity, 30), name: str(p.name), sections: (p.sections || []).map(s => ({ id: s.id || uid('s'), title: str(s.title, 120), text: str(s.text, 2000) })), tasks: (p.tasks || old?.data.tasks || []).map(t => str(t, 200)).filter(Boolean) }, { prev: old });
    return { id };
  },
  // Positions in the staff plan, with one hourly cost each. The cost is visible only to people who may see pay.
  async 'job.save'(tx, p, a) {
    a.require('structure'); const old = p.id ? await tx.must(p.id, 'job', 'התפקיד') : null; if (old) tx.expect(old, p.baseRev); need(str(p.name), 'צריך למלא שם תפקיד');
    need(!(await tx.list('job')).some(j => j.id !== old?.id && j.data.status === 'on' && j.data.name === str(p.name, 60)), 'כבר קיים תפקיד בשם הזה', 'duplicate');
    const id = old?.id || uid('job'), rate = a.has('pay.view') && 'rate' in p ? int(p.rate, 'עלות לשעה', { opt: true }) : old?.data.rate ?? null;
    tx.put('job', id, { name: str(p.name, 60), rate, bar: !!p.bar, key: old?.data.key || null, order: old?.data.order ?? 99, status: p.status === 'off' ? 'off' : 'on' }, { prev: old }); return { id };
  },
  async 'role.save'(tx, p, a) {
    a.require('members');
    const old = p.id ? await tx.must(p.id, 'role', 'התפקיד') : null; if (old) tx.expect(old, p.baseRev);
    need(!old?.data.locked, 'תפקיד הבעלים קבוע'); need(str(p.name), 'צריך למלא שם תפקיד');
    const perms = (p.perms || []).filter(x => PERMS[x]);
    need(a.owner || perms.every(x => a.has(x)), 'אי אפשר להעניק הרשאה שאין לך', 'escalation');
    const id = old?.id || uid('role');
    tx.put('role', id, { name: str(p.name), perms }, { prev: old });
    return { id };
  },
  async 'member.save'(tx, p, a) {
    a.require('members');
    const old = p.id ? await tx.must(p.id, 'member', 'המשתמש') : null; if (old) tx.expect(old, p.baseRev);
    const email = str(p.email, 200).toLowerCase();
    need(str(p.name), 'צריך למלא שם'); need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'כתובת הדוא״ל אינה תקינה');
    const role = await tx.must(p.role, 'role', 'התפקיד');
    const extra = (p.extra || []).filter(x => PERMS[x]);
    need(a.owner || (old?.data.role !== 'role_owner' && p.role !== 'role_owner' && [...role.data.perms, ...extra].every(x => a.has(x))), 'אי אפשר להעניק הרשאה שאין לך', 'escalation');
    if (old?.data.role === 'role_owner' && p.role !== 'role_owner') need((await tx.list('member')).filter(m => m.data.role === 'role_owner' && m.data.status === 'active').length > 1, 'חייב להישאר לפחות בעלים אחד');
    for (const v of p.venues || []) await venueOf(tx, v);
    const id = old?.id || uid('mem');
    const others = await tx.list('member');
    need(!others.some(m => m.id !== id && m.data.email === email), 'כבר קיים פרופיל עם הדוא״ל הזה', 'duplicate');
    const changed = old && old.data.email !== email;
    tx.put('member', id, { ...(old?.data || { status: 'invited', account: null }), name: str(p.name), email, phone: str(p.phone, 30), role: p.role, venues: p.venues || [], bars: p.bars || [], extra, deny: (p.deny || []).filter(x => PERMS[x]), limit: p.limit == null || p.limit === '' ? null : int(p.limit, 'סף סכום'), from: p.from || null, to: p.to || null, ...(changed ? { status: 'invited', account: null } : {}) }, { prev: old });
    tx.extra.push(old ? ['UPDATE member_index SET email=?' + (changed ? ', account=NULL' : '') + ' WHERE biz=? AND member=?', [email, tx.biz, id]] : ['INSERT INTO member_index(biz,member,email,account) VALUES(?,?,?,NULL)', [tx.biz, id, email]]);
    return { id };
  },
  async 'member.status'(tx, p, a) {
    a.require('members');
    const m = await tx.must(p.id, 'member', 'המשתמש'); tx.expect(m, p.baseRev);
    need(m.id !== a.id, 'אי אפשר לשנות את הסטטוס של עצמך'); need(a.owner || m.data.role !== 'role_owner', 'רק בעלים יכול לשנות בעלים', 'escalation');
    if (p.status === 'active') { need(m.data.account, 'המשתמש עוד לא נכנס וביקש גישה'); }
    else need(p.status === 'suspended', 'סטטוס לא מוכר');
    tx.set(m, { status: p.status }, { reason: str(p.reason) });
    if (p.status === 'suspended') for (const t of await tx.list('task')) if (t.data.assignee === m.id && !['approved', 'cancelled'].includes(t.data.status)) tx.set(t, { needsAssign: true }, { reason: 'האחראי הושעה' });
  },
  async 'pref.save'(tx, p, a) {
    const id = 'pref_' + a.id, old = await tx.get(id);
    tx.put('pref', id, { ...(old?.data || {}), ...(p.home ? { home: p.home.map(String).slice(0, 20) } : {}), ...(p.filters ? { filters: p.filters } : {}), ...(p.lang ? { lang: str(p.lang, 5) } : {}) }, { prev: old });
  },
  async 'note.save'(tx, p, a) {
    const old = p.id ? await tx.must(p.id, 'privateNote', 'ההערה') : null;
    if (old) { need(old.created_by === a.id, 'אין גישה', 'denied'); tx.expect(old, p.baseRev); }
    const id = old?.id || uid('note');
    tx.put('privateNote', id, { text: str(p.text, 4000), date: p.date || null }, { parent: p.parent || old?.parent || null, prev: old });
    return { id };
  },
};
export async function assignable(tx, memberId, perm, venue) {
  if (!memberId) return null;
  const m = await tx.must(memberId, 'member', 'האחראי');
  const ok = memberCan(m, await tx.get(m.data.role), await tx.get(tx.biz), perm, venue);
  if (!ok) throw new Err('ineligible', `ל${m.data.name} אין הרשאה לבצע את זה כאן`);
  return m.id;
}
export async function requestAccess(db, session) {
  // Owner prepared a profile by e-mail; signing in links the account and waits for a separate approval.
  return db.all('SELECT biz, member FROM member_index WHERE email=? AND account IS NULL', [session.email]);
}
