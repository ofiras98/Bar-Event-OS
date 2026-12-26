// Minimal .xlsx reader and writer. No dependencies, works in Node, Workers and browsers.
const dec = new TextDecoder(), enc = new TextEncoder();
const MAX = 40 * 1024 * 1024;
async function inflate(u8) {
  const r = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = []; let n = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > MAX) throw new Error('הקובץ גדול מדי לאחר פתיחה'); parts.push(value); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
async function unzip(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('הקובץ אינו קובץ Excel תקין');
  const files = new Map(); let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('קובץ Excel פגום');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)), s = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    files.set(name.replace(/^\//, ''), async () => { const raw = u8.subarray(s, s + size); return dec.decode(method === 8 ? await inflate(raw) : raw); });
    p += 46 + nl + xl + cl;
  }
  return files;
}
const un = s => s.replace(/&(?:lt|gt|quot|apos|amp|#x?[0-9a-fA-F]+);/g, m => ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' })[m] || String.fromCodePoint(m[2] === 'x' ? parseInt(m.slice(3), 16) : parseInt(m.slice(2), 10)));
const texts = x => [...x.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => un(m[1])).join('');
const colN = ref => { let n = 0; for (const c of ref.replace(/\d/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
export const colName = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
export const serialDate = n => new Date(Math.round((n - 25569) * 864e5)).toISOString().slice(0, 10);
export async function readXlsx(u8) {
  const z = await unzip(u8), get = async n => (z.has(n) ? z.get(n)() : null);
  const wb = await get('xl/workbook.xml'); if (!wb) throw new Error('הקובץ אינו קובץ Excel תקין');
  const rels = new Map([...((await get('xl/_rels/workbook.xml.rels')) || '').matchAll(/<Relationship\s([^>]*)>/g)].map(m => [/\bId="([^"]*)"/.exec(m[1])?.[1], /Target="([^"]*)"/.exec(m[1])?.[1]]));
  const shared = [...((await get('xl/sharedStrings.xml')) || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const styles = (await get('xl/styles.xml')) || '', custom = new Map([...styles.matchAll(/<numFmt\s([^>]*)\/>/g)].map(m => [/numFmtId="(\d+)"/.exec(m[1])?.[1], /formatCode="([^"]*)"/.exec(m[1])?.[1] || '']));
  const xfs = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] || '').matchAll(/<xf\s([^>]*?)\/?>/g)].map(m => { const id = /numFmtId="(\d+)"/.exec(m[1])?.[1]; return (id >= 14 && id <= 22) || (custom.has(id) && /[dy]/i.test(custom.get(id).replace(/\[[^\]]*\]|"[^"]*"|&quot;.*?&quot;/g, ''))); });
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\s([^>]*)\/>/g)) {
    const name = un(/name="([^"]*)"/.exec(m[1])?.[1] || ''), t = rels.get(/r:id="([^"]*)"/.exec(m[1])?.[1]) || '';
    const xml = await get(t.startsWith('/') ? t.slice(1) : 'xl/' + t); if (!xml) continue;
    const rows = [];
    for (const r of xml.matchAll(/<row\s([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rn = Number(/\br="(\d+)"/.exec(r[1])?.[1]) - 1, row = []; if (!(rn >= 0) || rn > 20000) continue;
      for (const c of (r[2] || '').matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1]; if (!ref) continue; const type = /\bt="(\w+)"/.exec(c[1])?.[1], st = Number(/\bs="(\d+)"/.exec(c[1])?.[1] || 0), body = c[2] || '', val = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        const cell = { ref, v: null }; if (/<f[\s>/]/.test(body)) cell.formula = true;
        if (type === 'e') { cell.error = un(val || '#ERR'); } else if (type === 's') cell.v = shared[Number(val)] ?? ''; else if (type === 'inlineStr') cell.v = texts(body); else if (type === 'str') cell.v = un(val || ''); else if (type === 'b') cell.v = val === '1'; else if (val != null) { cell.v = Number(val); if (xfs[st]) cell.date = serialDate(cell.v); }
        row[colN(ref)] = cell;
      }
      rows[rn] = row;
    }
    sheets.push({ name, rows, merges: [...xml.matchAll(/<mergeCell\s+ref="([^"]+)"/g)].map(x => x[1]) });
  }
  return sheets;
}
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = u8 => { let c = ~0; for (const b of u8) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
const put = (n, list) => { const v = new DataView(new ArrayBuffer(n)); for (const [o, x, s] of list) s === 4 ? v.setUint32(o, x, true) : v.setUint16(o, x, true); return new Uint8Array(v.buffer); };
const glue = parts => { const out = new Uint8Array(parts.reduce((t, x) => t + x.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
// One stored file at a time: its header now, and its directory entry for the end of the archive.
export function zipHead(name, d, off) {
  const n = enc.encode(name), c = crc(d);
  return { head: glue([put(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [12, 0x21, 2], [14, c, 4], [18, d.length, 4], [22, d.length, 4], [26, n.length, 2]]), n]), dir: glue([put(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 0x21, 2], [16, c, 4], [20, d.length, 4], [24, d.length, 4], [28, n.length, 2], [42, off, 4]]), n]) };
}
export function zipDir(list, off) { const d = glue(list.map(x => x.dir)); return glue([d, put(22, [[0, 0x06054b50, 4], [8, list.length, 2], [10, list.length, 2], [12, d.length, 4], [16, off, 4]])]); }
function zip(files) {
  const parts = [], dir = []; let off = 0; for (const [name, text] of files) { const d = enc.encode(text), x = zipHead(name, d, off); parts.push(x.head, d); dir.push(x); off += x.head.length + d.length; } return glue([...parts, zipDir(dir, off)]);
}
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function writeXlsx(sheets) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const sheet = s => `${X}<worksheet ${NS}><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols>${(s.rows[0] || ['']).map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(12, String(h).length + 4)}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => (v == null || v === '' ? '' : typeof v === 'number' ? `<c r="${colName(j)}${i + 1}"${i ? '' : ' s="1"'}><v>${v}</v></c>` : `<c r="${colName(j)}${i + 1}" t="inlineStr"${i ? '' : ' s="1"'}><is><t xml:space="preserve">${esc(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook ${NS} xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${P}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${X}<styleSheet ${NS}><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
  ]);
}
export function readCsv(text) {
  text = text.replace(/^\ufeff/, ''); const first = text.split('\n')[0] || '', d = ['\t', ';', ','].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0], rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"' && !cur) q = true; else if (c === d) { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; } else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); } return [{ name: 'CSV', merges: [], rows: rows.filter(r => r.some(x => x !== '')).map((r, i) => r.map((v, j) => ({ ref: colName(j) + (i + 1), v }))) }];
}
