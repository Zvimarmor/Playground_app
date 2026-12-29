import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CalendarClock, Clock, MessageCircle, PartyPopper, Ticket, User, Users } from 'lucide-react'
import { claimDirectLink, fetchConfig, fetchDirectLink } from '../lib/api'
import { formatMoney, formatTime, timeLeftText, isValidEmail, isValidIsraeliId, isValidPhone } from '../lib/format'
import { Button, Card, ErrorBanner, Field, FullPageSpinner, Sky, inputClass } from '../components/ui'
import EventHeader, { VenueReminder } from '../components/EventHeader'
import { EVENT } from '../lib/event'
import { Confirmation, Emoji, Notice, StepButton, WhatsAppLink } from './CustomerView'
import { ConsentNote, LegalLinks } from './LegalView'

/**
 * /link/:token - a personal link an admin made in /admin/links and sent by
 * hand. The order form for as many tickets as they want (up to what is left
 * under the total limit), at the link's price per ticket, until it expires.
 * Paid to the singles PayBox link; approved in /admin like any site order.
 */
export default function DirectLinkView() {
  const { token } = useParams()
  const [state, setState] = useState({ loading: true, error: null, link: null, config: null })

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchDirectLink(token), fetchConfig()])
      .then(([link, config]) => !cancelled && setState({ loading: false, error: null, link, config }))
      .catch((error) => !cancelled && setState({ loading: false, error, link: null, config: null }))
    return () => {
      cancelled = true
    }
  }, [token])

  const { loading, error, link, config } = state
  if (loading) return <FullPageSpinner />
  if (error) {
    return (
      <Notice icon={CalendarClock} title="שגיאה בטעינה">
        {error.message}
      </Notice>
    )
  }
  const first = link.name?.split(' ')[0]
  if (link.state === 'used') {
    return (
      <Notice icon={PartyPopper} title="כבר הזמנתם בלינק הזה 🎉">
        ההזמנה נקלטה אצלנו. הכרטיסים מאושרים סופית אחרי שהתשלום בפייבוקס מתקבל. שאלה? כתבו לנו בוואטסאפ.
        <ContactButton message="היי! הזמנתי כרטיסים מהלינק האישי ויש לי שאלה" />
      </Notice>
    )
  }
  if (link.state === 'soldout') {
    return (
      <Notice icon={PartyPopper} title="אזלו הכרטיסים 🙈">
        {first}, הגענו למספר המקסימלי של משתתפים, ולכן אי אפשר להזמין יותר בלינק הזה.
        <ContactButton message="היי! קיבלתי לינק לכרטיסים, אבל כתוב שהכרטיסים אזלו" />
      </Notice>
    )
  }
  if (link.state === 'expired') {
    return (
      <Notice icon={Clock} title="התוקף של הלינק פג">
        {first}, הזמן של הלינק נגמר. אפשר לכתוב לנו בוואטסאפ <Emoji>🤞</Emoji>
        <ContactButton message="היי! קיבלתי לינק אישי לכרטיסים, אבל התוקף שלו פג 🙈" />
      </Notice>
    )
  }
  if (link.state !== 'open') {
    return (
      <Notice icon={CalendarClock} title="הלינק אינו תקין">
        אולי הוא הועתק חלקית? אם קיבלתם אותו מאיתנו, כתבו לנו בוואטסאפ.
        <ContactButton message="היי! קיבלתי לינק לכרטיסים והוא לא נפתח לי" />
      </Notice>
    )
  }
  return <LinkForm token={token} link={link} config={config} />
}

function ContactButton({ message }) {
  const href = `https://api.whatsapp.com/send?phone=${EVENT.contactPhone}&text=${encodeURIComponent(message)}`
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-4 flex items-center justify-center gap-2 rounded-2xl border-[3px] border-brand-black bg-brand-whatsapp px-4 py-3
        text-base font-black text-brand-black shadow-brutal-sm"
    >
      <MessageCircle className="h-5 w-5" aria-hidden="true" />
      כתבו לנו בוואטסאפ
    </a>
  )
}

function LinkForm({ token, link, config }) {
  const navigate = useNavigate()
  const max = link.tickets_left
  const price = Number(link.price)
  const [tickets, setTickets] = useState(1)
  const [buyerName, setBuyerName] = useState(link.name)
  const [buyerIdNumber, setBuyerIdNumber] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [guests, setGuests] = useState([])
  const [guestPhones, setGuestPhones] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [confirmation, setConfirmation] = useState(null)

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])
  const expired = new Date(link.expires_at).getTime() <= now

  if (confirmation) {
    return <Confirmation confirmation={confirmation} payboxUrl={config?.paybox_url} onBack={() => navigate('/')} />
  }

  const first = link.name.split(' ')[0]
  const extraGuests = tickets - 1
  const total = tickets * price
  const setCount = (n) => setTickets(Math.max(1, Math.min(max, Number.isFinite(n) ? Math.round(n) : 1)))
  const setAt = (setter, index, value) =>
    setter((list) => {
      const next = [...list]
      next[index] = value
      return next
    })

  const handleSubmit = async (event) => {
    event.preventDefault()
    setFormError(null)
    if (buyerName.trim().length < 2) return setFormError('נא למלא שם מלא')
    if (!buyerIdNumber.trim()) return setFormError('נא למלא מספר תעודת זהות')
    if (!isValidIsraeliId(buyerIdNumber)) {
      return setFormError('מספר תעודת הזהות אינו תקין - בדקו את הספרות (9 ספרות, כולל ספרת ביקורת)')
    }
    if (!buyerEmail.trim()) return setFormError('נא למלא כתובת אימייל - אליה תישלח הקבלה')
    if (!isValidEmail(buyerEmail)) return setFormError('כתובת האימייל אינה תקינה - בדקו שהיא בצורה name@example.com')
    const names = Array.from({ length: extraGuests }, (_, i) => (guests[i] ?? '').trim())
    if (names.some((name) => name.length < 2)) return setFormError('נא למלא את שמות כל המשתתפים')
    const phones = Array.from({ length: extraGuests }, (_, i) => (guestPhones[i] ?? '').trim())
    if (phones.some((phone) => phone && !isValidPhone(phone))) return setFormError('מספר טלפון של משתתף אינו תקין')

    setSubmitting(true)
    try {
      setConfirmation(
        await claimDirectLink(token, {
          tickets,
          buyerName: buyerName.trim(),
          buyerIdNumber,
          buyerEmail: buyerEmail.trim(),
          guestNames: names,
          guestPhones: phones,
        }),
      )
      window.scrollTo(0, 0)
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sky>
      <main className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader />
        </div>

        <section
          aria-labelledby="link-title"
          className="space-y-3 rounded-3xl border-[3px] border-brand-black bg-brand-lime p-6 text-center shadow-brutal"
        >
          <div className="text-5xl" aria-hidden="true">
            🎉
          </div>
          <h1 id="link-title" className="text-2xl font-black leading-tight sm:text-3xl">
            היי {first}! הלינק האישי שלך לכרטיסים
          </h1>
          <p className="text-base font-bold leading-relaxed">
            בוחרים כמה כרטיסים, ממלאים פרטים ומשלמים בפייבוקס <Emoji>🎡</Emoji>
          </p>
          <p
            className={`inline-flex items-center gap-2 rounded-xl border-2 border-brand-black px-3 py-1 text-sm font-extrabold ${expired ? 'bg-brand-coral text-brand-white' : 'bg-brand-white'}`}
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            {expired
              ? 'התוקף של הלינק פג'
              : `הלינק פעיל עוד ${timeLeftText(link.expires_at, now)} (עד ${formatTime(link.expires_at)})`}
          </p>
        </section>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Card className="space-y-3">
            <label htmlFor="link-tickets" className="mb-1.5 block text-center text-lg font-black">
              כמה כרטיסים?
            </label>
            <div className="flex items-center justify-center gap-4">
              <StepButton label="כרטיס אחד פחות" disabled={tickets <= 1} onClick={() => setCount(tickets - 1)}>
                −
              </StepButton>
              <div className="min-w-24 text-center">
                <input
                  id="link-tickets"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={max}
                  value={tickets}
                  onChange={(event) => setCount(Number(event.target.value))}
                  className="w-24 rounded-xl border-2 border-brand-black bg-brand-white text-center text-4xl font-black leading-none"
                />
                <span className="block text-sm font-bold text-brand-black/60">{tickets === 1 ? 'כרטיס' : 'כרטיסים'}</span>
              </div>
              <StepButton label="עוד כרטיס" disabled={tickets >= max} onClick={() => setCount(tickets + 1)}>
                +
              </StepButton>
            </div>
            <p className="text-center text-sm font-bold text-brand-black/70">{formatMoney(price)} לכרטיס</p>
            {max <= 10 && (
              <p className="text-center text-sm font-black">
                {max === 1 ? 'נשאר רק כרטיס אחד אחרון!' : `נשארו רק ${max} כרטיסים אחרונים!`} <Emoji>🔥</Emoji>
              </p>
            )}
          </Card>

          <Card className="space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-black">
              <User className="h-5 w-5" />
              פרטי הרוכש
            </h2>
            <Field label="שם מלא">
              <input
                className={inputClass}
                value={buyerName}
                onChange={(event) => setBuyerName(event.target.value)}
                autoComplete="name"
              />
            </Field>
            <Field label="תעודת זהות" hint="לצורך הפקת קבלה על התשלום">
              <input
                className={inputClass}
                inputMode="numeric"
                maxLength={11}
                value={buyerIdNumber}
                onChange={(event) => setBuyerIdNumber(event.target.value.replace(/[^\d\s-]/g, ''))}
                placeholder="9 ספרות"
                autoComplete="off"
              />
            </Field>
            <Field label="אימייל" hint="הקבלה על התשלום תישלח למייל הזה">
              <input
                className={inputClass}
                type="email"
                dir="ltr"
                value={buyerEmail}
                onChange={(event) => setBuyerEmail(event.target.value)}
                placeholder="name@example.com"
                autoComplete="email"
              />
            </Field>
          </Card>

          {extraGuests > 0 && (
            <Card className="space-y-4">
              <h2 className="flex items-center gap-2 text-lg font-black">
                <Users className="h-5 w-5" />
                המשתתפים הנוספים ({extraGuests})
              </h2>
              <p className="text-sm font-bold leading-relaxed text-brand-black/70">
                רשמו את השם המלא של כל מי שמגיע איתכם - ככה נזהה אותו בכניסה. טלפון - רק אם רוצים.
              </p>
              {Array.from({ length: extraGuests }, (_, index) => (
                <Field key={index} label={`משתתף ${index + 2}`}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className={inputClass}
                      value={guests[index] ?? ''}
                      onChange={(event) => setAt(setGuests, index, event.target.value)}
                      placeholder="שם מלא"
                    />
                    <input
                      className={inputClass}
                      type="tel"
                      value={guestPhones[index] ?? ''}
                      onChange={(event) => setAt(setGuestPhones, index, event.target.value)}
                      placeholder="טלפון (לא חובה)"
                    />
                  </div>
                </Field>
              ))}
              <p className="text-xs font-bold text-brand-black/60">בלי טלפון? ישויך מספר הרוכש.</p>
            </Card>
          )}

          <ErrorBanner error={formError} />

          <div className="sticky bottom-0 -mx-4 border-t-[3px] border-brand-black bg-brand-white p-4 sm:mx-0 sm:rounded-3xl sm:border-[3px] sm:shadow-brutal">
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-sm font-extrabold text-brand-black/70">
                {tickets === 1 ? 'כרטיס אחד' : `${tickets} כרטיסים`} · {formatMoney(price)} לכרטיס
              </span>
              <span className="text-2xl font-black">{formatMoney(total)}</span>
            </div>
            <VenueReminder className="mb-3" />
            <p className="mb-3 text-xs font-bold leading-relaxed text-brand-black/70">
              בשלב הבא תשלמו בפייבוקס. חשוב להעביר בדיוק את הסכום הזה - העברה בסכום אחר לא תאושר.
            </p>
            <Button type="submit" busy={submitting} disabled={expired} className="w-full py-4 text-lg">
              <Ticket className="h-6 w-6" />
              המשך לתשלום בפייבוקס
            </Button>
            <ConsentNote className="mt-2" />
          </div>
        </form>

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד 💬</WhatsAppLink>

        <LegalLinks className="pt-6" />
      </main>
    </Sky>
  )
}
