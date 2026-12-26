import { need, Err } from '../tx.js';
import { str, int, assignable } from './org.js';
import { ACTS, DEFAULTS, settingsOf } from '../actions.js';
import { say, windowOpen } from '../agent.js';
import { threadFor, phoneOf } from '../wa.js';
import { view } from '../access.js';
const mine = async (tx, p, a) => { const r = await tx.must(p.id, 'agentAction', 'ההצעה'); need(a.owner || r.data.by === a.id, 'ההצעה הזו שייכת למישהו אחר', 'denied'); tx.expect(r, p.baseRev); need(r.data.status === 'waiting', 'ההצעה כבר טופלה', 'done'); return r; };
const talk = async (tx, p, a) => { const t = await tx.must(p.id, 'thread', 'השיחה'); a.require('comm', { venue: t.venue }); if (!view(a, t)) throw new Err('missing', 'השיחה לא נמצאה', 404); need(t.data.channel === 'wa', 'השיחה הזו לא מוואטסאפ'); return t; };
async function template(tx, name, vars) { const t = (await settingsOf(tx)).wa.templates.find(x => x.name === name); need(t, 'התבנית לא נמצאה'); const n = new Set(t.text.match(/\{\{\d+\}\}/g) || []).size, v = (vars || []).map(x => str(x, 300)); need(v.length === n && v.every(Boolean), 'צריך למלא את כל השדות בתבנית'); return { tpl: { name: t.name, lang: t.lang, vars: v }, text: t.text.replace(/\{\{(\d+)\}\}/g, (_, i) => v[i - 1] ?? '') }; }
export const agent = {
  async 'agent.settings'(tx, p, a) {
    a.require('policy'); const old = await tx.get('agentset'); if (old) tx.expect(old, p.baseRev); const w = p.wa || {}, acts = Object.fromEntries(Object.keys(ACTS).map(k => [k, p.acts?.[k] === 'off' ? 'off' : 'ask'])); need(['off', 'draft', 'auto'].includes(w.mode || 'draft'), 'מצב לא מוכר'); need(Array.isArray(w.templates || []), 'תבניות לא תקינות'); const names = new Set();
    const templates = (w.templates || []).slice(0, 50).map(t => { const o = { name: str(t.name, 120), lang: str(t.lang, 10) || 'he', text: str(t.text, 1000) }; need(/^[a-z0-9_]+$/.test(o.name), 'שם תבנית הוא אותיות קטנות באנגלית, ספרות וקו תחתון'); need(!names.has(o.name), 'שם תבנית מופיע פעמיים'); names.add(o.name); need(o.text, 'צריך את נוסח התבנית'); const v = [...new Set((o.text.match(/\{\{\d+\}\}/g) || []).map(x => +x.slice(2, -2)))].sort((x, y) => x - y); need(v.every((x, i) => x === i + 1), 'השדות בתבנית צריכים להיות {{1}}, {{2}} וכן הלאה'); return o; });
    tx.put('agentSet', 'agentset', { ...DEFAULTS, on: p.on !== false, acts, limit: p.limit === '' || p.limit == null ? null : int(p.limit, 'מגבלה חודשית'), wa: { mode: w.mode || 'draft', money: !!w.money, facts: str(w.facts, 6000), manager: w.manager ? await assignable(tx, w.manager, 'comm') : null, templates } }, { prev: old });
  },
  async 'agent.approve'(tx, p, a) {
    const r = await mine(tx, p, a), k = ACTS[r.data.kind]; need(k && (await settingsOf(tx)).acts[r.data.kind] !== 'off', 'הפעולה הזו כבויה בהגדרות הסוכן'); const change = Object.fromEntries(Object.keys(k.edit).filter(f => p.edits && f in p.edits).map(f => [f, p.edits[f]])), payload = { ...r.data.payload, ...change };
    const out = (await k.run(tx, payload, a)) || {}, link = k.link(out, payload); tx.set(r, { payload, title: String(payload.title || payload.name || payload.audience || payload.text || r.data.title).slice(0, 160), status: 'done', result: { id: out.id || null, link }, doneBy: a.id, doneAt: tx.now, changed: Object.keys(change).some(f => (change[f] ?? '') !== (r.data.payload[f] ?? '')) }); return { id: out.id, link };
  },
  async 'agent.reject'(tx, p, a) { const r = await mine(tx, p, a); tx.set(r, { status: 'rejected', reason: str(p.reason, 300), doneBy: a.id, doneAt: tx.now }); },
  async 'wa.reply'(tx, p, a) {
    const t = await talk(tx, p, a); if (p.baseRev != null && p.draft) tx.expect(t, p.baseRev); let text = str(p.text, 4000), tpl = null; if (p.template) { need(!t.data.optOut, 'האדם ביקש לא לקבל הודעות יזומות', 'optout'); ({ text, tpl } = await template(tx, p.template, p.vars)); } else { need(text, 'צריך לכתוב הודעה'); need(windowOpen(t, tx.now), 'עברו 24 שעות מההודעה האחרונה שלהם. אפשר לשלוח רק תבנית מאושרת.', 'window'); }
    return { id: say(tx, t, text, { by: a.id, tpl, patch: { owner: t.data.owner || a.id, ...(!p.draft && { human: true }) } }) };
  },
  async 'wa.start'(tx, p, a) { a.require('comm'); need(p.consent === true, 'אפשר לכתוב ראשונים רק למי שהסכים לקבל מאיתנו הודעות'); const t = await threadFor(tx, { phone: phoneOf(p.phone), name: str(p.name, 120) }); need(view(a, t), 'השיחה עם המספר הזה חסויה', 'denied'); need(!t.data.optOut, 'האדם ביקש לא לקבל הודעות יזומות', 'optout'); const { text, tpl } = await template(tx, p.template, p.vars); say(tx, t, text, { by: a.id, tpl, patch: { owner: t.data.owner || a.id, consent: { by: a.id, at: tx.now } } }); return { id: t.id }; },
  async 'wa.drop'(tx, p, a) { const t = await talk(tx, p, a); tx.expect(t, p.baseRev); tx.set(t, { draft: null, human: true }); },
  async 'wa.human'(tx, p, a) { const t = await talk(tx, p, a); tx.set(t, { human: !!p.human, owner: t.data.owner || a.id, ...(p.human && { draft: null }) }); },
  async 'wa.seen'(tx, p, a) { const t = await talk(tx, p, a); if (t.data.unread) tx.set(t, { unread: 0 }); },
  // Who the person really is. A team member gets their own access in the chat, so only someone who manages members may decide it.
  async 'wa.identity'(tx, p, a) {
    const t = await talk(tx, p, a); tx.expect(t, p.baseRev); if (!p.linkId) return void tx.set(t, { verified: false, linkId: null }); need(str(p.how, 200), 'צריך לציין איך הזיהוי אומת'); const r = await tx.must(p.linkId, null, 'הכרטיס'); need(['customer', 'supplier', 'member'].includes(r.type), 'כרטיס לא מתאים'); if (r.type === 'member') { a.require('members'); need(r.data.status === 'active', 'המשתמש לא פעיל'); need(r.data.role !== 'role_owner' || a.owner, 'רק בעלים יכול לאשר בעלים', 'denied'); }
    tx.set(t, { linkId: r.id, kind: r.type === 'member' ? (r.data.role === 'role_owner' ? 'manager' : 'worker') : r.type, verified: { by: a.id, at: tx.now, how: str(p.how, 200), ...(r.type !== 'supplier' && { [r.type]: r.id }), until: new Date(Date.parse(tx.now) + 90 * 864e5).toISOString() } });
  },
  async 'wa.code'(tx, p, a) { const code = String(10_000_000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90_000_000)); tx.extra.push(['DELETE FROM wa_codes WHERE biz=? AND member=?', [tx.biz, a.id]], ['INSERT INTO wa_codes(code,biz,member,until) VALUES(?,?,?,?)', [code, tx.biz, a.id, new Date(Date.parse(tx.now) + 6e5).toISOString()]]); return { code }; },
};
