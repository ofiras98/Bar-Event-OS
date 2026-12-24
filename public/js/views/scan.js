// One camera scanner for the whole app. Uses the browser's own reader when there is one, and a bundled reader otherwise (iPhone).
import { h, btn, dialog } from '../ui.js';
// Our labels hold a link to the app, so a regular phone camera opens the item too. Only the code matters here.
export const codeOf = raw => { const s = String(raw || '').trim(), m = /#\/equipment\/([^/?#\s]+)/.exec(s); return m ? decodeURIComponent(m[1]) : s; };
async function reader() {
  if ('BarcodeDetector' in window) { const f = await window.BarcodeDetector.getSupportedFormats().catch(() => []); if (f.includes('qr_code')) { const d = new window.BarcodeDetector(); return async v => (await d.detect(v))[0]?.rawValue; } }
  const { default: Z } = await import('/vendor/zxing.mjs'), r = new Z.MultiFormatReader(), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  r.setHints(new Map([[Z.DecodeHintType.TRY_HARDER, true]]));
  return async v => { const k = Math.min(1, 900 / (v.videoWidth || 900)); c.width = (v.videoWidth || 640) * k; c.height = (v.videoHeight || 480) * k; x.drawImage(v, 0, 0, c.width, c.height); const p = x.getImageData(0, 0, c.width, c.height).data, g = new Uint8ClampedArray(c.width * c.height); for (let i = 0; i < g.length; i++) g[i] = (p[i * 4] * 306 + p[i * 4 + 1] * 601 + p[i * 4 + 2] * 117) >> 10; try { return r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(g, c.width, c.height)))).getText(); } catch { return null; } finally { r.reset(); } };
}
// onCode returns true to keep scanning. "keep" is for continuous counting.
export function scanner({ title, hint, onCode }) {
  let on = true, stream = null, last = '', at = 0; const st = h('p.mut.sm', { role: 'status' }, hint), vid = h('video', { playsInline: true, muted: true }), cam = h('div.cam', vid), inp = h('input.in', { 'aria-label': 'קוד', placeholder: 'הקלדת קוד או סורק חיצוני', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); hit(inp.value, true); } } });
  const hit = (c, typed) => { c = String(c || '').trim(); if (!c || !on) return; const now = Date.now(); if (!typed && c === last && now - at < 2500) return; last = c; at = now; navigator.vibrate?.(60); inp.value = ''; if (onCode(c) !== true) d.close(); };
  const d = dialog(title, () => h('div.col', cam, st, h('div.row', h('div.grow', inp), btn('אישור', () => hit(inp.value, true), 'pri'))), { onclose: () => { on = false; stream?.getTracks().forEach(t => t.stop()); } });
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); if (!on) return stream.getTracks().forEach(t => t.stop()); vid.srcObject = stream; await vid.play(); }
    catch { cam.remove(); st.textContent = 'אין גישה למצלמה. אפשר להקליד את הקוד שמתחת לברקוד.'; return; }
    try { const read = await reader(); while (on) { const c = await read(vid).catch(() => null); if (c) hit(c); await new Promise(r => setTimeout(r, 180)); } }
    catch { cam.remove(); st.textContent = 'הדפדפן הזה לא מצליח לקרוא ברקוד. אפשר להקליד את הקוד.'; }
  })();
  return d;
}
