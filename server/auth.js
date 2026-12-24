import { Err, need, uid } from './tx.js';
const te = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(x => parseInt(x, 16)));
export const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? te.encode(s) : s));
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const ITER = 100000; // the ceiling Workers allows for PBKDF2
async function derive(pw, salt, iter) {
  const k = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations: iter }, k, 256));
}
export async function hashPass(pw) { const s = rand(16); return `${ITER}.${s}.${await derive(pw, s, ITER)}`; }
const same = (a, b) => { let x = a.length ^ b.length; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return x === 0; };
export async function checkPass(pw, stored) { const [i, s, h] = stored.split('.'); return same(await derive(pw, s, Number(i)), h); }

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotp = () => [...crypto.getRandomValues(new Uint8Array(32))].map(x => B32[x & 31]).join('');
export async function totpAt(secret, step) {
  let bits = ''; for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = new Uint8Array(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = new DataView(new ArrayBuffer(8)); msg.setUint32(4, step);
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg.buffer)); const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
async function totpOk(secret, code) {
  const s = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) if (same(await totpAt(secret, s + d), String(code || ''))) return true;
  return false;
}
const normEmail = e => String(e || '').trim().toLowerCase();
async function limited(db, k, max = 8) {
  const [r] = await db.all('SELECT * FROM throttle WHERE k=?', [k]);
  if (r && r.until > new Date().toISOString() && r.n >= max) throw new Err('throttle', 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.', 429);
}
async function bump(db, k) {
  const now = new Date().toISOString(), until = new Date(Date.now() + 10 * 60e3).toISOString();
  await db.batch([['INSERT INTO throttle(k,n,until) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN until<? THEN 1 ELSE n+1 END, until=excluded.until', [k, until, now]]]);
}
async function open(db, account, mfa) {
  const token = rand(32), now = new Date();
  await db.batch([['INSERT INTO sessions(token,account,mfa,created,expires) VALUES(?,?,?,?,?)', [await sha256(token), account, mfa ? 1 : 0, now.toISOString(), new Date(now.getTime() + 14 * 864e5).toISOString()]]]);
  return token;
}
// On a public address only the owner's email, or an email a manager already prepared a profile for, may open an account.
export async function signup(db, { email, name, password }, gate) {
  email = normEmail(email);
  need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'כתובת הדוא״ל אינה תקינה');
  need(String(name || '').trim(), 'צריך למלא שם');
  need(String(password || '').length >= 10, 'הסיסמה צריכה לכלול לפחות 10 תווים');
  if (gate && email !== normEmail(gate.owner) && !(await db.all('SELECT 1 FROM member_index WHERE email=? AND account IS NULL LIMIT 1', [email])).length) throw new Err('invite', 'ההרשמה בהזמנה בלבד. צריך לבקש ממנהל העסק להוסיף את הדוא״ל הזה לצוות.', 403);
  const id = uid('acc');
  try { await db.batch([['INSERT INTO accounts(id,email,name,pass,created) VALUES(?,?,?,?,?)', [id, email, name.trim(), await hashPass(password), new Date().toISOString()]]]); }
  catch { throw new Err('exists', 'כבר יש חשבון עם הדוא״ל הזה. אפשר להיכנס.', 409); }
  return open(db, id, false);
}
export async function login(db, { email, password, code }) {
  email = normEmail(email); const k = 'login:' + email;
  await limited(db, k);
  const [a] = await db.all('SELECT * FROM accounts WHERE email=?', [email]);
  const ok = a ? await checkPass(String(password || ''), a.pass) : (await hashPass('x'), false);
  if (!ok) { await bump(db, k); throw new Err('login', 'הדוא״ל או הסיסמה שגויים', 401); }
  if (a.totp_on) {
    if (!code) throw new Err('totp', 'צריך להזין קוד אימות', 401);
    if (!(await totpOk(a.totp, code))) { await bump(db, k); throw new Err('totp', 'קוד האימות שגוי או פג', 401); }
  }
  await db.batch([['DELETE FROM throttle WHERE k=?', [k]], ['DELETE FROM sessions WHERE expires<?', [new Date().toISOString()]]]);
  return open(db, a.id, !!a.totp_on);
}
export async function sessionOf(db, token) {
  if (!token) return null;
  const [s] = await db.all('SELECT s.token, s.mfa, s.expires, a.id, a.email, a.name, a.totp_on FROM sessions s JOIN accounts a ON a.id=s.account WHERE s.token=?', [await sha256(token)]);
  return s && s.expires > new Date().toISOString() ? s : null;
}
export const logout = (db, s) => db.batch([['DELETE FROM sessions WHERE token=?', [s.token]]]);
export async function totpStart(db, s) {
  if (s.totp_on) throw new Err('totp', 'אימות דו־שלבי כבר פעיל');
  const secret = newTotp();
  await db.batch([['UPDATE accounts SET totp=? WHERE id=?', [secret, s.id]]]);
  return { secret, uri: `otpauth://totp/OrchestraOS:${encodeURIComponent(s.email)}?secret=${secret}&issuer=OrchestraOS` };
}
export async function totpConfirm(db, s, code) {
  await limited(db, 'totp:' + s.id);
  const [a] = await db.all('SELECT totp FROM accounts WHERE id=?', [s.id]);
  if (!a?.totp || !(await totpOk(a.totp, code))) { await bump(db, 'totp:' + s.id); throw new Err('totp', 'הקוד לא תואם'); }
  await db.batch([['UPDATE accounts SET totp_on=1 WHERE id=?', [s.id]], ['UPDATE sessions SET mfa=1 WHERE token=?', [s.token]], ['DELETE FROM sessions WHERE account=? AND token<>?', [s.id, s.token]]]);
}
