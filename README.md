# Orchestra OS

מערכת הפעלה לברים, אירועים וסחורה: יומן, חדר בקרה, קופות, רכש, מלאי, חשבוניות, כספים וצוות. נבנתה מאפס לפי מסמך האיפיון.

![בית](docs/screens/home.png)

## הרצה במחשב

צריך Node.js גרסה 22.13 ומעלה. אין חבילות להתקין.

    npm run demo     # נתוני הדגמה בדויים, http://localhost:8788
    npm start        # מערכת ריקה, http://localhost:8787
    npm test

כניסה להדגמה: `owner@demo.test`, סיסמה `correct-horse-9`. לאותה סיסמה יש גם `event@`, `bar@`, `bartender@`, `accounting@`, `counter@`, `receiver@demo.test`.

המידע נשמר בתיקיית `data/`. מפתח הגיבוי נוצר ב־`data/backup.key`. **צריך להעתיק אותו למקום נפרד. בלעדיו אי אפשר לשחזר.**

## העלאה ל־Cloudflare

    npx wrangler d1 create orchestra          # להעתיק את המזהה ל־wrangler.toml
    npx wrangler r2 bucket create orchestra-backups
    npx wrangler d1 migrations apply orchestra --remote
    npx wrangler secret put BACKUP_KEY        # מחרוזת אקראית ארוכה, לשמור גם מחוץ ל־Cloudflare
    npx wrangler deploy

ההרשמה פתוחה: כל אדם יכול לפתוח חשבון ועסק משלו. גישה לעסק קיים דורשת פרופיל מוכן ואישור של בעל העסק.

## שחזור

    BACKUP_KEY=... npm run restore -- <קובץ.orc> <מסד-חדש.sqlite>

השחזור נעשה תמיד לקובץ חדש. הוא מדפיס סיכומי הוכחה: רשומות, הכנסה חתומה, חשבוניות ומלאי.

## מבנה

| תיקייה | תוכן |
|---|---|
| `server/` | פקודות, הרשאות, עסקאות, דוחות, גיבוי. אותו קוד ל־Node ול־Cloudflare Worker |
| `public/shared/` | חישובים משותפים לשרת ולדפדפן |
| `public/js/` | הממשק |
| `test/` | חישובים, תרחישי קבלה, עומס ושמירה במכשיר |

כל שינוי עובר פקודה בשרת עם מזהה ייחודי. ניסיון חוזר לא יוצר כפילות. שתי עריכות של אותה רשומה מציגות את שתי הגרסאות. כסף נשמר באגורות שלמות, וכל גרסה נשמרת בהיסטוריה.

החלטות, מצב בדיקות ומה שלא נבנה: [docs/status.md](docs/status.md).
