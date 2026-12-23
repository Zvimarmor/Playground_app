import { useEffect } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { BackButton, Card, Sky } from '../components/ui'
import { EVENT } from '../lib/event'

const S = EVENT.seller

export const LEGAL_PAGES = [
  { path: '/terms', label: 'תקנון' },
  { path: '/privacy', label: 'פרטיות' },
  { path: '/accessibility', label: 'נגישות' },
]

/** The small row of links at the bottom of the public pages. */
export function LegalLinks({ className = '' }) {
  return (
    <nav
      aria-label="מידע משפטי"
      className={`flex justify-center gap-1 text-sm font-bold text-brand-cream/80 ${className}`}
    >
      {LEGAL_PAGES.map((page, index) => (
        <span key={page.path} className="flex items-center gap-1">
          {index > 0 && <span aria-hidden="true">·</span>}
          <Link
            to={page.path}
            className="rounded px-1 underline decoration-1 underline-offset-4 hover:text-brand-cream"
          >
            {page.label}
          </Link>
        </span>
      ))}
    </nav>
  )
}

/** "By continuing I accept…" under an order button; opens in a new tab so the form keeps what was typed. */
export function ConsentNote({ className = '' }) {
  const link = 'font-extrabold underline decoration-1 underline-offset-2'
  return (
    <p className={`text-center text-xs font-bold text-brand-black/60 ${className}`}>
      בהמשך ההזמנה אני מאשר/ת את{' '}
      <a href="/terms" target="_blank" rel="noopener" className={link}>
        התקנון
      </a>{' '}
      ואת{' '}
      <a href="/privacy" target="_blank" rel="noopener" className={link}>
        מדיניות הפרטיות
      </a>
    </p>
  )
}

const Mail = () => (
  <a href={`mailto:${S.email}`} dir="ltr" className="font-extrabold underline">
    {S.email}
  </a>
)
const Phone = () => (
  <a href={`https://api.whatsapp.com/send?phone=${EVENT.contactPhone}`} dir="ltr" className="font-extrabold underline">
    {S.phone}
  </a>
)

function Section({ title, children }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-black">{title}</h2>
      <div className="space-y-2 text-sm font-semibold leading-relaxed text-brand-black/80">{children}</div>
    </section>
  )
}

function Terms() {
  return (
    <>
      <Section title="1. כללי">
        <p>
          האתר ומכירת הכרטיסים מופעלים על ידי {S.name}, {S.businessType} {S.businessId}, {S.address} (״המארגנים״). טלפון
          ווואטסאפ: <Phone />, אימייל: <Mail />.
        </p>
        <p>הזמנת כרטיס באתר מהווה הסכמה לתקנון הזה. התקנון מנוסח בלשון רבים ופונה לכל המגדרים.</p>
      </Section>
      <Section title="2. האירוע">
        <p>
          {EVENT.title} {EVENT.edition} - מסיבת סילבסטר, יום {EVENT.day} {EVENT.date}, <span dir="ltr">{EVENT.time}</span>, {EVENT.venueFull},{' '}
          {EVENT.city}.
        </p>
        <p>
          המארגנים רשאים לשנות את מקום האירוע, את שעותיו או את הרכב האמנים. שינוי כזה יפורסם באתר ובקבוצת הוואטסאפ של
          הפלייגראונד. אם המועד או העיר משתנים ואינכם יכולים להגיע - תקבלו החזר מלא על פי בקשתכם.
        </p>
      </Section>
      <Section title="3. כרטיסים, מחירים ותשלום">
        <p>
          המחירים באתר בשקלים והם סופיים. העוסק פטור ממע״מ, ולכן לא נגבה מע״מ. המחיר נקבע לפי סבב המכירה שבו בוצעה
          ההזמנה; כרטיס קבוצתי הוא ל-4 משתתפים.
        </p>
        <p>
          התשלום בפייבוקס. ההזמנה מאושרת רק אחרי שהתקבל הסכום המדויק שהוצג באתר; העברה בסכום אחר לא תאושר, וההזמנה עלולה
          להתבטל. אחרי אישור התשלום נשלחת קבלה לאימייל שמסרתם.
        </p>
      </Section>
      <Section title="4. כרטיס על שם">
        <p>
          כל כרטיס רשום על שם משתתף. אפשר להעביר כרטיס למישהו אחר בלי עלות, בהודעה אלינו בוואטסאפ עם השם החדש או דרך לוח
          החלפת הכרטיסים באתר (סעיף 7), עד תחילת האירוע. אין למכור כרטיסים במחיר גבוה ממחירם.
        </p>
      </Section>
      <Section title="5. ביטול הזמנה והחזר כספי">
        <p>
          לפי חוק הגנת הצרכן ותקנות ביטול עסקה, אפשר לבטל הזמנה בתוך 14 ימים מיום הרכישה, ובלבד שהביטול נעשה יותר מ-7
          ימים לפני האירוע - כלומר עד 23.12.2026 (כולל). דמי הביטול: 5% מהמחיר או 100 ₪, הנמוך מביניהם.
        </p>
        <p>
          לביטול שלחו הודעה בוואטסאפ או באימייל עם השם ומספר הטלפון שבהזמנה. ההחזר יבוצע בתוך 14 ימים מקבלת ההודעה,
          לאמצעי התשלום שבו שילמתם, ותישלח קבלת זיכוי. אחרי המועד הזה אין החזר - אבל אפשר תמיד להעביר את הכרטיס למישהו
          אחר (סעיף 4).
        </p>
      </Section>
      <Section title="6. ביטול האירוע">
        <p>אם האירוע מבוטל על ידי המארגנים, כל הרוכשים יקבלו החזר מלא בתוך 14 ימים.</p>
      </Section>
      <Section title="7. רשימת המתנה">
        <p>
          ההרשמה לרשימת ההמתנה אינה מחייבת ואינה מבטיחה כרטיס. כשמתפנים כרטיסים פונים לנרשמים לפי סדר ההרשמה, בלינק אישי
          שתקף לזמן מוגבל. לינק שתוקפו פג - הכרטיסים עוברים לבאים בתור.
        </p>
        <p>
          <strong>לוח החלפת כרטיסים:</strong> אחרי שהכרטיסים אוזלים, אפשר לפרסם באתר כרטיס למכירה או שמחפשים כרטיס. רק מי
          שמחזיק בכרטיס בתוקף יכול לפרסם אותו (האתר בודק מול פרטי ההזמנה), במחיר שאינו גבוה ממה ששולם עליו. כל כרטיס יכול
          לעבור דרך הלוח פעם אחת בלבד, וההעברה סופית. התשלום נעשה ישירות בין הקונה למוכר: המארגנים אינם צד לעסקה, אינם
          מתווכים בכסף, ואינם אחראים לתשלום או להחזרו. מומלץ לשלם רק אחרי שבדקתם באתר שהכרטיס עבר על שמכם. מודעות שלא עומדות
          בכללים יוסרו.
        </p>
      </Section>
      <Section title="8. כניסה לאירוע">
        <p>
          <strong>הכניסה מגיל 18 ומעלה בלבד.</strong> בכניסה יש להציג תעודה מזהה עם תמונה, והשם צריך להופיע ברשימת
          המשתתפים. אלכוהול מוגש רק לבני 18 ומעלה.
        </p>
        <p>
          המארגנים רשאים לסרב להכניס או להוציא מהאירוע מי שמסכן את עצמו או אחרים, מתנהג באלימות או מפר את הוראות הצוות;
          במקרה כזה לא יינתן החזר. אין להכניס סמים, נשק או כלי זכוכית.
        </p>
      </Section>
      <Section title="9. צילום">
        <p>
          באירוע מצלמים. התמונות מתפרסמות באלבום האירוע וברשתות החברתיות של הפלייגראונד. לא רוצים להופיע? אמרו לצלם או
          לצוות, או בקשו מאיתנו להסיר תמונה גם אחרי האירוע - נסיר אותה. פרטים על חיפוש התמונות בזיהוי פנים{' '}
          <Link to="/privacy" className="font-extrabold underline">
            במדיניות הפרטיות
          </Link>
          .
        </p>
      </Section>
      <Section title="10. אחריות ויצירת קשר">
        <p>המארגנים אינם אחראים לאובדן חפצים אישיים באירוע, אלא אם נגרם ברשלנותם.</p>
        <p>
          לכל שאלה: <Phone /> (וואטסאפ) או <Mail />.
        </p>
      </Section>
    </>
  )
}

function Privacy() {
  return (
    <>
      <Section title="מי אחראי למידע">
        <p>
          {S.name}, {S.businessType} {S.businessId}, {S.address}. לכל פנייה בנושא המידע שלכם: <Mail />.
        </p>
      </Section>
      <Section title="איזה מידע נאסף ולמה">
        <ul className="list-disc space-y-1 ps-5">
          <li>
            <strong>מזמינים:</strong> שם, טלפון, אימייל ומספר תעודת זהות - לניהול ההזמנה, לרשימת הכניסה, ולהפקת הקבלה
            (מספר הזהות נדרש לקבלה) ושליחתה באימייל.
          </li>
          <li>
            <strong>משתתפים נוספים:</strong> שם, וטלפון אם נמסר - לרשימת הכניסה.
          </li>
          <li>
            <strong>רשימת המתנה:</strong> שם, טלפון, אימייל ומספר הכרטיסים - כדי לפנות אליכם כשמתפנים כרטיסים.
          </li>
          <li>
            <strong>לוח החלפת כרטיסים:</strong> שם, טלפון ומספר הכרטיסים. בלוח עצמו מופיע רק השם הפרטי; הטלפון נמסר רק למי
            שלוחץ על &quot;דברו בוואטסאפ&quot; במודעה. בהעברת כרטיס נשמרים השם והטלפון של הקונה, ותיעוד ההעברה (ממי, למי,
            מחיר ומתי).
          </li>
        </ul>
        <p>
          לא נשתמש במידע לשום מטרה אחרת, ולא נשלח הודעות שיווקיות בלי הסכמתכם. אין חובה למסור את המידע, אבל בלעדיו אי
          אפשר להזמין כרטיס.
        </p>
      </Section>
      <Section title="מי רואה את המידע">
        <p>
          צוות המארגנים, וצוות הכניסה (שמות וטלפונים בלבד) - בגישה עם קוד. המידע נשמר אצל ספקים שמפעילים את האתר:
          Supabase (מסד הנתונים, ייתכן שבשרתים מחוץ לישראל), Netlify (אחסון האתר) ו-SUMIT (הפקת הקבלות). התשלום עצמו
          מתבצע באפליקציית פייבוקס לפי תנאיה, ואנחנו לא מקבלים פרטי כרטיס אשראי או חשבון.
        </p>
      </Section>
      <Section title="תמונות וחיפוש בזיהוי פנים">
        <p>
          כדי שתוכלו למצוא את התמונות שלכם מהאירוע, הפנים בתמונות האלבום עוברות עיבוד בזיהוי פנים ונשמרות כייצוג מספרי
          (לא כתמונה). זהו מידע ביומטרי, ומשתמשים בו רק לחיפוש הזה.
        </p>
        <p>
          כשאתם מחפשים, הסלפי מעובד במכשיר שלכם בלבד ולא עולה לשום מקום. רק הייצוג המספרי שלו נשלח להשוואה, והוא לא
          נשמר.
        </p>
        <p>
          הייצוג המספרי של הפנים באלבום יימחק עד חצי שנה אחרי האירוע. אפשר לבקש בכל זמן להסיר תמונה, או שלא נזהה את
          הפנים שלכם בחיפוש.
        </p>
      </Section>
      <Section title="כמה זמן נשמר המידע">
        <p>
          מספרי תעודת זהות, טלפונים וכתובות אימייל יימחקו מהאתר עד 90 ימים אחרי האירוע, וכך גם רשימת ההמתנה ומודעות הלוח. הקבלות עצמן
          (כולל השם ומספר הזהות שעליהן) נשמרות במערכת הקבלות כפי שדורש החוק לרישום חשבונאי.
        </p>
      </Section>
      <Section title="אבטחה ועוגיות">
        <p>
          המידע אינו פומבי: הגישה אליו רק לצוות ובקוד, והחיבור לאתר מוצפן. האתר לא משתמש בעוגיות פרסום או במעקב. הדפדפן
          שלכם שומר רק את ההרשמה שלכם לרשימת ההמתנה, כדי להציג אותה כשתחזרו.
        </p>
      </Section>
      <Section title="הזכויות שלכם">
        <p>
          אתם יכולים לבקש לעיין במידע עליכם, לתקן אותו או למחוק אותו (חוץ ממה שהחוק מחייב לשמור), בפנייה ל-
          <Mail />. אפשר גם לפנות לרשות להגנת הפרטיות.
        </p>
      </Section>
    </>
  )
}

function Accessibility() {
  return (
    <>
      <Section title="נגישות האתר">
        <p>
          אנחנו רוצים שכולם יוכלו להזמין כרטיסים בקלות. האתר נבנה בשאיפה לעמוד בתקן הישראלי 5568 (הנחיות WCAG 2.0 ברמה
          AA):
        </p>
        <ul className="list-disc space-y-1 ps-5">
          <li>עברית מימין לשמאל, טקסט בניגודיות גבוהה, ואפשר להגדיל אותו בלי לשבור את הדף.</li>
          <li>אפשר לנווט ולהזמין עם המקלדת בלבד.</li>
          <li>שדות, כפתורים והודעות שגיאה מתויגים לקוראי מסך; אימוג׳י ותמונות קישוט מוסתרים מהם.</li>
          <li>חיפוש התמונות עובד גם בהעלאת תמונה, בלי מצלמה.</li>
        </ul>
        <p>
          ייתכן שחלקים מהאתר עוד לא נגישים במלואם - למשל עיצוב הפוסטר. נתקלתם בבעיה? כתבו לנו ונתקן, ובינתיים נעזור לכם
          להזמין בוואטסאפ או בטלפון.
        </p>
      </Section>
      <Section title="נגישות האירוע">
        <p>
          האירוע מתקיים על {EVENT.venueFull}. רוצים לדעת מראש על הגישה למקום (מדרגות, כיסא גלגלים, שירותים, חניה),
          צריכים התאמה כלשהי, או מגיעים עם מלווה? כתבו לנו לפני האירוע ונעשה כל שנוכל.
        </p>
      </Section>
      <Section title="פנייה בנושא נגישות">
        <p>
          {S.name}: <Phone /> (וואטסאפ), <Mail />.
        </p>
      </Section>
    </>
  )
}

const PAGES = {
  terms: { title: 'תקנון רכישת כרטיסים', Body: Terms },
  privacy: { title: 'מדיניות פרטיות', Body: Privacy },
  accessibility: { title: 'הצהרת נגישות', Body: Accessibility },
}

/** /terms, /privacy and /accessibility. */
export default function LegalView({ page }) {
  const { title, Body } = PAGES[page]
  useEffect(() => {
    document.title = `${title} · ${EVENT.title}`
    window.scrollTo(0, 0)
  }, [title])
  return (
    <Sky>
      <main className="mx-auto max-w-2xl space-y-4 p-4 pb-16 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <BackButton to="/" />
          <nav aria-label="מידע משפטי" className="flex gap-1.5">
            {LEGAL_PAGES.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  `rounded-xl border-2 border-brand-black px-2.5 py-1 text-xs font-extrabold shadow-brutal-xs ${
                    isActive ? 'bg-brand-yellow' : 'bg-brand-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <Card className="space-y-5">
          <div>
            <h1 className="text-2xl font-black sm:text-3xl">{title}</h1>
            <p className="text-xs font-bold text-brand-black/60">
              {EVENT.title} {EVENT.edition} · עודכן לאחרונה {EVENT.legalUpdated}
            </p>
          </div>
          <Body />
        </Card>
      </main>
    </Sky>
  )
}
