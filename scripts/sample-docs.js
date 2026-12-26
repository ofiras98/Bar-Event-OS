// Invented supplier documents for the demo and the tests, and a stand-in reader that "reads" them without any outside service.
const add = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const doc = (x, lines) => ({ docType: 'invoice', supplierName: '', supplierTaxId: '', buyerName: 'יהושע בפארק בע"מ', buyerTaxId: '000000018', number: '', allocNo: '', date: '', due: '', refs: [], pricesIncludeVat: false, discount: null, freight: null, deposit: null, rounding: null, net: null, vat: null, gross: null, unclear: [], ...x, lines: lines.map(([code, name, unit, qty, price, total, unclear = false]) => ({ code, name, unit, qty, packUnits: null, price, discountPct: null, total, unclear })) });
export const samples = day => [
  doc({ supplierName: 'משקאות הצפון בע"מ', supplierTaxId: '510000011', number: '70233', date: day, refs: ['55204'], net: 1275, vat: 229.5, gross: 1504.5 }, [['SKU-1001', 'וודקה 700 מ"ל', 'ארגז 12', 1, 624, 624], ['SKU-1002', 'ג׳ין 700 מ"ל', 'בקבוק', 6, 66.5, 399], ['SKU-1004', 'טוניק 250 מ"ל', 'ארגז 24', 3, 84, 252]]),
  doc({ supplierName: 'אלכוהול פלוס', supplierTaxId: '510000029', number: '3318', date: add(day, -1), net: 5580, vat: 1004.4, gross: 6584.4, unclear: ['number'] }, [['AP-77', 'וודקה 700', 'ארגז', 10, 306, 3060], ['', 'ליקר דובדבן 1 ליטר', 'בקבוק', 12, 210, 2520, true]]),
  doc({ docType: 'delivery', supplierName: 'משקאות הצפון בע"מ', supplierTaxId: '510000011', number: '55231', date: day }, [['SKU-1004', 'טוניק 250 מ"ל', 'ארגז 24', 7, null, null]]),
];
const pick = name => (/note|תעודה/.test(name) ? 2 : /2/.test(name) ? 1 : 0);
export const sampleReader = (day, wait = 0) => async files => { await new Promise(r => setTimeout(r, wait)); return { data: samples(day)[pick(files[0].name)], use: { in: 6500, out: 2500 } }; };
