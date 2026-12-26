// Photograph a supplier document, check what was read next to the photo, approve.
import { S, api, query, nm, fileUrl } from '../store.js';
import { h, btn, card, table, tag, money, date, when, note, dialog, upload, toast, loading, act } from '../ui.js';
import { lazy } from './lazy.js';
import { render } from '../app.js';
const T = { invoice: { one: 'חשבונית', many: 'חשבוניות', list: '#/invoices/scans' }, receipt: { one: 'תעודת משלוח', many: 'תעודות', list: '#/receiving/scans' } };
const read = async (kind, files) => { const ids = []; for (const f of files) ids.push(await upload(f, 2200)); return api('POST', '/api/scan', { biz: S.biz, kind, files: ids }, 280000); };
const refresh = () => { S.scanned = (S.scanned || 0) + 1; };

// open(draft) shows the filled form; manual(file) is the way out when reading fails.
export function scanButton(kind, open, manual, cls = 'pri') { return S.me.scan && btn(kind === 'invoice' ? 'צילום חשבונית' : 'צילום תעודה', () => scanDialog(kind, open, manual), cls, { ic: 'cam' }); }
export function scanDialog(kind, open, manual) {
  const t = T[kind], body = h('div.col', { 'aria-live': 'polite' }); let live = true;
  const single = async files => {
    body.replaceChildren(h('div.scan-wait', loading(), h('p', h('b', `קורא את ה${t.one}…`)), h('p.sm.mut', 'זה יכול לקחת עד דקה. אפשר לסגור ולהמשיך לעבוד, והתוצאה תחכה ברשימה "לאישור".')));
    try { const r = await read(kind, files); refresh(); if (!live) return toast(`ה${t.one} נקראה ומחכה לאישור`, 'ok'); dlg.close(); open(r.draft); }
    catch (e) { if (!live) return toast(e.message, 'bad'); body.replaceChildren(note(e.message, 'bad'), h('div.row', btn('ניסיון חוזר', () => single(files), 'pri'), btn('צילום אחר', start), btn('מילוי ידני', () => { dlg.close(); manual(); }))); }
  };
  const batch = async files => {
    const rows = files.map(f => ({ f, st: h('span.mut', 'ממתין') })), end = h('div.row'); body.replaceChildren(h('p', `קורא ${files.length} ${t.many}. אפשר לסגור ולהמשיך לעבוד.`), h('div.col.scan-b', rows.map(r => h('div.row.sp', h('span.grow.cut', r.f.name), r.st))), end); let bad = 0; const q = [...rows];
    const go = async () => { for (let r; (r = q.shift()); ) { r.st.replaceChildren('קורא…'); try { const x = await read(kind, [r.f]); refresh(); const n = x.draft.flags.filter(f => f.level !== 'info').length; r.st.replaceChildren(n ? tag('נקראה, יש מה לבדוק', 'warn') : tag('נקראה', 'ok')); } catch (e) { bad++; r.st.replaceChildren(tag(e.message, 'bad')); } } };
    await Promise.all([go(), go()]); if (!live) return toast(bad ? `הקריאה הסתיימה. ${bad} לא נקראו` : `כל ה${t.many} נקראו ומחכות לאישור`, bad ? 'bad' : 'ok'); end.replaceChildren(btn('לבדיקה ואישור', () => { dlg.close(); location.hash = t.list; render(true); }, 'pri'));
  };
  const chosen = files => { if (!files.length) return; if (files.length === 1) return single(files); if (files.length > 40) return toast('אפשר עד 40 קבצים בבת אחת', 'bad'); body.replaceChildren(h('p', h('b', `נבחרו ${files.length} קבצים.`), ' מה הם?'), h('div.scan-pick', btn(`${files.length} ${t.many} נפרדות`, () => batch(files), 'pri'), files.length <= 8 && btn(`${t.one} אחת בכמה עמודים`, () => single(files)))); };
  const pick = (label, attrs, cls, ic) => { const i = h('input', { type: 'file', hidden: true, 'aria-label': label, accept: 'image/*,application/pdf', ...attrs, onchange: () => chosen([...i.files]) }); return [btn(label, () => i.click(), cls, { ic }), i]; };
  const start = () => { const ex = globalThis.__sampleDoc; body.replaceChildren(ex ? note('בדמו אין קריאה אמיתית. בוחרים דוגמה ורואים איך זה עובד. גם צילום שלך יוחלף בדוגמה.') : h('p', 'מצלמים מלמעלה, באור טוב, כשכל הדף בתוך התמונה.'), h('div.scan-pick', ex ? (kind === 'invoice' ? [btn('דוגמה: חשבונית עם טעויות', async () => single([await ex(0)]), 'pri'), btn('דוגמה: ספק ומוצר לא ברורים', async () => single([await ex(1)]))] : btn('דוגמה: תעודת משלוח', async () => single([await ex(2)]), 'pri')) : null, pick('פתיחת המצלמה', { accept: 'image/*', capture: 'environment' }, ex ? '' : 'pri', 'cam'), pick('תמונות או PDF מהמכשיר', { multiple: true }, '', 'doc')), h('p.sm.mut', `אפשר לבחור כמה ${t.many} יחד. שום דבר לא נרשם לפני אישור שלך.`)); };
  start(); const dlg = dialog(kind === 'invoice' ? 'צילום חשבונית' : 'צילום תעודת משלוח', () => body, { onclose: () => (live = false) }); return dlg;
}

// The photo itself, so checking means looking and not opening another window.
function photo(ids) {
  const box = h('div.scan-ph'); for (const id of ids) { const a = h('a.sm', { href: fileUrl(id), target: '_blank', rel: 'noopener' }, 'פתיחת המסמך'); box.append(a); fetch(fileUrl(id)).then(async r => { const b = await r.blob(); if (!r.ok || !/^image\/(jpeg|png|webp)/.test(b.type)) return; const u = URL.createObjectURL(b), i = h('img', { alt: 'המסמך שצולם. לחיצה מגדילה', tabindex: 0, role: 'button', src: u }), z = () => i.classList.toggle('big'); i.onclick = z; i.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); z(); } }; a.replaceWith(i); }).catch(() => {}); } return box;
}
const ORDER = ['bad', 'save', 'warn', 'info'], LV = { bad: ['לתשומת לב', 'bad'], save: ['כסף', 'ok'], warn: ['לבדוק', 'warn'], info: ['מידע', ''] };
export const summary = d => { const l = [...d.flags].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level)); return h('div.scan-top', photo(d.files), h('div.col', l.length ? h('ul.scan-f', l.map(f => h('li', tag(...LV[f.level]), h('span', f.text, f.link && [' ', h('a', { href: f.link, onclick: e => e.target.closest('dialog')?.close() }, 'פתיחה')])))) : note('הכול מסתדר: הספק, המוצרים, המחירים והסכומים.', 'ok'))); };
const HOW = { learned: 'מוכר ממסמך קודם', code: 'זוהה לפי מק״ט', name: 'זוהה לפי השם' };
export const lineHead = (l, was) => h('div.row.scan-l', h('span', l.label || 'שורה חדשה'), !l.how && l.si != null && tag('לבחור מוצר', 'warn'), l.how && h('span.sm.mut', HOW[l.how]), l.unclear && tag('קשה לקרוא, לבדוק', 'warn'), l.k > 1 && h('span.sm.mut', `במסמך: ${l.printed} ${l.unit || 'ארגזים'} של ${l.k}`), l.over > 0 && tag(h('span', 'יקר מההסכם ב־', money(l.over)), 'bad'), l.short > 0 && tag(`התקבלו רק ${l.got}`, 'bad'), was);

export const waiting = (kind, open) => lazy('scans' + kind + (S.scanned || 0), () => query('scans', { kind }), r => { const go = async (id, rest) => open((await query('scan', { id })), rest), ids = r.list.map(x => x.id); return [card(null, r.list.length > 1 && h('div', btn(`בדיקה של כל ה־${r.list.length}, אחת אחרי השנייה`, () => go(ids[0], ids.slice(1)), 'pri')), table([{ l: 'ספק', v: x => (x.supplierId ? nm(x.supplierId) : h('span', x.supplier || 'לא זוהה', ' ', tag('לא מוכר', 'warn'))) }, { l: 'מספר', v: x => h('span.ltr', x.number) }, { l: 'תאריך', v: x => x.date && date(x.date) }, kind === 'invoice' && { l: 'סכום', r: 1, v: x => x.gross != null && money(x.gross) }, { l: 'מצב', v: x => (x.bad ? tag('יש בעיה', 'bad') : x.save ? tag('נמצא הפרש', 'warn') : x.warn ? tag('יש מה לבדוק', 'warn') : tag('נראה תקין', 'ok')) }, { l: 'צולם', v: x => h('span.sm', nm(x.by), ' · ', when(x.at)) }, { l: '', v: x => h('div.row', btn('בדיקה ואישור', () => go(x.id, []), 's pri'), btn('מחיקה', async () => { await act('scan.drop', { id: x.id }, { ok: 'הוסר מהרשימה' })(); refresh(); render(true); }, 's lite', { 'aria-label': 'מחיקת הצילום' })) }].filter(Boolean), r.list, { none: 'אין מסמכים שמחכים לאישור' })), r.month && h('p.sm.mut', `נקראו החודש ${r.month.n} מתוך ${r.month.limit}. עלות משוערת: ${r.month.usd.toFixed(2)} דולר.`)]; });
// Saved: straight to the next one in the pile, or to the record.
export async function next(rest, open, hash) { refresh(); if (rest?.length) { toast(`נשמר. נשארו ${rest.length}`, 'ok'); return open(await query('scan', { id: rest[0] }), rest.slice(1)); } location.hash = hash; }
