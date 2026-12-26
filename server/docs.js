// The month's paperwork: what is still missing, and one folder with every photographed document for the accountant.
import { Err, need } from './tx.js';
import { writeXlsx, zipHead, zipDir } from '../public/shared/xlsx.js';
import { addDays, sum } from '../public/shared/calc.js';

const goods = i => i.data.lines.some(l => l.productId);
export const linked = d => !!(d.orderIds?.length || d.noOrderReason);
// see(record) decides which records the caller may use; the hourly job passes one that allows everything.
export async function gaps(tx, { from, to, company = null }, see = () => true) {
  const mine = r => (!company || r.company === company) && see(r), inv = (await tx.list('invoice', { since: from, until: to })).filter(mine), rc = (await tx.list('receipt', { since: addDays(from, -60), until: to })).filter(mine);
  const free = rc.map(r => ({ r, l: r.data.lines.filter(l => l.status === 'approved' && l.ok - (l.invoiced || 0) > 1e-9) })).filter(x => x.l.length);
  return { count: inv.length,
    photo: inv.filter(i => !i.data.file).map(i => ({ id: i.id, supplier: i.parent, number: i.data.number, date: i.data.date, gross: i.data.gross })),
    order: inv.filter(i => goods(i) && !linked(i.data)).map(i => ({ id: i.id, supplier: i.parent, number: i.data.number, date: i.data.date, gross: i.data.gross })),
    invoice: free.map(({ r, l }) => ({ id: r.id, supplier: r.parent, number: r.data.docNumber, date: r.data.date, venue: r.venue, value: sum(l, x => Math.round((x.ok - (x.invoiced || 0)) * (x.agreed || 0))) })) };
}
export const gapCount = g => g.photo.length + g.order.length + g.invoice.length;

// A photo counts only if it really belongs to this invoice, or to a delivery that it bills.
export async function hasPhoto(tx, i) {
  if (!i.data.file) return false; const own = [i.id, ...i.data.lines.flatMap(l => l.matches.map(m => m.receiptId))], [f] = await tx.db.all('SELECT rec FROM files WHERE biz=? AND id=?', [tx.biz, i.data.file]); return !!f && own.includes(f.rec);
}
export async function ordersFor(tx, i, ids) {
  need(Array.isArray(ids) && ids.length <= 40, 'רשימת ההזמנות לא תקינה'); const out = []; for (const id of new Set(ids)) { const o = await tx.must(id, 'order', 'ההזמנה'); need(o.parent === i.parent && o.company === i.company, 'ההזמנה שייכת לספק או לחברה אחרים'); need(['sent', 'partial', 'closed'].includes(o.data.status), 'אפשר לקשר רק הזמנה שנשלחה'); out.push(o.id); } return out;
}

const safe = s => String(s ?? '').replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 70) || 'ללא שם';
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf', 'text/csv': 'csv' };
// Sent file by file, so a heavy month never sits in memory at once.
export async function folder(tx, { from, to, company = null }, names, get, sheets) {
  const mine = r => !company || r.company === company, recs = [...(await get('invoice')).map(r => [r, '']), ...(await get('credit')).map(r => [r, 'זיכוי '])].filter(([r]) => mine(r)), used = new Set(), list = [];
  for (const [r, pre] of recs.sort((a, b) => a[0].data.date.localeCompare(b[0].data.date))) [r.data.file, ...(r.data.pages || [])].filter(Boolean).forEach((file, n) => list.push({ file, path: `${safe(names.get(r.company))}/${safe(names.get(r.parent))}/${r.data.date} ${pre}${safe(r.data.number)}${n ? ` עמוד ${n + 1}` : ''}` }));
  if (list.length > 900) throw new Err('size', company ? 'יש יותר מדי מסמכים לתיקייה אחת. אפשר להוריד כל חצי חודש בנפרד.' : 'יש יותר מדי מסמכים לתיקייה אחת. צריך לבחור חברה.', 413);
  const lost = [], dir = []; let off = 0, k = 0, done = false; const entry = (name, u8) => { const x = zipHead(name, u8, off); dir.push(x); off += x.head.length + u8.length; return x.head; };
  return new ReadableStream({ async pull(c) {
    if (done) return c.close(); while (k < list.length) {
      const x = list[k++], [f] = await tx.db.all('SELECT mime,data FROM files WHERE biz=? AND id=?', [tx.biz, x.file]); if (!f) { lost.push(x.path); continue; }
      const ext = EXT[f.mime] || 'bin'; let name = `${x.path}.${ext}`; for (let n = 2; used.has(name); n++) name = `${x.path} (${n}).${ext}`; used.add(name); const u8 = Uint8Array.from(atob(f.data), ch => ch.charCodeAt(0)); c.enqueue(entry(name, u8)); return c.enqueue(u8);
    }
    const x = writeXlsx([...sheets, ...(lost.length ? [{ name: 'קבצים שלא נמצאו', rows: [['מסמך'], ...lost.map(l => [l])] }] : [])]); c.enqueue(entry('סיכום החודש.xlsx', x)); c.enqueue(x); c.enqueue(zipDir(dir, off)); done = true;
  } });
}
