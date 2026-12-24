export const PERMS = {
  structure: 'מבנה עסק והגדרות', members: 'משתמשים והרשאות', policy: 'מדיניות', export: 'ייצוא', restore: 'גיבוי ושחזור',
  'event.view': 'צפייה באירועים', 'event.edit': 'עריכת אירועים', 'event.approve': 'אישור תוכנית', 'event.run': 'בריף וסיכום משמרת',
  'bar.fill': 'מילוי רשימת פתיחה', 'bar.approve': 'אישור בר', 'req.create': 'פתיחת בקשה מהבר', 'req.handle': 'טיפול בבקשות',
  'task.do': 'ביצוע משימות', 'task.view': 'צפייה במשימות אחרים', 'task.manage': 'ניהול ואישור משימות',
  'pay.view': 'שכר ועלות עבודה', 'notes.view': 'הערות מנהל חסויות',
  'cash.count': 'ספירת כסף', 'cash.manage': 'ניהול קופות וזדים', 'cash.sign': 'חתימת קופה', 'cash.verify': 'בדיקה כספית למחרת',
  'stock.view': 'צפייה במלאי', 'stock.count': 'ספירת מלאי', 'stock.manage': 'ניהול ואישור מלאי',
  'price.view': 'צפייה במחירים', catalog: 'עריכת קטלוג', 'buy.edit': 'הכנת הזמנות', 'buy.approve': 'אישור הזמנות',
  receive: 'קבלת סחורה', 'receive.approve': 'אישור קליטה וחריגות',
  'invoice.view': 'צפייה בחשבוניות', 'invoice.edit': 'רישום והתאמת חשבוניות', 'claim.approve': 'אישור דרישות וזיכויים',
  'customer.view': 'צפייה בלקוחות ועסקאות', 'customer.edit': 'עריכת לקוחות והצעות', 'deal.approve': 'אישור עסקה וסגירת חיוב',
  'fin.view': 'דוחות כספיים', 'fin.edit': 'הוצאות ותקבולים', 'fin.close': 'סגירת חודש ותיקון מאושר',
  'equip.report': 'דיווח ציוד', 'equip.manage': 'ניהול ציוד', comm: 'מרכז תקשורת', integrations: 'אינטגרציות וקליטה', 'group.view': 'דוח קבוצה',
};
export const SENSITIVE = ['members', 'policy', 'export', 'restore', 'cash.sign', 'fin.close', 'claim.approve', 'buy.approve'];
export const DEFAULT_ROLES = {
  owner: { name: 'בעלים', perms: ['*'], locked: true },
  eventManager: { name: 'מנהל אירוע', perms: ['event.view', 'event.edit', 'event.approve', 'event.run', 'bar.fill', 'bar.approve', 'req.create', 'req.handle', 'task.do', 'task.view', 'task.manage', 'stock.view', 'customer.view', 'equip.report'] },
  barManager: { name: 'מנהל בר', perms: ['event.view', 'bar.fill', 'bar.approve', 'req.create', 'req.handle', 'task.do', 'equip.report'] },
  bartender: { name: 'ברמן', perms: ['event.view', 'bar.fill', 'task.do', 'equip.report'] },
  counter: { name: 'סופר', perms: ['event.view', 'cash.count', 'stock.count', 'task.do'] },
  receiver: { name: 'מקבל סחורה', perms: ['receive', 'task.do', 'equip.report'] },
  accounting: { name: 'הנהלת חשבונות', perms: ['invoice.view', 'invoice.edit', 'price.view', 'fin.view', 'customer.view', 'export', 'task.do'] },
};
