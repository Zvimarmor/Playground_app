import { useEffect, useState } from 'react'
import { ClipboardList, X } from 'lucide-react'
import { Button } from './ui'

/** What the helpers say to people coming in. Kept short: it is read aloud at the door. */
const INTRO = 'היי, ברוכים הבאים לפלייגראונד! כמה דברים קצרים לפני שנכנסים:'
const POINTS = [
  { icon: '📍', title: 'המסיבה בקומה מינוס 2,', text: 'והשירותים בקומה מינוס 1.' },
  {
    icon: '🚭',
    title: 'לא מעשנים בתוך המבנה.',
    text: 'בקומה של המסיבה יש דלת לאזור בחוץ שאפשר לעשן בו.',
  },
  {
    icon: '💛',
    title: 'אפס סובלנות להטרדות מיניות ולאלימות מכל סוג.',
    text: 'מי שמטריד, בחוץ. אמיר וצביה אחראים על המוגנות, ואפשר לפנות אליהם בכל רגע.',
  },
  {
    icon: '🙋',
    title: 'צריכים עזרה, או שמשהו לא נראה לכם?',
    text: 'בכל רגע יש מנהל אירוע (עם וסט סגול) ומגיש עזרה ראשונה, שאחראים על הבטיחות והבריאות שלכם.',
  },
  {
    icon: '📸',
    title: 'יש צלם באירוע.',
    text: 'לא רוצים להצטלם? תגידו לו. ואם אתם מצלמים אנשים, שואלים קודם.',
  },
  { icon: '🏠', title: 'בבקשה תשמרו על המקום.', text: 'נזק יוצא מהכיס שלנו.' },
  { icon: '🍺', title: 'שותים בכיף ובקצב שלכם,', text: 'עם מים באמצע. שתיתם? לא נוהגים.' },
]
const OUTRO = 'תיהנו, ושנה טובה! 🎆'

/** The button on /door, and the full-screen briefing it opens. */
export default function DoorBriefing({ className = '' }) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (event) => event.key === 'Escape' && setOpen(false)
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <>
      <Button className={`w-full text-lg ${className}`} onClick={() => setOpen(true)}>
        <ClipboardList className="h-6 w-6" />
        תדריך כניסה
      </Button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="door-briefing-title"
          className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-brand-white text-brand-black"
        >
          <div className="mx-auto max-w-xl p-5 pb-10">
            <div className="flex items-center justify-between gap-3">
              <h2 id="door-briefing-title" className="text-3xl font-black">
                תדריך כניסה
              </h2>
              <Button variant="ghost" onClick={() => setOpen(false)} aria-label="סגירה" className="px-3" autoFocus>
                <X className="h-6 w-6" />
              </Button>
            </div>

            <p className="mt-4 text-xl font-bold leading-snug">{INTRO}</p>

            <ul className="mt-5 space-y-5">
              {POINTS.map((point) => (
                <li key={point.title} className="flex gap-3 text-xl leading-snug">
                  <span aria-hidden="true" className="text-2xl">
                    {point.icon}
                  </span>
                  <p>
                    <strong className="font-black">{point.title}</strong> {point.text}
                  </p>
                </li>
              ))}
            </ul>

            <p className="mt-6 text-2xl font-black">{OUTRO}</p>

            <aside className="mt-8 rounded-3xl border-[3px] border-brand-black bg-brand-yellow p-4 text-base">
              <p className="font-black">להלפרים בלבד (לא להקריא)</p>
              <p className="mt-1 font-bold">
                משהו קרה? לא משאירים את האדם לבד, וקוראים למנהל האירוע (וסט סגול).
              </p>
              <p className="mt-1 font-bold">הטרדה או פגיעה? קוראים לאמיר או לצביה.</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center font-black">
                <a href="tel:101" className="rounded-2xl border-2 border-brand-black bg-brand-white px-2 py-3">
                  מד״א 101
                </a>
                <a href="tel:100" className="rounded-2xl border-2 border-brand-black bg-brand-white px-2 py-3">
                  משטרה 100
                </a>
              </div>
            </aside>

            <Button className="mt-6 w-full" onClick={() => setOpen(false)}>
              חזרה לרשימה
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
