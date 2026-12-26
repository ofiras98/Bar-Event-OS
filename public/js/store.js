import { Local } from '/shared/local.js';
import { addDays } from '/shared/calc.js';
export const S = { me: null, account: null, businesses: [], invites: [], biz: null, policy: '', seq: 0, notes: [], today: '', state: 'loading', last: 0, local: null, ranges: new Set(), pending: 0 };
const recs = new Map(), types = new Map(), subs = new Set(), waiters = [];
export const on = f => (subs.add(f), () => subs.delete(f));
export const changed = () => subs.forEach(f => f());
const add = r => { recs.set(r.id, r); if (!types.has(r.type)) types.set(r.type, new Map()); types.get(r.type).set(r.id, r); };
const drop = id => { const r = recs.get(id); if (r) { recs.delete(id); types.get(r.type).delete(id); } };
export const by = id => recs.get(id) || null;
export const all = (type, f) => { const a = [...(types.get(type)?.values() || [])]; return f ? a.filter(f) : a; };
export const nm = (id, alt = '—') => recs.get(id)?.data.name || recs.get(id)?.data.title || alt;
export const can = (p, venue) => !!S.me && (S.me.perms.includes('*') || S.me.perms.includes(p)) && (!venue || !S.me.venues.length || S.me.venues.includes(venue));
export const canAny = (ps, v) => ps.some(p => can(p, v));
export const pref = k => all('pref')[0]?.data[k];
export class ApiError extends Error { constructor(e, status) { super(e.message); this.code = e.code; this.details = e.details; this.status = status; } }
export async function api(method, path, body, ms = 30000) {
  let r; try { r = await fetch(path, { method, credentials: 'same-origin', signal: AbortSignal.timeout(ms), headers: body ? { 'content-type': 'application/json', 'x-orchestra': '1' } : {}, body: body && JSON.stringify(body) }); }
  catch { throw new ApiError({ code: 'network', message: 'אין חיבור לשרת כרגע' }, 0); }
  const o = await r.json().catch(() => ({ error: { code: 'network', message: 'השרת לא זמין כרגע' } })); if (!r.ok || o.error) throw new ApiError(o.error || { code: 'server', message: 'השרת לא זמין כרגע' }, r.status); return o;
}
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== ''));
export const query = (name, p = {}) => api('GET', `/api/q/${name}?` + qs({ biz: S.biz, ...p }));
export const fileUrl = id => `/api/files/${id}?biz=${S.biz}`;
export function reset() { recs.clear(); types.clear(); S.seq = 0; S.policy = ''; S.ranges.clear(); }
let busy = null, timer = 0, fails = 0;
export function sync() {
  return (busy ||= (async () => {
    try {
      const win = S.seq ? null : addDays(new Date().toISOString().slice(0, 10), -100); let change = false;
      for (;;) {
        const r = await api('GET', '/api/sync?' + qs({ biz: S.biz, since: S.seq, policy: S.policy, win }));
        if (r.reset) { reset(); busy = null; return sync(); }
        r.records.forEach(add); r.gone.forEach(drop); if (r.records.length || r.gone.length || !S.me || JSON.stringify(r.notes) !== JSON.stringify(S.notes)) change = true;
        Object.assign(S, { seq: r.seq, policy: r.policy, me: r.me, notes: r.notes, today: r.today }); S.local ||= new Local(localStorage, S.biz, S.me.id); if (!r.more) break;
      }
      if (S.state !== 'ok') change = true; S.state = 'ok'; S.last = Date.now(); fails = 0; if (change) changed(); if (S.pending || S.local.list('q').length) flush();
    } catch (e) { fails++; const st = e.status === 401 ? 'auth' : e.status === 403 ? 'denied' : 'offline'; if (S.state !== st) { S.state = st; S.why = e.message; changed(); } } finally { busy = null; clearTimeout(timer); if (!['auth', 'denied'].includes(S.state)) timer = setTimeout(sync, S.state === 'ok' ? (document.hidden ? 30000 : 4000) : Math.min(30000, 2000 * 2 ** fails)); }
  })());
}
export function stop() { clearTimeout(timer); }
export async function range(p) { const k = JSON.stringify(p); if (S.ranges.has(k)) return; S.ranges.add(k); try { let after = 0, any = false; do { const r = await query('range', { ...p, after }); r.records.forEach(x => { if (!recs.has(x.id) || recs.get(x.id).rev < x.rev) { add(x); any = true; } }); after = r.after; } while (after); if (any) changed(); } catch (e) { S.ranges.delete(k); throw e; } }
export const rid = () => crypto.randomUUID();
const TRANSIENT = e => e.code === 'network' || e.status === 503 || e.status === 429 || e.status >= 500;
const send = q => api('POST', '/api/cmd', { requestId: q.rid, businessId: S.biz, actorId: S.me.id, policy: S.policy, type: q.type, payload: q.payload });
// Every action is retried with the same id. "queue" actions are independent facts that may wait for the network.
export async function run(type, payload, { queue = false, label = '', id = rid() } = {}) {
  const q = { rid: id, type, payload, label }; if (queue) { S.local.put('q', id, q); S.pending++; }
  for (let i = 0; ; i++) {
    try { const r = await send(q); if (queue) { S.local.del('q', id); S.pending--; } await sync(); return r; }
    catch (e) { if (!TRANSIENT(e)) { if (queue) { S.local.del('q', id); S.pending--; } throw e; } if (i < 2) { await new Promise(r => setTimeout(r, 350 * 2 ** i + Math.random() * 200)); continue; } if (queue) { S.pending--; changed(); setTimeout(flush, 3000); return { queued: true }; } throw e; }
  }
}
let flushing = false, wait = 2000;
export async function flush() {
  if (flushing || !S.local) return; flushing = true;
  try { for (const it of S.local.list('q')) { const q = it.v; if (q.stuck || Date.now() - it.at < 3000) continue; try { await send(q); S.local.del('q', q.rid); wait = 2000; changed(); } catch (e) { if (TRANSIENT(e)) { wait = Math.min(60000, wait * 2); setTimeout(flush, wait); break; } S.local.put('q', q.rid, { ...q, stuck: { code: e.code, message: e.message, details: e.details } }); changed(); } } } finally { flushing = false; }
}
export const unsent = () => S.local?.list('q').map(x => x.v) || [];
export const discard = id => { S.local.del('q', id); changed(); };
addEventListener('online', () => sync()); document.addEventListener('visibilitychange', () => { if (!document.hidden && S.biz && S.me) sync(); });
export { waiters };
