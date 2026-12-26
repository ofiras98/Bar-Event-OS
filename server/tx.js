// Optimistic transaction: every record, list and balance a command read is re-checked inside the atomic batch.
// Unrelated saves never collide; a stale read makes the batch fail and the command is re-run from fresh data.
export class Err extends Error {
  constructor(code, message, status = 422, details) { super(message); this.code = code; this.status = status; this.details = details; }
}
export const fail = (code, msg, details) => { throw new Err(code, msg, 422, details); };
export const need = (cond, msg, code = 'invalid') => { if (!cond) throw new Err(code, msg); };
export const uid = p => p + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
// Master data has no business day and is always synchronised. Everything else is indexed by day,
// and stays in the live set while it still needs attention.
const MASTER = new Set(['business', 'company', 'venue', 'bar', 'zone', 'role', 'member', 'template', 'pref', 'product', 'supplier', 'supplierItem', 'recipe', 'customer', 'asset', 'expense', 'integration', 'monthClose', 'job', 'menu', 'stockList', 'agentSet']);
const DONE = { task: ['approved', 'cancelled'], order: ['closed', 'cancelled'], claim: ['settled', 'waived'], fault: ['closed'], thread: ['closed'], transfer: ['received', 'cancelled'], request: ['delivered', 'cancelled'], cashSession: ['verified'], stockCount: ['approved'], event: ['approved', 'cancelled', 'draft', 'option'], receipt: ['approved'], message: ['sent'], benefit: ['settled'], importJob: ['done', 'rejected'], wish: ['done', 'cancelled'], agentAction: ['done', 'rejected', 'expired'] };
export function placement(type, data, now) {
  if (MASTER.has(type)) return { day: null, live: 1 };
  const live = ['invoice', 'credit', 'deal'].includes(type) ? !data.settled : DONE[type] ? !DONE[type].includes(data.status) : false;
  return { day: data.date || data.delivery || data.due || now.slice(0, 10), live: live ? 1 : 0 };
}
const parse = r => ({ ...r, data: JSON.parse(r.data) });

export class Tx {
  constructor(db, biz, actor, now, cmd = 'query') {
    Object.assign(this, { db, biz, actor, now, cmd });
    this.reads = new Map(); this.recs = new Map(); this.lists = []; this.writes = new Map(); this.extra = []; this.guards = []; this.notes = [];
  }
  async get(id) {
    if (!id) return null;
    if (this.writes.has(id)) return this.writes.get(id);
    if (this.recs.has(id)) return this.recs.get(id);
    const [r] = await this.db.all('SELECT * FROM records WHERE biz=? AND id=?', [this.biz, id]);
    const rec = r ? parse(r) : null;
    this.reads.set(id, r ? r.rev : 0); this.recs.set(id, rec);
    return rec;
  }
  async must(id, type, label = 'הרשומה') {
    const r = await this.get(id);
    if (!r || (type && r.type !== type)) throw new Err('missing', `${label} לא נמצאה`, 404);
    return r;
  }
  async list(type, { parent, venue, since, until } = {}) {
    let w = 'biz=? AND type=?'; const p = [this.biz, type];
    if (parent !== undefined) { w += ' AND parent=?'; p.push(parent); }
    if (venue !== undefined) { w += ' AND venue=?'; p.push(venue); }
    if (since) { w += ' AND day>=?'; p.push(since); }
    if (until) { w += ' AND day<=?'; p.push(until); }
    const rows = (await this.db.all(`SELECT * FROM records WHERE ${w} ORDER BY created_at, id`, p)).map(parse);
    this.lists.push([w, p, rows.length, rows.reduce((t, r) => t + r.rev, 0)]);
    const out = new Map(rows.map(r => [r.id, r]));
    for (const r of this.writes.values()) {
      if (r.type === type && (parent === undefined || r.parent === parent) && (venue === undefined || r.venue === venue) && (!since || r.day >= since) && (!until || r.day <= until)) out.set(r.id, r);
      else out.delete(r.id);
    }
    return [...out.values()];
  }
  put(type, id, data, { venue = null, company = null, parent = null, prev = null, reason = null } = {}) {
    const base = this.writes.get(id) || prev;
    const orig = this.writes.get(id)?.base ?? (prev ? prev.rev : 0);
    if (!prev && !this.writes.has(id)) this.reads.set(id, this.reads.get(id) ?? 0);
    const rec = { biz: this.biz, id, type, venue, company, parent, ...placement(type, data, base?.created_at || this.now), base: orig, rev: orig + 1, data, reason,
      created_at: base?.created_at || this.now, created_by: base?.created_by || this.actor, updated_at: this.now, updated_by: this.actor };
    this.writes.set(id, rec);
    return rec;
  }
  set(rec, patch, { reason, ...cols } = {}) {
    return this.put(rec.type, rec.id, { ...rec.data, ...patch }, { venue: rec.venue, company: rec.company, parent: rec.parent, ...cols, prev: rec, reason });
  }
  expect(rec, baseRev) {
    if (baseRev == null) throw new Err('base', 'חסרה גרסת בסיס לעריכה', 400);
    if (rec.rev !== baseRev) throw new Err('conflict', 'הרשומה השתנתה מאז שפתחת אותה', 409, { id: rec.id, rev: rec.rev, current: rec.data, by: rec.updated_by, at: rec.updated_at });
  }
  async unique(k, record, message, code = 'duplicate') {
    const [r] = await this.db.all('SELECT record FROM uniques WHERE biz=? AND k=?', [this.biz, k]);
    if (r && r.record !== record) throw new Err(code, message, 409, { record: r.record });
    if (!r) this.extra.push(['INSERT INTO uniques(biz,k,record) VALUES(?,?,?)', [this.biz, k, record]]);
  }
  release(k, record) { this.extra.push(['DELETE FROM uniques WHERE biz=? AND k=? AND record=?', [this.biz, k, record]]); }
  move(m) {
    if (!m.qty) return;
    if (!Number.isSafeInteger(m.qty)) throw new Err('qty', 'כמות לא תקינה');
    this.extra.push(['INSERT INTO moves(biz,source,product,zone,bucket,qty,unit_cost,kind,venue,company,bdate,doc,at,actor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [this.biz, m.source, m.product, m.zone, m.bucket || 'ok', m.qty, m.cost ?? null, m.kind, m.venue, m.company ?? null, m.date, m.doc ?? null, this.now, this.actor]]);
  }
  async balance(product, zone, bucket = 'ok') {
    const sql = 'SELECT count(*) c, COALESCE(sum(qty),0) s FROM moves WHERE biz=? AND product=? AND zone=? AND bucket=?';
    const p = [this.biz, product, zone, bucket];
    const [r] = await this.db.all(sql, p);
    this.guards.push([`INSERT INTO guard SELECT CASE WHEN (SELECT count(*) FROM moves WHERE biz=? AND product=? AND zone=? AND bucket=?)=? THEN 1 ELSE 0 END`, [...p, r.c]]);
    return r.s;
  }
  async moves(where = '', p = []) { return this.db.all(`SELECT * FROM moves WHERE biz=? ${where} ORDER BY n`, [this.biz, ...p]); }
  notify({ member = null, title, link = null, level = 'info', dedupe }) {
    this.extra.push(['INSERT OR IGNORE INTO outbox(id,biz,dedupe,member,title,link,level,status,at) VALUES(?,?,?,?,?,?,?,?,?)',
      [uid('n'), this.biz, dedupe || uid('d'), member, title, link, level, 'pending', this.now]]);
  }
  linkFile(id, rec) { if (id) this.extra.push(['UPDATE files SET rec=? WHERE id=? AND biz=? AND by=? AND rec IS NULL', [rec, id, this.biz, this.actor]]); }
  statements(request) {
    const s = [];
    const checks = {}; for (const [id, rev] of this.reads) checks[id] = rev;
    for (const r of this.writes.values()) checks[r.id] = r.base;
    s.push([`INSERT INTO guard SELECT CASE WHEN (SELECT count(*) FROM json_each(?) j LEFT JOIN records r ON r.biz=? AND r.id=j.key WHERE COALESCE(r.rev,0)<>j.value)=0 THEN 1 ELSE 0 END`, [JSON.stringify(checks), this.biz]]);
    for (const [w, p, c, sm] of this.lists) s.push([`INSERT INTO guard SELECT CASE WHEN (SELECT count(*)||':'||COALESCE(sum(rev),0) FROM records WHERE ${w})=? THEN 1 ELSE 0 END`, [...p, c + ':' + sm]]);
    s.push(...this.guards, ['DELETE FROM guard']);
    for (const r of this.writes.values()) {
      const d = JSON.stringify(r.data);
      s.push(['INSERT INTO record_versions(biz,id,rev,data,actor,cmd,reason,at) VALUES(?,?,?,?,?,?,?,?)', [r.biz, r.id, r.rev, d, this.actor, this.cmd, r.reason ?? null, this.now]]);
      s.push([`INSERT INTO records(biz,id,type,venue,company,parent,day,live,rev,seq,data,created_at,created_by,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?,?,(SELECT max(seq) FROM record_versions),?,?,?,?,?)
        ON CONFLICT(biz,id) DO UPDATE SET venue=excluded.venue,company=excluded.company,parent=excluded.parent,day=excluded.day,live=excluded.live,rev=excluded.rev,seq=excluded.seq,data=excluded.data,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
        [r.biz, r.id, r.type, r.venue, r.company, r.parent, r.day, r.live, r.rev, d, r.created_at, r.created_by, r.updated_at, r.updated_by]]);
    }
    s.push(...this.extra);
    if (request) {
      s.push(['INSERT INTO requests(biz,actor,rid,cmd,result,at) VALUES(?,?,?,?,?,?)', [this.biz, this.actor, request.rid, this.cmd, JSON.stringify(request.result), this.now]]);
      s.push(['INSERT INTO log(biz,at,actor,cmd,rid,result) VALUES(?,?,?,?,?,?)', [this.biz, this.now, this.actor, this.cmd, request.rid, 'ok']]);
    }
    return s;
  }
}
export const isRace = e => /constraint|locked|busy/i.test(String(e?.message)) && !(e instanceof Err);
