// WhatsApp Business: receives signed events, keeps every conversation, and sends only what was queued by a person or by an allowed automatic answer.
import { Tx, Err, uid, need } from './tx.js';
import { act, say, answerThread, leader, windowOpen } from './agent.js';
import { settingsOf } from './actions.js';
import { view } from './access.js';
const te = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export async function sign(secret, body) { return hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), body)); }
const WHY = { 131047: 'עברו 24 שעות מההודעה האחרונה שלהם. אפשר לשלוח רק תבנית מאושרת.', 131026: 'המספר הזה לא יכול לקבל את ההודעה בוואטסאפ.', 131049: 'וואטסאפ בחרה לא למסור את ההודעה כדי לא להעמיס על הנמען.', 131050: 'הנמען ביקש לא לקבל הודעות שיווק.', 131056: 'נשלחו יותר מדי הודעות לאותו אדם בזמן קצר.', 130429: 'נשלחו יותר מדי הודעות בזמן קצר.', 190: 'וואטסאפ לא מקבלת את מפתח החיבור. צריך לחדש אותו בהגדרות השרת.', 132001: 'התבנית לא קיימת או לא אושרה אצל Meta.', 132000: 'מספר השדות בתבנית לא מתאים.', 131042: 'יש בעיה באמצעי התשלום בחשבון של Meta.' };
const why = e => WHY[e?.code] || (e?.code ? `וואטסאפ החזירה שגיאה ${e.code}` : 'השליחה נכשלה');
export function waOf({ token, phoneId, secret, verify, biz, version = 'v26.0', baseURL = 'https://graph.facebook.com' }) {
  if (!token || !phoneId || !secret || !verify) return null;
  return { kind: 'live', phoneId, secret, verify, biz, async send(m) {
    const to = m.phone ? { to: m.phone } : { recipient: m.user }, body = { messaging_product: 'whatsapp', recipient_type: 'individual', ...to, biz_opaque_callback_data: m.id, ...(m.tpl ? { type: 'template', template: { name: m.tpl.name, language: { code: m.tpl.lang }, ...(m.tpl.vars?.length && { components: [{ type: 'body', parameters: m.tpl.vars.map(text => ({ type: 'text', text })) }] }) } } : { type: 'text', text: { body: m.text, preview_url: false } }) };
    const r = await fetch(`${baseURL}/${version}/${phoneId}/messages`, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }), o = await r.json().catch(() => null), id = o?.messages?.[0]?.id;
    if (r.ok && id) return { id }; if (o?.error || (r.status >= 400 && r.status < 500)) throw new Err('wa', why(o?.error), 422); throw new Error('no clear answer ' + r.status);
  } };
}
async function bizOf(env) { if (env.wa.biz) return env.wa.biz; const l = await env.db.all("SELECT id FROM records WHERE type='business' LIMIT 2"); return l.length === 1 ? l[0].id : null; }
const digits = p => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('00') ? d.slice(2) : /^0\d{8,9}$/.test(d) ? '972' + d.slice(1) : d; };
export const phoneOf = p => { const d = digits(p); need(/^\d{8,15}$/.test(d), 'מספר הטלפון לא תקין'); return d; };
// A phone number only suggests who this is. It never proves it.
async function guess(tx, phone) {
  if (!phone) return null; for (const [type, kind] of [['member', 'worker'], ['supplier', 'supplier'], ['customer', 'customer']]) { const l = (await tx.list(type)).filter(r => digits(r.data.phone) === phone && r.data.status !== 'off'); if (l.length === 1) return { id: l[0].id, name: l[0].data.name, kind: kind === 'worker' && l[0].data.role === 'role_owner' ? 'manager' : kind }; } return null;
}
export async function threadFor(tx, { phone, user, name }) {
  const keys = [user && 'wa:u:' + user, phone && 'wa:p:' + phone].filter(Boolean); need(keys.length, 'אין זיהוי לפונה'); let id = null; const have = new Map(); for (const k of keys) { const [r] = await tx.db.all('SELECT record FROM uniques WHERE biz=? AND k=?', [tx.biz, k]); if (r) { have.set(k, r.record); id ||= r.record; } }
  const old = id && (await tx.get(id)); if (old) { for (const k of keys) if (!have.has(k)) await tx.unique(k, id, 'x'); const wa = { phone: old.data.wa.phone || phone || null, user: user || old.data.wa.user || null }; if (JSON.stringify(wa) !== JSON.stringify(old.data.wa)) return tx.set(old, { wa, phone: wa.phone ? '+' + wa.phone : old.data.phone }); return old; }
  id = uid('thr'); for (const k of keys) await tx.unique(k, id, 'x'); const g = await guess(tx, phone); return tx.put('thread', id, { messages: [], channel: 'wa', wa: { phone: phone || null, user: user || null }, name: String(name || g?.name || (phone ? '+' + phone : 'פונה מוואטסאפ')).slice(0, 120), phone: phone ? '+' + phone : '', kind: g?.kind || 'new', guess: g, subject: '', linkId: null, verified: false, owner: null, status: 'open', confidential: false, human: false, optOut: false, unread: 0, lastIn: null, last: null, draft: null, taskId: null });
}
const LABEL = { image: 'תמונה', document: 'קובץ', audio: 'הודעה קולית', voice: 'הודעה קולית', video: 'סרטון', sticker: 'מדבקה', location: 'מיקום', contacts: 'איש קשר', order: 'הזמנה', unsupported: 'הודעה שלא נתמכת' };
const textOf = m => { const t = m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title; if (t) return String(t).slice(0, 4000); const c = m[m.type]?.caption; return `[${LABEL[m.type] || 'הודעה מסוג אחר'}]${c ? ' ' + String(c).slice(0, 3000) : ''}`; };
const when = t => { const d = new Date(Number(t) * 1000); return Number.isFinite(+d) && +d <= Date.now() + 6e4 && +d > 1e12 ? d.toISOString() : new Date().toISOString(); };
const log = (tx, t, o) => tx.extra.push(['INSERT INTO chat(id,biz,thread,dir,kind,text,by,state,ref,at,upd) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [uid('msg'), tx.biz, t.id, o.dir, o.kind, o.text, o.by || null, o.state, o.ref, tx.now, tx.now]]);
const seen = async (tx, ref) => (await tx.db.all('SELECT id FROM chat WHERE biz=? AND ref=?', [tx.biz, ref])).length > 0;
async function incoming(env, biz, m, contact) {
  if (typeof m?.id !== 'string' || ['reaction', 'system', 'ephemeral', 'edit', 'revoke'].includes(m.type)) return null; const num = /^\d{6,15}$/, phone = [m.from, contact?.wa_id].find(x => num.test(x || '')) || null, user = m.from_user_id || contact?.user_id || (m.from && !num.test(m.from) ? m.from : null);
  if (!phone && !user) return null; let answer = null;
  const done = await act(env.db, biz, 'wa.in', async tx => {
    answer = null; if (await seen(tx, m.id)) return false; let t = await threadFor(tx, { phone, user, name: contact?.profile?.name || contact?.username || m.username }), text = textOf(m); const d = t.data, at = when(m.timestamp), set = await settingsOf(tx), n = { lastIn: d.lastIn > at ? d.lastIn : at, status: 'open', draft: null, unread: (d.unread || 0) + 1, ...(d.status === 'closed' && { human: false }) }, code = /^(?:קוד\s*)?(\d{8})$/.exec(text.trim())?.[1], reply = x => say(tx, t, x, { by: 'system', patch: { ...n, status: 'waiting' } });
    if (code) text = '[קוד חיבור]'; log(tx, t, { dir: 'in', kind: m.type || 'text', text, state: 'in', ref: m.id });
    if (code) {
      const tries = (d.tries?.at > new Date(Date.now() - 36e5).toISOString() && d.tries.n) || 0, [c] = tries < 5 ? await tx.db.all('SELECT * FROM wa_codes WHERE biz=? AND code=? AND until>?', [biz, code, tx.now]) : []; n.tries = { n: tries + 1, at: tx.now }; const mem = c && (await tx.get(c.member));
      if (mem?.data.status === 'active') { tx.extra.push(['DELETE FROM wa_codes WHERE code=?', [code]]); Object.assign(n, { kind: mem.data.role === 'role_owner' ? 'manager' : 'worker', linkId: mem.id, tries: null, verified: { member: mem.id, by: mem.id, at: tx.now, how: 'קוד מהאפליקציה', until: new Date(Date.now() + 90 * 864e5).toISOString() } }); reply(`${mem.data.name}, הוואטסאפ חובר לחשבון שלך במערכת.`); } else reply(tries >= 5 ? 'יותר מדי ניסיונות. אפשר לנסות שוב בעוד שעה.' : 'הקוד לא נכון או שפג תוקפו. אפשר לקבל קוד חדש באפליקציה.'); return {};
    }
    if (/^(הסר|הסירו אותי|הסירו|stop|unsubscribe)[.!]?$/i.test(text.trim())) { n.optOut = true; reply('הוסרת מהרשימה. לא נשלח לך הודעות יזומות.'); return {}; }
    tx.set(t, { ...n, last: { dir: 'in', text: text.slice(0, 120), at: tx.now } }); const quiet = !env.brain || !set.on || set.wa.mode === 'off' || d.human || d.optOut; if (quiet) { const to = d.owner || (await leader(tx, set)); if (to) tx.notify({ member: to, title: 'הודעה בוואטסאפ: ' + t.data.name, link: '#/comm/' + t.id, level: 'attention', dedupe: `wa:${t.id}:${tx.now.slice(0, 13)}` }); } else answer = t.id; return {};
  }, 'system'); return done && answer;
}
// Sent from the phone itself: a person took over, so the assistant steps back.
const echo = (env, biz, m) => (typeof m?.id !== 'string' || !(m.to || m.to_user_id) || ['edit', 'revoke', 'reaction'].includes(m.type) ? null : act(env.db, biz, 'wa.echo', async tx => { if (await seen(tx, m.id)) return false; const num = /^\d{6,15}$/.test(m.to || ''), t = await threadFor(tx, { phone: num ? m.to : null, user: m.to_user_id || (num ? null : m.to) }), text = textOf(m); log(tx, t, { dir: 'out', kind: m.type || 'text', text, by: 'phone', state: 'sent', ref: m.id }); tx.set(t, { human: true, draft: null, unread: 0, status: 'waiting', firstReply: t.data.firstReply || tx.now, last: { dir: 'out', text: text.slice(0, 120), at: tx.now } }); }, 'system'));
const RANK = { sent: 1, delivered: 2, read: 3, failed: 2 }, NOW_RANK = "CASE state WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END";
async function status(env, biz, x) {
  const k = RANK[x?.status]; if (!k || typeof x.id !== 'string') return; const now = new Date().toISOString(), own = String(x.biz_opaque_callback_data || ''), err = x.status === 'failed' ? why(x.errors?.[0]) : null;
  await env.db.batch([[`UPDATE chat SET state=?, err=?, ref=?, upd=? WHERE biz=? AND dir='out' AND (ref=? OR id=?) AND ${NOW_RANK}<?`, [x.status, err, x.id, now, biz, x.id, own, k]]]);
  if (err) { const [r] = await env.db.all('SELECT id,thread FROM chat WHERE biz=? AND ref=?', [biz, x.id]); if (r) await act(env.db, biz, 'wa.failed', async tx => { const t = await tx.get(r.thread), to = t?.data.owner || (await leader(tx, await settingsOf(tx))); if (to) tx.notify({ member: to, title: `הודעה ל${t.data.name} לא נמסרה`, link: '#/comm/' + r.thread, level: 'attention', dedupe: 'wf:' + r.id }); }, 'system'); }
}
// The address Meta calls. Nothing is read from a request whose signature does not match.
export async function hook(req, env, Q) {
  const w = env.wa, no = c => new Response('', { status: c }); if (!w) return no(404); const u = new URL(req.url).searchParams;
  if (req.method === 'GET') return u.get('hub.mode') === 'subscribe' && same(u.get('hub.verify_token') || '', w.verify) ? new Response(String(u.get('hub.challenge') || '').slice(0, 200).replace(/[^\w-]/g, ''), { headers: { 'content-type': 'text/plain' } }) : no(403);
  if (req.method !== 'POST') return no(405); if (Number(req.headers.get('content-length')) > 1e6) return no(413); const raw = new Uint8Array(await req.arrayBuffer()); if (raw.length > 1e6) return no(413); if (!same(String(req.headers.get('x-hub-signature-256') || ''), 'sha256=' + (await sign(w.secret, raw)))) return no(401);
  let b; try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { return no(400); } const biz = await bizOf(env); if (!biz) { console.error('wa: WA_BIZ is missing'); return no(200); }
  const list = x => (Array.isArray(x) ? x : []), wait = new Set();
  for (const e of list(b?.entry)) for (const c of list(e?.changes)) { const v = c?.value; if (String(v?.metadata?.phone_number_id) !== String(w.phoneId)) continue;
    if (c.field === 'messages') { for (const m of list(v.messages)) { const t = await incoming(env, biz, m, list(v.contacts).find(k => k?.wa_id === m?.from || (k?.user_id && k.user_id === m?.from_user_id)) || list(v.contacts)[0]); if (t) wait.add(t); } for (const x of list(v.statuses)) await status(env, biz, x); }
    else if (c.field === 'smb_message_echoes') for (const m of list(v.message_echoes)) await echo(env, biz, m); }
  const work = (async () => { await flush(env, biz); for (const t of wait) { await answerThread(env, biz, t, Q); await flush(env, biz); } })().catch(e => console.error('wa', e?.stack || e)); env.defer ? env.defer(work) : void work; return new Response('ok');
}
// Sends what is queued. A message is claimed first, so two servers never send it twice, and an unclear answer is never retried by itself.
export async function flush(env, biz) {
  const { db, wa } = env; if (!wa) return; const claim = uid('c'), q = await db.all("SELECT id FROM chat WHERE biz=? AND state='queued' ORDER BY at, rowid LIMIT 20", [biz]);
  for (const { id } of q) {
    const now = () => new Date().toISOString(); await db.batch([["UPDATE chat SET state='sending', claim=?, upd=? WHERE id=? AND state='queued'", [claim, now(), id]]]); const [m] = await db.all('SELECT * FROM chat WHERE id=? AND claim=?', [id, claim]); if (!m) continue; const [r] = await db.all('SELECT data FROM records WHERE biz=? AND id=?', [biz, m.thread]), t = JSON.parse(r.data);
    try { const o = await wa.send({ id, text: m.text, tpl: m.tpl && JSON.parse(m.tpl), phone: t.wa.phone, user: t.wa.user }); await db.batch([[`UPDATE chat SET ref=?, upd=?, state=CASE WHEN state='sending' THEN 'sent' ELSE state END WHERE id=?`, [o.id, now(), id]]]); }
    catch (e) { if (!(e instanceof Err)) console.error('wa send', String(e?.message).slice(0, 200)); await db.batch([["UPDATE chat SET state=?, err=?, upd=? WHERE id=? AND state='sending'", [e instanceof Err ? 'failed' : 'unknown', e instanceof Err ? e.message : 'לא קיבלנו תשובה ברורה מוואטסאפ. צריך לבדוק בטלפון אם ההודעה יצאה לפני ששולחים שוב.', now(), id]]]); }
  }
}
export async function tidy(env, biz) { const old = new Date(Date.now() - 6e5).toISOString(); await env.db.batch([["UPDATE chat SET state='unknown', err='השליחה נקטעה. צריך לבדוק בטלפון אם ההודעה יצאה.' WHERE biz=? AND state='sending' AND upd<?", [biz, old]], ["UPDATE agent_runs SET status='failed', err='העבודה נקטעה' WHERE biz=? AND status='running' AND at<?", [biz, old]], ['DELETE FROM wa_codes WHERE until<?', [new Date().toISOString()]]]); await flush(env, biz); }
export const waQ = {
  async chat(tx, a, q) { const t = await tx.must(q.id, 'thread', 'השיחה'); if (!view(a, t)) throw new Err('missing', 'השיחה לא נמצאה', 404); const rows = await tx.db.all('SELECT rowid n,id,dir,kind,text,by,state,err,at,upd FROM chat WHERE biz=? AND thread=? AND rowid<? ORDER BY rowid DESC LIMIT 60', [tx.biz, t.id, Number(q.before) || 1e15]); return { rows: rows.reverse(), more: rows.length === 60 ? rows[0].n : null, open: windowOpen(t, tx.now) }; },
  async walog(tx, a, q) { a.require('comm'); const st = ['failed', 'unknown', 'queued', 'read', 'in'].includes(q.state) ? q.state : null, rows = await tx.db.all(`SELECT rowid n,id,thread,dir,kind,text,by,state,err,at,upd FROM chat WHERE biz=? AND rowid<? ${st ? 'AND state=?' : ''} ORDER BY rowid DESC LIMIT 60`, [tx.biz, Number(q.before) || 1e15, ...(st ? [st] : [])]), out = []; for (const r of rows) { const t = await tx.get(r.thread); if (t && view(a, t)) out.push({ ...r, name: t.data.name }); } return { rows: out, next: rows.length === 60 ? rows.at(-1).n : null }; },
  async wastate(tx, a) { a.require('comm'); const e = tx.env, since = new Date(Date.parse(tx.now) - 30 * 864e5).toISOString(), l = await tx.db.all('SELECT dir, state, count(*) n, max(at) at FROM chat WHERE biz=? AND at>=? GROUP BY dir, state', [tx.biz, since]), n = f => l.filter(f).reduce((t, x) => t + x.n, 0), last = d => l.filter(x => x.dir === d).map(x => x.at).sort().at(-1) || null, set = await settingsOf(tx); return { kind: e.wa?.kind || null, brain: e.brain?.kind || null, mode: set.on ? set.wa.mode : 'off', in: n(x => x.dir === 'in'), out: n(x => x.dir === 'out'), read: n(x => x.state === 'read'), failed: n(x => ['failed', 'unknown'].includes(x.state)), lastIn: last('in'), lastOut: last('out'), auto: (await tx.db.all("SELECT count(*) n FROM chat WHERE biz=? AND at>=? AND by='agent'", [tx.biz, since]))[0].n }; },
};
