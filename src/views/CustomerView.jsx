import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarClock, Camera, CheckCircle2, ChevronLeft, DoorOpen, ExternalLink, Lock, MessageCircle, PauseCircle, ShieldCheck, Ticket,
  User,
  Users, X,
} from 'lucide-react'
import { fetchConfig, fetchSoldCount, fetchTierSales, fetchTiers, createOrder, joinWaitlist } from '../lib/api'
import {
  GROUP_SOLD_OUT_NOTE, TICKET_TYPE_LIST, TICKET_TYPES, formatDateTime, formatMoney, isValidEmail, isValidIsraeliId,
  isValidPhone,
} from '../lib/format'
import { isTypeAvailable, msUntilNextTierChange, priceFor, resolveActiveTier } from '../lib/tiers'
import PriceStairs from '../components/RoundPrices'
import { BackButton, Button, Card, ErrorBanner, Field, FullPageSpinner, Sky, inputClass } from '../components/ui'
import EventHeader from '../components/EventHeader'
import { EVENT } from '../lib/event'
import { ConsentNote, LegalLinks } from './LegalView'
import { MarketBoard } from './MarketView'

/** 'before' | 'after' | 'closed' | 'open' */
function salesState(config) {
  if (!config || !config.is_active) return 'closed'
  const now = Date.now()
  if (now < new Date(config.sales_start_at).getTime()) return 'before'
  if (now > new Date(config.sales_end_at).getTime()) return 'after'
  return 'open'
}

export function Notice({ icon: Icon, title, children }) {
  return (
    <Sky>
      <div className="flex min-h-screen flex-col p-4 sm:p-6">
        <div className="grid flex-1 place-items-center">
          <Card className="max-w-md text-center">
            <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-2xl border-2 border-brand-black bg-brand-yellow shadow-brutal-xs">
              <Icon className="h-8 w-8 text-brand-black" />
            </div>
            <h1 className="text-2xl font-black">{title}</h1>
            <div className="mt-2 text-sm font-bold leading-relaxed text-brand-black/70">{children}</div>
          </Card>
        </div>
        <StaffFooter />
      </div>
    </Sky>
  )
}

/**
 * A quiet way in for the door team and the admin, kept faint so buyers read
 * past it. The staff pages still ask for their PIN - this only saves typing
 * the address.
 */
function StaffFooter() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <footer className="space-y-2 pt-10 text-center">
      <LegalLinks />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-brand-cream/40
          transition hover:text-brand-cream/80 focus-visible:text-brand-cream/80"
      >
        <Lock className="h-3 w-3" />
        צוות
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-brand-black/60 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="staff-dialog-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-xs space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-5 text-right shadow-brutal-lg"
          >
            <div className="flex items-center justify-between">
              <h2 id="staff-dialog-title" className="text-lg font-black">
                כניסת צוות
              </h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="סגירה" className="p-1" autoFocus>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-2">
              <StaffLink to="/door" icon={DoorOpen}>
                הלפרים
              </StaffLink>
              <StaffLink to="/admin" icon={ShieldCheck}>
                מנהלים
              </StaffLink>
            </div>
          </div>
        </div>
      )}
    </footer>
  )
}

function StaffLink({ to, icon: Icon, children }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-white px-4 py-3
        text-sm font-extrabold shadow-brutal-sm transition-all hover:bg-brand-yellow
        active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs"
    >
      <Icon className="h-5 w-5" />
      {children}
    </Link>
  )
}

export default function CustomerView() {
  return EVENT.isOver ? <ThankYou /> : <TicketSales />
}

/** Post-event landing page: a thank-you note and the way into the group. */
function ThankYou() {
  return (
    <Sky>
      <div className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader compact />
        </div>

        <section className="rounded-2xl border-4 border-brand-black bg-brand-yellow p-8 text-center shadow-[8px_8px_0px_#000]">
          <h2 className="text-3xl font-black leading-tight">וואו, איזה מטורף היה! 🛝✨🪩</h2>
          <p className="mt-4 text-base font-bold leading-relaxed">
            תודה לכל מי שבא/ה להרים, לרקוד ולהציף את הרחבה באנרגיות הכי טובות בעיר 🌅🍃
          </p>
          <p className="mt-4 text-lg font-black">היה פשוט מושלם. נתראה במסיבה הבאה! 😉🍺🎶</p>
        </section>

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד למסיבה הבאה 💬</WhatsAppLink>

        <FindPhotosLink />

        <StaffFooter />
      </div>
    </Sky>
  )
}

/** Way into /find-photos - styled like WhatsAppLink, in the primary coral. */
function FindPhotosLink() {
  return (
    <Link
      to="/find-photos"
      className="flex items-center gap-3 rounded-3xl border-[3px] border-brand-black bg-brand-coral p-4
        text-brand-white shadow-brutal transition-all hover:bg-brand-black
        active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs"
    >
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border-2 border-brand-black bg-brand-yellow text-brand-black shadow-brutal-xs">
        <Camera className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1 text-base font-black leading-snug">
        מצא את התמונות שלי / Find My Photos
      </span>
      <ChevronLeft className="h-5 w-5 shrink-0" />
    </Link>
  )
}

function TicketSales() {
  const [state, setState] = useState({ loading: true, error: null, config: null, tiers: [], sold: {}, soldTotal: 0 })
  const [ticketType, setTicketType] = useState('single')
  const [buyerName, setBuyerName] = useState('')
  const [buyerPhone, setBuyerPhone] = useState('')
  const [buyerIdNumber, setBuyerIdNumber] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [guests, setGuests] = useState(['', '', ''])
  const [guestPhones, setGuestPhones] = useState(['', '', ''])
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [confirmation, setConfirmation] = useState(null)

  // Sold per round (for the price) and in all (for the cap), after an order or
  // a failed one, so the page shows what the next order will actually get.
  const refreshCounts = () =>
    Promise.all([fetchTierSales(), fetchSoldCount(), fetchConfig()])
      .then(([sold, soldTotal, config]) => setState((prev) => ({ ...prev, sold, soldTotal, config: config ?? prev.config })))
      .catch(() => {})

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchConfig(), fetchTiers(), fetchTierSales(), fetchSoldCount()])
      .then(([config, tiers, sold, soldTotal]) => {
        if (!cancelled) setState({ loading: false, error: null, config, tiers, sold, soldTotal })
      })
      .catch((error) => {
        if (!cancelled) setState((prev) => ({ ...prev, loading: false, error }))
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Back from the confirmation to a blank form, with the sold count refreshed
  // so the round and price reflect the order that was just placed.
  const startOver = () => {
    setConfirmation(null)
    setTicketType('single')
    setBuyerName('')
    setBuyerPhone('')
    setBuyerIdNumber('')
    setBuyerEmail('')
    setGuests(['', '', ''])
    setGuestPhones(['', '', ''])
    window.scrollTo(0, 0)
    refreshCounts()
  }

  // A round can end by date while the page is open: re-render at that moment
  // (and refresh the counts) so the price shown is the one the order will get.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const ms = msUntilNextTierChange(state.tiers, now)
    if (ms === null || ms > 2 ** 31 - 1) return undefined
    const timer = setTimeout(() => {
      setNow(Date.now())
      refreshCounts()
    }, ms + 1000)
    return () => clearTimeout(timer)
  }, [state.tiers, now])

  const { config, tiers, sold, soldTotal, loading, error } = state
  // Tickets left before sales pause (events_config.sales_cap); null = no cap.
  // Any order is taken while one is left, so a group may overflow by up to 3.
  const salesCapLeft = config?.sales_cap == null ? null : Math.max(0, config.sales_cap - soldTotal)
  // The total limit (events_config.total_cap, 350): at 0 the page goes back to
  // the sold-out page with the board, by itself. The database refuses anything past it.
  const totalLeft = config?.total_cap == null ? null : Math.max(0, config.total_cap - soldTotal)
  const capLeft = salesCapLeft == null ? totalLeft : totalLeft == null ? salesCapLeft : Math.min(salesCapLeft, totalLeft)
  const { tier } = useMemo(
    () => resolveActiveTier(tiers, sold, now),
    [tiers, sold, now]
  )
  // The last round sells singles only, so a stale "quad" selection falls back
  // to a single rather than rendering a price the tier does not offer.
  const selectedType = isTypeAvailable(tier, ticketType) ? ticketType : 'single'

  if (loading) return <FullPageSpinner />
  if (error) {
    return (
      <Notice icon={CalendarClock} title="שגיאה בטעינה">
        {error.message}
      </Notice>
    )
  }

  if (confirmation) {
    const payboxUrl =
      confirmation.order.ticket_type === 'quad'
        ? config.paybox_group_url || config.paybox_url
        : config.paybox_url
    return <Confirmation confirmation={confirmation} payboxUrl={payboxUrl} onBack={startOver} />
  }

  const status = salesState(config)
  if (status === 'closed') {
    return <Notice icon={CalendarClock} title="המכירה סגורה">המכירה אינה פעילה כרגע. נתראה בפעם הבאה!</Notice>
  }
  if (status === 'before') {
    return (
      <Notice icon={CalendarClock} title="המכירה עוד לא נפתחה">
        המכירה תיפתח בתאריך <strong>{formatDateTime(config.sales_start_at)}</strong>. שווה לחזור לכאן בזמן.
      </Notice>
    )
  }
  if (status === 'after') {
    return (
      <Notice icon={CalendarClock} title="המכירה נסגרה">
        המכירה נסגרה בתאריך <strong>{formatDateTime(config.sales_end_at)}</strong>.
      </Notice>
    )
  }
  // Paused by hand (sales_paused), or the cap is reached: the waitlist instead.
  if (config.sales_paused || capLeft === 0) return <SalesPaused />
  // No active round means every public seat across all tiers is taken.
  if (!tier) return <SoldOut />

  const meta = TICKET_TYPES[selectedType]
  const extraGuests = meta.count - 1
  const pricing = priceFor(tier, selectedType)

  const handleSubmit = async (event) => {
    event.preventDefault()
    setFormError(null)

    if (buyerName.trim().length < 2) return setFormError('נא למלא שם מלא')
    if (!isValidPhone(buyerPhone)) return setFormError('נא למלא מספר טלפון תקין')
    if (!buyerIdNumber.trim()) return setFormError('נא למלא מספר תעודת זהות')
    if (!isValidIsraeliId(buyerIdNumber)) {
      return setFormError('מספר תעודת הזהות אינו תקין - בדקו את הספרות (9 ספרות, כולל ספרת ביקורת)')
    }
    if (!buyerEmail.trim()) return setFormError('נא למלא כתובת אימייל - אליה תישלח הקבלה')
    if (!isValidEmail(buyerEmail)) return setFormError('כתובת האימייל אינה תקינה - בדקו שהיא בצורה name@example.com')
    const names = guests.slice(0, extraGuests).map((name) => name.trim())
    if (names.some((name) => name.length < 2)) return setFormError('נא למלא את שמות כל המשתתפים')
    const phones = guestPhones.slice(0, extraGuests).map((phone) => phone.trim())
    if (phones.some((phone) => phone && !isValidPhone(phone))) {
      return setFormError('מספר טלפון של משתתף אינו תקין')
    }

    setSubmitting(true)
    try {
      const result = await createOrder({
        buyerName, buyerPhone, buyerIdNumber, buyerEmail, ticketType: selectedType, guestNames: names, guestPhones: phones,
      })
      setConfirmation(result)
    } catch (err) {
      setFormError(err.message)
      // Most failures mean the page is stale (tier moved on, seats ran out),
      // so bring the round and price shown here up to date.
      refreshCounts()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sky>
      <div className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader />
        </div>

        <PriceStairs tiers={tiers} activeTier={tier} now={now} />

        {totalLeft != null && totalLeft <= 50 && (
          <p className="rotate-[1deg] rounded-2xl border-[3px] border-brand-black bg-brand-yellow px-4 py-3 text-center text-lg font-black shadow-brutal-sm">
            <Emoji>🔥</Emoji> {totalLeft === 1 ? 'נשאר כרטיס אחד אחרון!' : `נשארו רק ${totalLeft} כרטיסים אחרונים!`} <Emoji>🔥</Emoji>
          </p>
        )}

        <section className="space-y-3">
          <h2 className="text-lg font-black text-brand-cream">בחירת כרטיס</h2>
          {TICKET_TYPE_LIST.map((option) => (
            <TicketOption
              key={option.key}
              option={option}
              pricing={priceFor(tier, option.key)}
              selected={option.key === selectedType}
              disabled={!isTypeAvailable(tier, option.key)}
              onSelect={() => setTicketType(option.key)}
            />
          ))}
        </section>

        <form onSubmit={handleSubmit} className="space-y-4">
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
                placeholder="ישראל ישראלי"
                autoComplete="name"
              />
            </Field>
            <Field label="טלפון" hint="לצורך זיהוי בכניסה ועדכונים על האירוע">
              <input
                className={inputClass}
                type="tel"
                value={buyerPhone}
                onChange={(event) => setBuyerPhone(event.target.value)}
                placeholder="050-0000000"
                autoComplete="tel"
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
              {Array.from({ length: extraGuests }, (_, index) => (
                <Field key={index} label={`משתתף ${index + 2}`}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className={inputClass}
                      value={guests[index]}
                      onChange={(event) => {
                        const next = [...guests]
                        next[index] = event.target.value
                        setGuests(next)
                      }}
                      placeholder="שם מלא"
                    />
                    <input
                      className={inputClass}
                      type="tel"
                      value={guestPhones[index]}
                      onChange={(event) => {
                        const next = [...guestPhones]
                        next[index] = event.target.value
                        setGuestPhones(next)
                      }}
                      placeholder="טלפון (לא חובה)"
                    />
                  </div>
                </Field>
              ))}
              <p className="text-xs font-bold text-brand-black/60">
                בלי טלפון? ישויך מספר הרוכש.
              </p>
            </Card>
          )}

          <ErrorBanner error={formError} />

          <div className="sticky bottom-0 -mx-4 border-t-[3px] border-brand-black bg-brand-white p-4 sm:mx-0 sm:rounded-3xl sm:border-[3px] sm:shadow-brutal">
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-sm font-extrabold text-brand-black/70">
                {meta.label} · {meta.count} {meta.count === 1 ? 'כרטיס' : 'כרטיסים'}
              </span>
              <span className="text-2xl font-black">{formatMoney(pricing.total)}</span>
            </div>
            <Button type="submit" busy={submitting} className="w-full py-4 text-lg">
              <Ticket className="h-6 w-6" />
              המשך לתשלום בפייבוקס
            </Button>
            <ConsentNote className="mt-2" />
          </div>
        </form>

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד 💬</WhatsAppLink>

        <StaffFooter />
      </div>
    </Sky>
  )
}

/**
 * Shown instead of the order form once the sales cap is reached: sales are
 * paused, not over. One clear action - a WhatsApp message to the team, typed in
 * for them - so they hear first if more tickets open.
 */
function SalesPaused() {
  if (EVENT.pausedMode === 'soldout') return <AllSold />
  const waitlist = EVENT.pausedMode === 'waitlist'
  return (
    <Sky>
      <main className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader />
        </div>

        <section
          aria-labelledby="paused-title"
          className="space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-yellow p-6 text-center shadow-brutal"
        >
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border-2 border-brand-black bg-brand-white shadow-brutal-xs">
            <PauseCircle className="h-8 w-8" aria-hidden="true" />
          </div>
          <h2 id="paused-title" className="text-2xl font-black leading-tight sm:text-3xl">
            מכירת הכרטיסים נעצרה כרגע
          </h2>
          {waitlist ? (
            <p className="text-base font-bold leading-relaxed">
              כל הכרטיסים שפתחנו למכירה נחטפו <Emoji>🔥</Emoji> אנחנו בודקים עכשיו אם אפשר להכניס עוד אנשים, ואם כן - מי
              שברשימת ההמתנה ישמע ראשון <Emoji>🤞</Emoji>
            </p>
          ) : (
            <>
              <p className="text-base font-bold leading-relaxed">
                כל הכרטיסים שפתחנו למכירה נחטפו <Emoji>🔥</Emoji> אנחנו בודקים עכשיו אם אפשר להכניס עוד אנשים, ואם כן -
                המכירה תיפתח שוב <Emoji>🤞</Emoji>
              </p>
              <p className="text-base font-bold leading-relaxed">
                רוצים כרטיס? <Emoji>🎟️</Emoji> שלחו לנו הודעה בוואטסאפ, ונעדכן אתכם ברגע שהמכירה חוזרת{' '}
                <Emoji>💛</Emoji>
              </p>
              <PausedWhatsAppButton />
            </>
          )}
        </section>

        {waitlist && <WaitlistForm />}

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד 💬</WhatsAppLink>

        <StaffFooter />
      </main>
    </Sky>
  )
}

/** 'soldout' mode: everything is sold and the waitlist is closed. */
function AllSold() {
  return (
    <Sky>
      <main className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader />
        </div>

        <section
          aria-labelledby="sold-title"
          className="space-y-3 rounded-3xl border-[3px] border-brand-black bg-brand-yellow p-6 text-center shadow-brutal"
        >
          <h2 id="sold-title" className="text-2xl font-black leading-tight sm:text-3xl">
            כל הכרטיסים נמכרו! <Emoji>🎉</Emoji>
          </h2>
          <p className="text-base font-bold leading-relaxed">
            תודה לכל מי שקנה <Emoji>💛</Emoji> רשימת ההמתנה נסגרה. מישהו לא יכול להגיע? כאן בלוח אפשר למכור ולקנות כרטיסים{' '}
            <Emoji>👇</Emoji>
          </p>
        </section>

        <MarketBoard />

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד 💬</WhatsAppLink>

        <StaffFooter />
      </main>
    </Sky>
  )
}

/** 'whatsapp' mode: opens a chat with the team, the message typed in. */
function PausedWhatsAppButton() {
  // api.whatsapp.com directly: wa.me's redirect turns emojis into "�".
  const href = `https://api.whatsapp.com/send?phone=${EVENT.contactPhone}&text=${encodeURIComponent(EVENT.pausedMessage)}`
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex w-full items-center justify-center gap-3 rounded-2xl border-[3px] border-brand-black bg-brand-whatsapp px-5 py-4
        text-lg font-black text-brand-black shadow-brutal transition-all hover:bg-brand-lime
        focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-brand-black
        active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs"
    >
      <MessageCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
      שלחו לנו הודעה בוואטסאפ
      <span className="sr-only">(נפתח בוואטסאפ, עם הודעה מוכנה)</span>
    </a>
  )
}

// This browser's own entry, so coming back shows "you're on the list".
const WAITLIST_KEY = 'playground-waitlist'
const MAX_WAITLIST_TICKETS = 10

function readSavedEntry() {
  try {
    return JSON.parse(localStorage.getItem(WAITLIST_KEY)) || null
  } catch {
    return null
  }
}

/**
 * 'waitlist' mode: name, phone and exactly how many tickets. Signing up again
 * with the same phone updates the entry and keeps its place in line.
 */
function WaitlistForm() {
  const saved = readSavedEntry()
  const [entry, setEntry] = useState(saved)
  const [editing, setEditing] = useState(!saved)
  const [name, setName] = useState(saved?.name ?? '')
  const [phone, setPhone] = useState(saved?.phone ?? '')
  const [email, setEmail] = useState(saved?.email ?? '')
  const [tickets, setTickets] = useState(saved?.tickets ?? 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const submit = async (event) => {
    event.preventDefault()
    setError(null)
    if (name.trim().length < 2) return setError('נא למלא שם מלא')
    if (!isValidPhone(phone)) return setError('נא למלא מספר טלפון תקין')
    if (!email.trim()) return setError('נא למלא כתובת אימייל')
    if (!isValidEmail(email)) return setError('כתובת האימייל אינה תקינה - בדקו שהיא בצורה name@example.com')
    setBusy(true)
    try {
      const result = await joinWaitlist({ name: name.trim(), phone: phone.trim(), email: email.trim(), tickets })
      const next = { name: name.trim(), phone: phone.trim(), email: email.trim(), tickets: result.tickets }
      localStorage.setItem(WAITLIST_KEY, JSON.stringify(next))
      setEntry({ ...next, updated: result.updated })
      setEditing(false)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (entry && !editing) {
    return (
      <section
        aria-labelledby="waitlist-done-title"
        aria-live="polite"
        className="space-y-3 rounded-3xl border-[3px] border-brand-black bg-brand-lime p-6 text-center shadow-brutal"
      >
        <div className="text-5xl" aria-hidden="true">
          🎉
        </div>
        <h2 id="waitlist-done-title" className="text-2xl font-black leading-tight">
          {entry.updated ? 'עודכן!' : 'יש! אתם ברשימת ההמתנה'}
        </h2>
        <p className="text-base font-bold leading-relaxed">
          {entry.name.split(' ')[0]}, שמרנו לכם{' '}
          <strong className="font-black">{entry.tickets === 1 ? 'כרטיס אחד' : `${entry.tickets} כרטיסים`}</strong> ברשימת
          ההמתנה <Emoji>🎟️</Emoji>
        </p>
        <p className="text-base font-bold leading-relaxed">
          ברגע שיתפנו כרטיסים נחזור אליכם לפי הסדר <Emoji>✨</Emoji>
        </p>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="text-sm font-extrabold underline decoration-2 underline-offset-4"
        >
          רוצים לשנות את מספר הכרטיסים?
        </button>
      </section>
    )
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4" aria-labelledby="waitlist-title" noValidate>
        <div className="text-center">
          <h2 id="waitlist-title" className="text-2xl font-black leading-tight">
            הצטרפו לרשימת ההמתנה <Emoji>🎡</Emoji>
          </h2>
          <p className="mt-1 text-sm font-bold text-brand-black/70">
            כמה פרטים וכמה כרטיסים. נחזור אליכם לפי סדר ההרשמה, ובלי שום התחייבות <Emoji>💛</Emoji>
          </p>
        </div>

        <Field label="שם מלא">
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="ישראל ישראלי"
            autoComplete="name"
            required
          />
        </Field>
        <Field label="טלפון" hint="כאן נחזור אליכם כשיתפנו כרטיסים">
          <input
            className={inputClass}
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="050-0000000"
            autoComplete="tel"
            required
          />
        </Field>
        <Field label="אימייל" hint="אם יתפנה לכם כרטיס, הקבלה תישלח לכאן">
          <input
            className={inputClass}
            type="email"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            autoComplete="email"
            required
          />
        </Field>

        <div>
          <span id="waitlist-tickets-label" className="mb-1.5 block text-sm font-extrabold">
            כמה כרטיסים אתם צריכים?
          </span>
          <div role="group" aria-labelledby="waitlist-tickets-label" className="flex items-center justify-center gap-4">
            <StepButton
              label="כרטיס אחד פחות"
              disabled={tickets <= 1}
              onClick={() => setTickets((count) => Math.max(1, count - 1))}
            >
              −
            </StepButton>
            <output aria-live="polite" className="min-w-24 text-center">
              <span className="block text-4xl font-black leading-none">{tickets}</span>
              <span className="text-sm font-bold text-brand-black/60">{tickets === 1 ? 'כרטיס' : 'כרטיסים'}</span>
            </output>
            <StepButton
              label="עוד כרטיס"
              disabled={tickets >= MAX_WAITLIST_TICKETS}
              onClick={() => setTickets((count) => Math.min(MAX_WAITLIST_TICKETS, count + 1))}
            >
              +
            </StepButton>
          </div>
        </div>

        <ErrorBanner error={error} />

        <Button type="submit" busy={busy} className="w-full py-4 text-lg">
          {entry ? 'עדכון הפרטים' : 'שריינו לי מקום ברשימה'} <Emoji>✨</Emoji>
        </Button>
        {entry && (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="block w-full text-center text-sm font-extrabold underline decoration-2 underline-offset-4"
          >
            ביטול
          </button>
        )}
      </form>
    </Card>
  )
}

export function StepButton({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-14 w-14 place-items-center rounded-2xl border-[3px] border-brand-black bg-brand-yellow text-3xl font-black
        shadow-brutal-sm transition-all active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs
        disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span aria-hidden="true">{children}</span>
    </button>
  )
}

/** A decorative emoji, skipped by screen readers so the sentence reads cleanly. */
export const Emoji = ({ children }) => <span aria-hidden="true">{children}</span>

/** Shown instead of the order form once all public tickets are sold. */
function SoldOut() {
  return (
    <Sky>
      <div className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader />
        </div>

        <section className="rounded-2xl border-4 border-brand-black bg-brand-yellow p-6 text-center shadow-brutal">
          <h2 className="text-2xl font-black leading-tight sm:text-3xl">אופס, אזלו הכרטיסים! 🛝✨</h2>
          <p className="mt-3 text-base font-bold leading-relaxed">
            כל הכרטיסים למכירה המוקדמת נמכרו!
            <br />
            מכירת כרטיסים נוספת תתאפשר ביום האירוע בכניסה (בדלת) על בסיס מקום פנוי בלבד 🌅
          </p>
        </section>

        <WhatsAppLink>להצטרפות לקבוצת הוואטסאפ של הפלייגראונד 💬</WhatsAppLink>

        <StaffFooter />
      </div>
    </Sky>
  )
}

function TicketOption({ option, pricing, selected, disabled, disabledNote = GROUP_SOLD_OUT_NOTE, onSelect }) {
  const isGroup = option.count > 1
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      className={`w-full rounded-3xl border-[3px] border-brand-black p-4 text-right shadow-brutal
        transition-all active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs
        disabled:cursor-not-allowed disabled:active:translate-x-0 disabled:active:translate-y-0
        disabled:active:shadow-brutal ${
          disabled ? 'bg-brand-white/60' : selected ? 'bg-brand-yellow' : 'bg-brand-white'
        }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {isGroup ? <Users className="h-5 w-5" /> : <User className="h-5 w-5" />}
            <span className="text-lg font-black">{option.label}</span>
            <span className="text-sm font-bold text-brand-black/60">
              {option.count} {option.count === 1 ? 'כרטיס' : 'כרטיסים'}
            </span>
          </div>

          {disabled ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black bg-brand-coral px-3 py-1 text-xs font-extrabold text-brand-white">
              <Lock className="h-3.5 w-3.5" />
              {disabledNote}
            </div>
          ) : (
            <>
              {isGroup && (
                <div className="mt-2 text-sm font-bold text-brand-black/60">
                  {formatMoney(pricing.perPerson)} לאדם
                </div>
              )}
            </>
          )}
        </div>

        {!disabled && (
          <div className="shrink-0 text-3xl font-black">{formatMoney(pricing.total)}</div>
        )}
      </div>
    </button>
  )
}

export function Confirmation({ confirmation, payboxUrl, onBack }) {
  const { order, tierName } = confirmation
  return (
    <Sky>
      <div className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <BackButton onClick={onBack} />
        <div>
          <EventHeader compact venueNote />
        </div>

        <Card className="space-y-4 text-center">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border-2 border-brand-black bg-brand-lime shadow-brutal-xs">
            <CheckCircle2 className="h-9 w-9 text-brand-black" />
          </div>
          <h1 className="text-3xl font-black leading-tight">
            ההרשמה נקלטה!
            <span className="mt-2 block text-2xl">
              עכשיו נשאר רק לשלם&nbsp;😊
            </span>
          </h1>
          <p className="text-sm font-bold leading-relaxed text-brand-black/70">
            הקפידו לרשום את השם המלא בהערת ההעברה.
            הכרטיסים יאושרו סופית לאחר קליטת התשלום.
          </p>

          <div className="space-y-1 rounded-2xl border-[3px] border-brand-black bg-brand-yellow p-4 text-sm font-bold">
            <Row label="שם">{order.buyer_name}</Row>
            {TICKET_TYPES[order.ticket_type]?.count === order.tickets_count && (
              <Row label="סוג כרטיס">{TICKET_TYPES[order.ticket_type].label}</Row>
            )}
            <Row label="מספר כרטיסים">{order.tickets_count}</Row>
            <Row label="סבב">{tierName}</Row>
            <Row label="סכום להעברה">
              <strong className="text-xl font-black">{formatMoney(order.total_amount)}</strong>
            </Row>
          </div>

          <p className="rounded-xl border-2 border-black bg-brand-yellow p-3 text-center text-sm font-bold text-black shadow-[3px_3px_0px_#000]">
            שימו לב: כדי שהכרטיס יאושר, חשוב להעביר בדיוק את הסכום שמופיע למעלה. העברות בסכום שונה לא
            יאושרו וההזמנה תבוטל אוטומטית (וחבל לפספס את המקום ברחבה&nbsp;💃🕺).
          </p>

          <a href={payboxUrl} target="_blank" rel="noopener noreferrer" className="block">
            <Button className="w-full py-4 text-lg" type="button">
              <ExternalLink className="h-5 w-5" />
              לתשלום בפייבוקס
            </Button>
          </a>
        </Card>

        <WhatsAppLink>עדיין לא בקבוצת הוואטסאפ? מוזמנים להצטרף! 💬</WhatsAppLink>
      </div>
    </Sky>
  )
}

export function WhatsAppLink({ children }) {
  return (
    <a
      href={EVENT.whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-3 rounded-3xl border-[3px] border-brand-black bg-brand-whatsapp p-4
        text-brand-black shadow-brutal transition-all hover:bg-brand-lime
        active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs"
    >
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border-2 border-brand-black bg-brand-white shadow-brutal-xs">
        <MessageCircle className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1 text-base font-black leading-snug">{children}</span>
      <ExternalLink className="h-5 w-5 shrink-0" />
    </a>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-brand-black/70">{label}</span>
      <span>{children}</span>
    </div>
  )
}
