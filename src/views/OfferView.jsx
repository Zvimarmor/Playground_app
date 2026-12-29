import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CalendarClock, Clock, MessageCircle, PartyPopper, Ticket, User, Users } from 'lucide-react'
import { claimWaitlistOffer, fetchConfig, fetchWaitlistOffer } from '../lib/api'
import { formatMoney, formatTime, timeLeftText, isValidEmail, isValidIsraeliId, isValidPhone } from '../lib/format'
import { Button, Card, ErrorBanner, Field, FullPageSpinner, Sky, inputClass } from '../components/ui'
import EventHeader, { VenueReminder } from '../components/EventHeader'
import { EVENT } from '../lib/event'
import { Confirmation, Emoji, Notice, StepButton, WhatsAppLink } from './CustomerView'
import { ConsentNote, LegalLinks } from './LegalView'

/** Same rule as the database (_waitlist_quote): from group_from tickets on, every ticket at the group price. */
export const offerUnit = (quote, tickets) => (tickets >= quote.group_from ? quote.price_group : quote.price_small)
export const offerTotal = (quote, tickets) => tickets * offerUnit(quote, tickets)

const EXPIRED_MESSAGE = 'היי! קיבלתי לינק לכרטיסים מרשימת ההמתנה של הפלייגראונד, אבל התוקף שלו פג 🙈 יש עוד סיכוי?'

/**
 * /offer/:token - the personal link someone on the waitlist gets from /admin.
 * The order form for 1-10 tickets (they pick; it starts at what they asked
 * for), open while sales are paused for everyone else, until the link expires.
 * 1-3 tickets pay the singles PayBox link, 4+ the groups one, at the prices
 * the database quotes.
 */
export default function OfferView() {
  const { token } = useParams()
  const [state, setState] = useState({ loading: true, error: null, offer: null, config: null })

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchWaitlistOffer(token), fetchConfig()])
      .then(([offer, config]) => !cancelled && setState({ loading: false, error: null, offer, config }))
      .catch((error) => !cancelled && setState({ loading: false, error, offer: null, config: null }))
    return () => {
      cancelled = true
    }
  }, [token])

  const { loading, error, offer, config } = state
  if (loading) return <FullPageSpinner />
  if (error) {
    return (
      <Notice icon={CalendarClock} title="שגיאה בטעינה">
        {error.message}
      </Notice>
    )
  }
  if (offer.state === 'used') {
    return (
      <Notice icon={PartyPopper} title="כבר הזמנתם בלינק הזה 🎉">
        ההזמנה נקלטה אצלנו. הכרטיסים מאושרים סופית אחרי שהתשלום בפייבוקס מתקבל. שאלה? כתבו לנו בוואטסאפ.
        <ContactButton message="היי! הזמנתי כרטיסים מהלינק של רשימת ההמתנה ויש לי שאלה" />
      </Notice>
    )
  }
  if (offer.state === 'soldout') {
    return (
      <Notice icon={PartyPopper} title="אזלו הכרטיסים 🙈">
        {offer.name.split(' ')[0]}, הגענו למספר המקסימלי של משתתפים, ולכן אי אפשר להזמין יותר בלינק הזה. אם יתפנה מקום -
        נחזור אליכם.
        <ContactButton message="היי! קיבלתי לינק לכרטיסים מרשימת ההמתנה, אבל כתוב שהכרטיסים אזלו. אם יתפנה מקום אשמח לשמוע" />
      </Notice>
    )
  }
  if (offer.state === 'expired') {
    return (
      <Notice icon={Clock} title="התוקף של הלינק פג">
        {offer.name.split(' ')[0]}, הכרטיסים ששמרנו לכם כבר עברו לבאים בתור. אבל שווה לכתוב לנו - אולי עוד יתפנו{' '}
        <Emoji>🤞</Emoji>
        <ContactButton message={EXPIRED_MESSAGE} />
      </Notice>
    )
  }
  if (offer.state !== 'open' || !offer.quote) {
    return (
      <Notice icon={CalendarClock} title="הלינק אינו תקין">
        אולי הוא הועתק חלקית? אם קיבלתם אותו מאיתנו, כתבו לנו בוואטסאפ.
        <ContactButton message="היי! קיבלתי לינק לכרטיסים מרשימת ההמתנה והוא לא נפתח לי" />
      </Notice>
    )
  }
  return <OfferForm token={token} offer={offer} config={config} />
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

function OfferForm({ token, offer, config }) {
  const navigate = useNavigate()
  const { quote } = offer
  // At most 10, and no more than what is left under the total limit.
  const max = Math.min(quote.max_tickets ?? 10, offer.tickets_left ?? 10)
  const lastTickets = offer.tickets_left != null && offer.tickets_left < (quote.max_tickets ?? 10)
  const [tickets, setTickets] = useState(Math.min(offer.tickets, max))
  const [buyerName, setBuyerName] = useState(offer.name)
  const [buyerIdNumber, setBuyerIdNumber] = useState('')
  const [buyerEmail, setBuyerEmail] = useState(offer.email ?? '')
  const [guests, setGuests] = useState(() => Array(9).fill(''))
  const [guestPhones, setGuestPhones] = useState(() => Array(9).fill(''))
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [confirmation, setConfirmation] = useState(null)

  // Time left on the link, kept current without a reload.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])
  const expired = new Date(offer.expires_at).getTime() <= now

  if (confirmation) {
    const payboxUrl =
      confirmation.order.ticket_type === 'quad' ? config?.paybox_group_url || config?.paybox_url : config?.paybox_url
    return <Confirmation confirmation={confirmation} payboxUrl={payboxUrl} onBack={() => navigate('/')} />
  }

  const first = offer.name.split(' ')[0]
  const extraGuests = tickets - 1
  const total = offerTotal(quote, tickets)
  const unit = offerUnit(quote, tickets)
  // One ticket short of the group price: one more costs only this much.
  const nudge = tickets === quote.group_from - 1 && tickets < max
  const nextCost = offerTotal(quote, tickets + 1) - total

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
    const names = guests.slice(0, extraGuests).map((name) => name.trim())
    if (names.some((name) => name.length < 2)) return setFormError('נא למלא את שמות כל המשתתפים')
    const phones = guestPhones.slice(0, extraGuests).map((phone) => phone.trim())
    if (phones.some((phone) => phone && !isValidPhone(phone))) return setFormError('מספר טלפון של משתתף אינו תקין')

    setSubmitting(true)
    try {
      setConfirmation(
        await claimWaitlistOffer(token, {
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
          aria-labelledby="offer-title"
          className="space-y-3 rounded-3xl border-[3px] border-brand-black bg-brand-lime p-6 text-center shadow-brutal"
        >
          <div className="text-5xl" aria-hidden="true">
            🎉
          </div>
          <h1 id="offer-title" className="text-2xl font-black leading-tight sm:text-3xl">
            היי {first}! התפנו לכם כרטיסים
          </h1>
          <p className="text-base font-bold leading-relaxed">
            ביקשתם ברשימת ההמתנה{' '}
            <strong className="font-black">{offer.tickets === 1 ? 'כרטיס אחד' : `${offer.tickets} כרטיסים`}</strong> -
            ואפשר לבחור כאן כמה שתרצו <Emoji>🎡</Emoji>
          </p>
          {lastTickets && (
            <p className="text-base font-black">
              {max === 1 ? 'נשאר רק כרטיס אחד אחרון!' : `נשארו רק ${max} כרטיסים אחרונים!`} <Emoji>🔥</Emoji>
            </p>
          )}
          <p
            className={`inline-flex items-center gap-2 rounded-xl border-2 border-brand-black px-3 py-1 text-sm font-extrabold ${expired ? 'bg-brand-coral text-brand-white' : 'bg-brand-white'}`}
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            {expired
              ? 'התוקף של הלינק פג'
              : `הלינק פעיל עוד ${timeLeftText(offer.expires_at, now)} (עד ${formatTime(offer.expires_at)})`}
          </p>
        </section>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Card className="space-y-3">
            <span id="offer-tickets-label" className="mb-1.5 block text-center text-lg font-black">
              כמה כרטיסים?
            </span>
            <div role="group" aria-labelledby="offer-tickets-label" className="flex items-center justify-center gap-4">
              <StepButton
                label="כרטיס אחד פחות"
                disabled={tickets <= 1}
                onClick={() => setTickets((n) => Math.max(1, n - 1))}
              >
                −
              </StepButton>
              <output aria-live="polite" className="min-w-24 text-center">
                <span className="block text-4xl font-black leading-none">{tickets}</span>
                <span className="text-sm font-bold text-brand-black/60">{tickets === 1 ? 'כרטיס' : 'כרטיסים'}</span>
              </output>
              <StepButton
                label="עוד כרטיס"
                disabled={tickets >= max}
                onClick={() => setTickets((n) => Math.min(max, n + 1))}
              >
                +
              </StepButton>
            </div>
            <p className="text-center text-sm font-bold text-brand-black/70">
              1-{quote.group_from - 1} כרטיסים: {formatMoney(quote.price_small)} לכרטיס · {quote.group_from} כרטיסים
              ומעלה: {formatMoney(quote.price_group)} לכרטיס
            </p>
            {nudge && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-brand-black bg-brand-yellow p-3">
                <p className="text-sm font-extrabold leading-snug">
                  <Emoji>💡</Emoji> שווה להוסיף עוד כרטיס: מ-{quote.group_from} כרטיסים כל כרטיס ב-
                  {formatMoney(quote.price_group)} במקום {formatMoney(quote.price_small)}, אז עוד כרטיס יעלה לכם רק{' '}
                  {formatMoney(nextCost)}
                </p>
                <button
                  type="button"
                  onClick={() => setTickets((n) => Math.min(max, n + 1))}
                  className="rounded-xl border-2 border-brand-black bg-brand-white px-3 py-1 text-sm font-black shadow-brutal-xs"
                >
                  + הוסיפו כרטיס
                </button>
              </div>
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
                      value={guests[index]}
                      onChange={(event) =>
                        setGuests((list) => list.map((v, i) => (i === index ? event.target.value : v)))
                      }
                      placeholder="שם מלא"
                    />
                    <input
                      className={inputClass}
                      type="tel"
                      value={guestPhones[index]}
                      onChange={(event) =>
                        setGuestPhones((list) => list.map((v, i) => (i === index ? event.target.value : v)))
                      }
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
                {tickets === 1 ? 'כרטיס אחד' : `${tickets} כרטיסים`} · {formatMoney(unit)} לכרטיס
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
