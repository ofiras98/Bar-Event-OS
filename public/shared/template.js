// The 26-column catalogue template of the specification (monthly percent replaced by a shekel amount per unit).
export const COLUMNS = [
  ['code', 'קוד פנימי'], ['name', 'שם מוצר', 1], ['company', 'חברה', 1], ['venue', 'לוקיישן', 1], ['unit', 'יחידת בסיס', 1], ['category', 'קטגוריה'], ['barcode', 'ברקוד'],
  ['mode', 'סוג ניהול'], ['zone', 'מחסן'], ['min', 'מינימום', 0, 'n'], ['target', 'יעד', 0, 'n'], ['wastePct', 'פחת באחוזים', 0, 'n'], ['stdCost', 'עלות תקן ליחידה', 0, 'm'],
  ['supplier', 'ספק'], ['sku', 'מק״ט ספק'], ['orderUnit', 'יחידת הזמנה'], ['caseUnits', 'יחידות במארז', 0, 'n'], ['casePrice', 'מחיר למארז', 0, 'm'],
  ['invoiceDiscount', 'הנחת חשבונית באחוזים', 0, 'n'], ['benefit', 'הנחת סגירה בשקלים ליחידה מזכה', 0, 'm'], ['benefitUnit', 'יחידת הזכאות'], ['deposit', 'פיקדון למארז', 0, 'm'],
  ['minCases', 'מינימום מארזים', 0, 'n'], ['multiple', 'כפולת הזמנה', 0, 'n'], ['returnable', 'אריזה חוזרת'], ['frequent', 'הזמנה תכופה'],
];
export const LEGACY_PCT = /הנחה חודשית.*(אחוז|%)/;
export const ALIASES = {
  shifts: { worker: ['עובד', 'שם עובד', 'worker', 'employee'], code: ['מזהה', 'מספר עובד', 'id'], role: ['תפקיד', 'role', 'position'], date: ['תאריך', 'date'], start: ['כניסה', 'התחלה', 'start'], end: ['יציאה', 'סיום', 'end'], hours: ['שעות', 'hours'], cost: ['עלות', 'cost'], bar: ['בר', 'bar'] },
  sales: { line: ['מזהה שורה', 'line', 'id'], product: ['מוצר', 'פריט', 'product', 'item'], qty: ['כמות', 'qty', 'quantity'], amount: ['סכום', 'הכנסה', 'amount', 'total'], hour: ['שעה', 'hour', 'time'], bar: ['בר', 'bar'], worker: ['עובד', 'worker'], workerId: ['מזהה עובד', 'worker id'] },
};
