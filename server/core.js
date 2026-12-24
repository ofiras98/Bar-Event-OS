import { Tx, Err, isRace } from './tx.js';
import { Access } from './access.js';
import { COMMANDS } from './commands/index.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function loadAccess(tx, account, mfa) {
  const [ix] = await tx.db.all('SELECT member FROM member_index WHERE biz=? AND account=?', [tx.biz, account]);
  if (!ix) throw new Err('denied', 'אין לך גישה לעסק הזה', 403);
  const member = await tx.get(ix.member), business = await tx.get(tx.biz), role = await tx.get(member.data.role);
  const a = new Access({ member, role, business, mfa });
  if (!a.active()) throw new Err('suspended', 'הגישה שלך לעסק הזה אינה פעילה', 403, { status: member.data.status });
  tx.actor = member.id;
  a.policy = member.rev + '.' + (role?.rev || 0) + '.' + business.rev;
  return a;
}
export async function runCommand(db, session, body, { sleepMs = 6 } = {}) {
  const { requestId, businessId, type, payload = {}, actorId } = body || {};
  if (!requestId || typeof requestId !== 'string' || requestId.length > 80) throw new Err('request', 'חסר מזהה פעולה', 400);
  const cmd = Object.hasOwn(COMMANDS, type) ? COMMANDS[type] : null;
  if (!cmd) throw new Err('command', 'פעולה לא מוכרת', 400);
  for (let i = 0; ; i++) {
    const tx = new Tx(db, businessId, null, new Date().toISOString(), type);
    const a = await loadAccess(tx, session.id, !!session.mfa);
    if (actorId && actorId !== a.id) throw new Err('actor', 'המשתמש המחובר השתנה. הטיוטה נשמרה למשתמש המקורי.', 403);
    const [done] = await db.all('SELECT cmd, result FROM requests WHERE biz=? AND actor=? AND rid=?', [businessId, a.id, requestId]);
    if (done) {
      if (done.cmd !== type) throw new Err('request', 'מזהה הפעולה כבר שימש לפעולה אחרת', 409);
      return { ...JSON.parse(done.result), replay: true };
    }
    const out = (await cmd(tx, payload, a)) || {};
    const revs = {}; for (const r of tx.writes.values()) revs[r.id] = r.rev;
    const result = { ok: true, ...out, revs };
    try { await db.batch(tx.statements({ rid: requestId, result })); return result; }
    catch (e) {
      if (!isRace(e)) throw e;
      if (i >= 40) throw new Err('busy', 'השמירה עמוסה כרגע. הפעולה תישלח שוב אוטומטית.', 503);
      await sleep(Math.random() * sleepMs * Math.min(i + 1, 12));
    }
  }
}
