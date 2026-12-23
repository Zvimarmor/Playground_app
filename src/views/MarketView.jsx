import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BadgeCheck, CalendarClock, Copy, MessageCircle, RefreshCw, Search, Ticket, Trash2, Users } from 'lucide-react'
import {
  checkTicket, createBuyListing, createSellListing, fetchListing, fetchMarketBoard, fetchMarketContact,
  fetchSellerTickets, transferTicket, updateListing,
} from '../lib/api'
import { formatMoney, isValidIsraeliId, isValidPhone, timeLeftText, whatsappUrl } from '../lib/format'
import { Badge, Button, Card, ConfirmDialog, ErrorBanner, Field, FullPageSpinner, Sky, Spinner, inputClass } from '../components/ui'
import EventHeader from '../components/EventHeader'
import { LegalLinks } from './LegalView'

const Emoji = ({ children }) => <span aria-hidden="true">{children}</span>

/* ------------------------------ saved posts ------------------------------ */

// The posts made in this browser, so the board can link back to them.
const SAVED_KEY = 'playground-market'

const readSaved = () => {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const savePost = (token, kind) => {
  const list = readSaved().filter((post) => post.token !== token)
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ token, kind }, ...list].slice(0, 10)))
  } catch {
    // Private mode: the manage link still works, it just isn't remembered.
  }
}

const forgetPost = (token) => {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(readSaved().filter((post) => post.token !== token)))
  } catch {
    // ignore
  }
}

/* -------------------------------- helpers -------------------------------- */

const ticketsText = (n) => (n === 1 ? 'כרטיס אחד' : `${n} כרטיסים`)

const agoText = (iso, now = Date.now()) => {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
  if (minutes < 2) return 'עכשיו'
  if (minutes < 60) return `לפני ${minutes} דקות`
  const hours = Math.floor(minutes / 60)
  if (hours === 1) return 'לפני שעה'
  if (hours === 2) return 'לפני שעתיים'
  if (hours < 24) return `לפני ${hours} שעות`
  return hours < 48 ? 'אתמול' : `לפני ${Math.floor(hours / 24)} ימים`
}

const checkUrl = () => `${window.location.origin}/?check=1`

/* ------------------------------ the board -------------------------------- */

/**
 * The home page after the sell-out: people post a ticket for sale or that
 * they are looking for one, and talk on WhatsApp. Loads once, again when the
 * tab comes back into view, and on "refresh" - no live connection, so it
 * costs the database one small query per visit.
 */
export function MarketBoard() {
  const [board, setBoard] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [tab, setTab] = useState('sell')
  const [mode, setMode] = useState(() =>
    new URLSearchParams(window.location.search).has('check') ? 'check' : null
  )
  const [saved] = useState(readSaved)

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      setBoard(await fetchMarketBoard())
      setError(null)
    } catch (err) {
      setError(err)
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    load()
    const onVisible = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const sell = board?.sell ?? []
  const buy = board?.buy ?? []
  const listings = tab === 'sell' ? sell : buy

  return (
    <div className="space-y-5">
      <section
        aria-labelledby="market-title"
        className="space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-5 shadow-brutal"
      >
        <div className="text-center">
          <h2 id="market-title" className="text-2xl font-black leading-tight sm:text-3xl">
            לוח החלפת כרטיסים <Emoji>🔁</Emoji>
          </h2>
          <p className="mt-2 text-sm font-bold leading-relaxed text-brand-black/70 sm:text-base">
            יש לכם כרטיס ולא תוכלו להגיע? מחפשים כרטיס? מפרסמים כאן, מדברים בוואטסאפ, והכרטיס עובר על שם הקונה דרך האתר.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={mode === 'sell' ? 'danger' : 'primary'}
            className="py-4 text-base"
            onClick={() => setMode(mode === 'sell' ? null : 'sell')}
            aria-expanded={mode === 'sell'}
          >
            <Ticket className="h-5 w-5" aria-hidden="true" />
            יש לי כרטיס למכירה
          </Button>
          <Button
            variant={mode === 'buy' ? 'danger' : 'success'}
            className="py-4 text-base"
            onClick={() => setMode(mode === 'buy' ? null : 'buy')}
            aria-expanded={mode === 'buy'}
          >
            <Search className="h-5 w-5" aria-hidden="true" />
            מחפשים כרטיס
          </Button>
        </div>

        {mode === 'sell' && <SellForm onClose={() => setMode(null)} />}
        {mode === 'buy' && <BuyForm onClose={() => setMode(null)} />}

        {saved.length > 0 && (
          <div className="rounded-2xl border-2 border-brand-black bg-brand-yellow p-3 text-sm font-bold">
            <p className="font-black">המודעות שלכם:</p>
            <ul className="mt-1 space-y-1">
              {saved.map((post) => (
                <li key={post.token}>
                  <Link to={`/market/${post.token}`} className="underline underline-offset-2">
                    {post.kind === 'sell' ? 'כרטיסים שאני מוכר/ת' : 'כרטיסים שאני מחפש/ת'} - לניהול ולהעברת כרטיס
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-label="המודעות בלוח" className="space-y-3">
        <div className="flex items-center gap-2">
          <div role="tablist" className="grid flex-1 grid-cols-2 gap-2">
            {[
              { key: 'sell', label: 'למכירה', count: sell.length },
              { key: 'buy', label: 'מחפשים', count: buy.length },
            ].map((option) => (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={tab === option.key}
                onClick={() => setTab(option.key)}
                className={`rounded-2xl border-[3px] border-brand-black px-3 py-2.5 text-base font-black shadow-brutal-sm transition-all ${
                  tab === option.key ? 'bg-brand-yellow' : 'bg-brand-white/80'
                }`}
              >
                {option.label} · {board ? option.count : '…'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={load}
            aria-label="רענון הלוח"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border-[3px] border-brand-black bg-brand-white shadow-brutal-sm"
          >
            <RefreshCw className={`h-5 w-5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>

        <ErrorBanner error={error} />

        {!board && !error ? (
          <div className="grid place-items-center py-8">
            <Spinner className="h-8 w-8" />
          </div>
        ) : listings.length === 0 ? (
          <p className="rounded-2xl border-[3px] border-brand-black bg-brand-white/90 p-5 text-center text-sm font-bold shadow-brutal-sm">
            {tab === 'sell'
              ? 'אין כרגע כרטיסים למכירה. שווה לפרסם שאתם מחפשים - מי שמוכר יראה אתכם 👀'
              : 'אף אחד לא מחפש כרגע. יש לכם כרטיס? פרסמו אותו 🎟️'}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {listings.map((listing) => (
              <ListingCard key={listing.id} listing={listing} kind={tab} />
            ))}
          </ul>
        )}
      </section>

      <HowItWorks />

      <Card className="space-y-3">
        <button
          type="button"
          onClick={() => setMode(mode === 'check' ? null : 'check')}
          aria-expanded={mode === 'check'}
          className="flex w-full items-center justify-between gap-2 text-right"
        >
          <span className="flex items-center gap-2 text-lg font-black">
            <BadgeCheck className="h-5 w-5" aria-hidden="true" />
            קניתם כרטיס בלוח? בדקו שהוא עבר אליכם
          </span>
          <span aria-hidden="true" className="text-xl font-black">
            {mode === 'check' ? '−' : '+'}
          </span>
        </button>
        {mode === 'check' && <CheckForm />}
      </Card>
    </div>
  )
}

function ListingCard({ listing, kind }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const message =
    kind === 'sell'
      ? `היי ${listing.name}! ראיתי בלוח של הפלייגראונד שיש לך ${ticketsText(listing.tickets)} לסילבסטר ב-${formatMoney(listing.price)} לכרטיס 🎟️ עדיין רלוונטי?`
      : `היי ${listing.name}! ראיתי בלוח של הפלייגראונד שמחפשים ${ticketsText(listing.tickets)} לסילבסטר - יש לי כרטיס למכירה 🎟️`

  const contact = async () => {
    // Open the tab now, while the tap still counts as a user action; point it at WhatsApp once the phone arrives.
    const win = window.open('', '_blank')
    setBusy(true)
    setError(null)
    try {
      const phone = await fetchMarketContact(listing.id)
      if (!phone) throw new Error('המודעה הזו כבר לא פעילה')
      const url = whatsappUrl(phone, message)
      if (win) win.location.href = url
      else window.location.href = url
    } catch (err) {
      win?.close()
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-2xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-black leading-tight">
            {listing.name}{' '}
            <span className="font-extrabold text-brand-black/70">
              · {kind === 'sell' ? 'מוכר/ת' : 'מחפש/ת'} {ticketsText(listing.tickets)}
            </span>
          </p>
          <p className="mt-1 text-xs font-bold text-brand-black/55">{agoText(listing.created_at)}</p>
        </div>
        {kind === 'sell' && (
          <div className="shrink-0 text-left">
            <p className="text-xl font-black leading-none">{formatMoney(listing.price)}</p>
            <p className="text-xs font-bold text-brand-black/55">לכרטיס</p>
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {kind === 'sell' ? (
          <Badge tone="lime" className="px-2 py-0.5">
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
            כרטיס אמיתי, נבדק מול ההזמנה
          </Badge>
        ) : (
          <span />
        )}
        <Button variant="success" busy={busy} onClick={contact} className="bg-brand-whatsapp px-3 py-2">
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          דברו בוואטסאפ
        </Button>
      </div>
      {error && <p className="mt-2 text-sm font-extrabold text-brand-coral">{error.message}</p>}
    </li>
  )
}

function HowItWorks() {
  return (
    <Card className="space-y-3 bg-brand-yellow">
      <h3 className="text-lg font-black">איך זה עובד?</h3>
      <ol className="list-decimal space-y-1.5 pr-5 text-sm font-bold leading-relaxed">
        <li>מוצאים מודעה ומדברים בוואטסאפ. סוגרים מחיר וכמה כרטיסים.</li>
        <li>המוכר/ת מעביר/ה את הכרטיס על שם הקונה, מעמוד המודעה באתר.</li>
        <li>הקונה בודק/ת למטה שהכרטיס באמת עבר על שמו/ה.</li>
        <li>משלמים, ונפגשים על הרחבה <Emoji>🪩</Emoji></li>
      </ol>
      <ul className="space-y-1 border-t-2 border-brand-black/15 pt-3 text-xs font-bold leading-relaxed text-brand-black/75">
        <li>• אפשר למכור רק כרטיס שקיים באמת - האתר בודק את זה מול ההזמנה.</li>
        <li>• המחיר: עד מה ששולם על הכרטיס, לא יותר.</li>
        <li>• כל כרטיס יכול לעבור דרך הלוח פעם אחת בלבד.</li>
        <li>• מודעה מופיעה 48 שעות, ואפשר לחדש אותה.</li>
        <li>• התשלום הוא ישירות בין הקונה למוכר/ת. הצוות לא מתווך בכסף ולא אחראי עליו.</li>
      </ul>
    </Card>
  )
}

/* -------------------------------- forms ---------------------------------- */

function FormBox({ title, onClose, children }) {
  return (
    <div className="space-y-3 rounded-2xl border-[3px] border-brand-black bg-brand-cream p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-black">{title}</h3>
        <button type="button" onClick={onClose} className="text-sm font-extrabold underline underline-offset-2">
          סגירה
        </button>
      </div>
      {children}
    </div>
  )
}

function SellForm({ onClose }) {
  const navigate = useNavigate()
  const [idNumber, setIdNumber] = useState('')
  const [phone, setPhone] = useState('')
  const [tickets, setTickets] = useState(null)
  const [chosen, setChosen] = useState([])
  const [price, setPrice] = useState('')
  const [name, setName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const free = (tickets ?? []).filter((t) => !t.listed)
  const maxPrice = chosen.length
    ? Math.min(...tickets.filter((t) => chosen.includes(t.id)).map((t) => Number(t.paid)))
    : null

  const find = async (event) => {
    event.preventDefault()
    if (!isValidIsraeliId(idNumber)) return setError('נא למלא תעודת זהות תקינה')
    if (!isValidPhone(phone)) return setError('נא למלא מספר טלפון תקין')
    setBusy(true)
    setError(null)
    try {
      const list = await fetchSellerTickets(idNumber.trim(), phone.trim())
      setTickets(list)
      const first = list.filter((t) => !t.listed).slice(0, 1).map((t) => t.id)
      setChosen(first)
      const firstPaid = list.find((t) => t.id === first[0])?.paid
      setPrice(firstPaid != null ? String(Number(firstPaid)) : '')
      setContactPhone(phone.trim())
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const toggle = (id) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]
    setChosen(next)
    if (next.length) {
      const cap = Math.min(...tickets.filter((t) => next.includes(t.id)).map((t) => Number(t.paid)))
      if (!price || Number(price) > cap) setPrice(String(cap))
    }
  }

  const publish = async (event) => {
    event.preventDefault()
    if (!chosen.length) return setError('בחרו לפחות כרטיס אחד')
    const value = Number(price)
    if (price === '' || Number.isNaN(value) || value < 0 || value > maxPrice) {
      return setError(`המחיר יכול להיות עד ${formatMoney(maxPrice)} לכרטיס - מה ששולם עליו`)
    }
    if (name.trim().length < 2) return setError('נא למלא שם שיופיע בלוח')
    if (!isValidPhone(contactPhone)) return setError('נא למלא טלפון לוואטסאפ')
    setBusy(true)
    setError(null)
    try {
      const { token } = await createSellListing({
        idNumber: idNumber.trim(),
        phone: phone.trim(),
        ticketIds: chosen,
        price: value,
        name: name.trim(),
        contactPhone: contactPhone.trim(),
      })
      savePost(token, 'sell')
      navigate(`/market/${token}`)
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  if (!tickets) {
    return (
      <FormBox title="מכירת כרטיס" onClose={onClose}>
        <p className="text-sm font-bold leading-relaxed text-brand-black/70">
          קודם מוודאים שהכרטיס שלכם: הפרטים של מי שביצע את ההזמנה (כמו שהוזנו בקנייה). הם לא מופיעים בלוח.
        </p>
        <form onSubmit={find} className="space-y-3" noValidate>
          <Field label="תעודת זהות של המזמין/ה">
            <input
              className={inputClass}
              inputMode="numeric"
              autoComplete="off"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
            />
          </Field>
          <Field label="הטלפון שהוזן בהזמנה">
            <input
              className={inputClass}
              type="tel"
              dir="ltr"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} className="w-full py-3.5 text-base">
            מצאו את הכרטיסים שלי
          </Button>
        </form>
      </FormBox>
    )
  }

  return (
    <FormBox title="מכירת כרטיס" onClose={onClose}>
      <form onSubmit={publish} className="space-y-3" noValidate>
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-extrabold">אילו כרטיסים למכור?</legend>
          {tickets.map((t) => (
            <label
              key={t.id}
              className={`flex items-center justify-between gap-3 rounded-2xl border-2 border-brand-black bg-brand-white px-3 py-2.5 text-sm font-bold ${
                t.listed ? 'opacity-50' : ''
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-brand-coral"
                  disabled={t.listed}
                  checked={chosen.includes(t.id)}
                  onChange={() => toggle(t.id)}
                />
                {t.name}
              </span>
              <span className="text-xs text-brand-black/60">
                {t.listed ? 'כבר במודעה' : `שולם ${formatMoney(t.paid)}`}
              </span>
            </label>
          ))}
          {free.length === 0 && (
            <p className="text-sm font-bold text-brand-black/70">כל הכרטיסים שלכם כבר מפורסמים בלוח.</p>
          )}
        </fieldset>
        <Field
          label="מחיר לכרטיס (₪)"
          hint={maxPrice != null ? `עד ${formatMoney(maxPrice)} - מה ששולם על הכרטיס` : undefined}
        >
          <input
            className={inputClass}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <Field label="השם שיופיע בלוח" hint="בלוח מופיע רק השם הפרטי">
          <input className={inputClass} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="טלפון לוואטסאפ" hint="לא מוצג בלוח - נפתח רק למי שלוחץ על 'דברו בוואטסאפ'">
          <input
            className={inputClass}
            type="tel"
            dir="ltr"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
        </Field>
        <ErrorBanner error={error} />
        <Button type="submit" busy={busy} disabled={!free.length} className="w-full py-3.5 text-base">
          פרסום בלוח
        </Button>
        <p className="text-xs font-bold leading-relaxed text-brand-black/60">
          אחרי שסוגרים עם קונה, מעבירים את הכרטיס על שמו מעמוד המודעה. התשלום ישירות ביניכם - הצוות לא מתווך בכסף.
        </p>
      </form>
    </FormBox>
  )
}

function BuyForm({ onClose }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [tickets, setTickets] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const publish = async (event) => {
    event.preventDefault()
    if (name.trim().length < 2) return setError('נא למלא שם')
    if (!isValidPhone(phone)) return setError('נא למלא מספר טלפון תקין')
    setBusy(true)
    setError(null)
    try {
      const { token } = await createBuyListing({ name: name.trim(), phone: phone.trim(), tickets })
      savePost(token, 'buy')
      navigate(`/market/${token}`)
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <FormBox title="מחפשים כרטיס" onClose={onClose}>
      <form onSubmit={publish} className="space-y-3" noValidate>
        <Field label="שם" hint="בלוח מופיע רק השם הפרטי">
          <input className={inputClass} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="טלפון לוואטסאפ" hint="לא מוצג בלוח - נפתח רק למי שלוחץ על 'דברו בוואטסאפ'">
          <input
            className={inputClass}
            type="tel"
            dir="ltr"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-extrabold">כמה כרטיסים?</span>
          <div className="flex items-center gap-3">
            <Stepper label="כרטיס פחות" disabled={tickets <= 1} onClick={() => setTickets(tickets - 1)}>
              −
            </Stepper>
            <span className="min-w-12 text-center text-3xl font-black tabular-nums" aria-live="polite">
              {tickets}
            </span>
            <Stepper label="כרטיס נוסף" disabled={tickets >= 10} onClick={() => setTickets(tickets + 1)}>
              +
            </Stepper>
          </div>
        </div>
        <ErrorBanner error={error} />
        <Button type="submit" variant="success" busy={busy} className="w-full py-3.5 text-base">
          פרסום בלוח
        </Button>
      </form>
    </FormBox>
  )
}

function Stepper({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-12 w-12 place-items-center rounded-2xl border-[3px] border-brand-black bg-brand-yellow text-2xl font-black
        shadow-brutal-sm disabled:opacity-40"
    >
      <span aria-hidden="true">{children}</span>
    </button>
  )
}

function CheckForm() {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const check = async (event) => {
    event.preventDefault()
    if (name.trim().length < 2 || !isValidPhone(phone)) return setError('נא למלא שם מלא וטלפון')
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await checkTicket(name.trim(), phone.trim()))
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={check} className="space-y-3" noValidate>
      <p className="text-sm font-bold text-brand-black/70">השם המלא והטלפון, כמו שהמוכר/ת רשם/ה בהעברה.</p>
      <Field label="שם מלא">
        <input className={inputClass} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="טלפון">
        <input
          className={inputClass}
          type="tel"
          dir="ltr"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <ErrorBanner error={error} />
      <Button type="submit" variant="warning" busy={busy} className="w-full">
        בדיקה
      </Button>
      {result && (
        <p
          role="status"
          className={`rounded-2xl border-2 border-brand-black p-3 text-center text-base font-black ${
            result.tickets > 0 ? 'bg-brand-lime' : 'bg-brand-white'
          }`}
        >
          {result.tickets > 0
            ? `יש ${ticketsText(result.tickets)} על השם הזה ✓ נתראה במסיבה!`
            : 'לא מצאנו כרטיס על השם והטלפון האלה. כדאי לבדוק עם המוכר/ת שההעברה נעשתה ושהפרטים נכונים.'}
        </p>
      )}
    </form>
  )
}

/* ------------------------- /market/:token - manage ------------------------ */

export default function MarketManageView() {
  const { token } = useParams()
  const [listing, setListing] = useState(undefined)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    fetchListing(token)
      .then((data) => {
        setListing(data)
        if (data) savePost(token, data.kind)
      })
      .catch((err) => {
        setError(err)
        setListing(null)
      })
  }, [token])

  const act = async (action) => {
    setBusy(action)
    setError(null)
    try {
      setListing(await updateListing(token, action))
      if (action === 'remove') forgetPost(token)
      setConfirmRemove(false)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore
    }
  }

  if (listing === undefined) return <FullPageSpinner />

  return (
    <Sky>
      <main className="mx-auto max-w-lg space-y-5 p-4 pb-16 sm:p-6">
        <div className="pt-2">
          <EventHeader compact />
        </div>
        <Link to="/" className="inline-block text-sm font-extrabold text-brand-cream underline underline-offset-2">
          → ללוח הכרטיסים
        </Link>

        {!listing ? (
          <Card className="text-center">
            <CalendarClock className="mx-auto h-8 w-8" aria-hidden="true" />
            <h1 className="mt-2 text-xl font-black">המודעה לא נמצאה</h1>
            <p className="mt-2 text-sm font-bold text-brand-black/70">כדאי לבדוק שהקישור הועתק במלואו.</p>
            <ErrorBanner error={error} />
          </Card>
        ) : (
          <>
            <Card className="space-y-4">
              <div>
                <p className="text-sm font-extrabold text-brand-black/60">המודעה שלך</p>
                <h1 className="text-2xl font-black leading-tight">
                  {listing.kind === 'sell'
                    ? `${ticketsText(listing.tickets)} למכירה · ${formatMoney(listing.price)} לכרטיס`
                    : `מחפשים ${ticketsText(listing.tickets)}`}
                </h1>
              </div>

              <ListingStatus listing={listing} />

              {listing.status === 'active' && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="warning" busy={busy === 'renew'} onClick={() => act('renew')} className="flex-1">
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    חידוש ל-48 שעות
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmRemove(true)} className="flex-1">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    הסרת המודעה
                  </Button>
                </div>
              )}

              <div className="rounded-2xl border-2 border-dashed border-brand-black p-3 text-sm font-bold">
                <p>שמרו את הקישור לעמוד הזה - דרכו מנהלים את המודעה{listing.kind === 'sell' && ' ומעבירים כרטיסים'}.</p>
                <Button variant="ghost" onClick={copy} className="mt-2 px-3 py-2">
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  {copied ? 'הועתק ✓' : 'העתקת הקישור'}
                </Button>
              </div>
              <ErrorBanner error={error} />
            </Card>

            {listing.kind === 'sell' && listing.status === 'active' && listing.on_offer.length > 0 && (
              <Card className="space-y-3">
                <h2 className="text-xl font-black">סגרתם עם קונה? העבירו את הכרטיס</h2>
                <p className="text-sm font-bold leading-relaxed text-brand-black/70">
                  הכרטיס יעבור על שם הקונה ויופיע כך ברשימת הכניסה. העברה היא סופית, וכל כרטיס עובר דרך הלוח פעם אחת בלבד.
                </p>
                <ul className="space-y-3">
                  {listing.on_offer.map((ticket) => (
                    <TransferRow key={ticket.id} token={token} ticket={ticket} onDone={setListing} />
                  ))}
                </ul>
              </Card>
            )}

            {listing.transferred?.length > 0 && (
              <Card className="space-y-2">
                <h2 className="text-lg font-black">כרטיסים שהועברו</h2>
                <ul className="space-y-1.5 text-sm font-bold">
                  {listing.transferred.map((t, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {t.from} ← {t.to}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}

        <LegalLinks />
      </main>

      <ConfirmDialog
        open={confirmRemove}
        title="להסיר את המודעה?"
        confirmLabel="הסרה"
        busy={busy === 'remove'}
        onConfirm={() => act('remove')}
        onCancel={() => setConfirmRemove(false)}
      >
        המודעה תרד מהלוח. הכרטיסים נשארים שלכם, ואפשר לפרסם אותם שוב.
      </ConfirmDialog>
    </Sky>
  )
}

function ListingStatus({ listing }) {
  if (listing.status === 'done') {
    return (
      <Badge tone="lime">
        {listing.kind === 'sell' ? 'כל הכרטיסים הועברו 🎉' : 'מצאתם את כל הכרטיסים 🎉'}
      </Badge>
    )
  }
  if (listing.status === 'removed') return <Badge tone="white">המודעה הוסרה</Badge>
  if (listing.expired) {
    return (
      <Badge tone="coral">
        <CalendarClock className="h-4 w-4" aria-hidden="true" />
        עברו 48 שעות - המודעה לא מופיעה בלוח. אפשר לחדש
      </Badge>
    )
  }
  return (
    <Badge tone="lime">
      <Users className="h-4 w-4" aria-hidden="true" />
      מופיעה בלוח עוד {timeLeftText(listing.expires_at)}
    </Badge>
  )
}

function TransferRow({ token, ticket, onDone }) {
  const [open, setOpen] = useState(false)
  const [toName, setToName] = useState('')
  const [toPhone, setToPhone] = useState('')
  const [idNumber, setIdNumber] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const review = (event) => {
    event.preventDefault()
    if (toName.trim().split(/\s+/).length < 2) return setError('נא למלא את השם המלא של מי שקונה (שם ושם משפחה)')
    if (!isValidPhone(toPhone)) return setError('נא למלא את הטלפון של מי שקונה')
    if (!isValidIsraeliId(idNumber)) return setError('נא למלא את תעודת הזהות של המזמין/ה')
    setError(null)
    setConfirming(true)
  }

  const transfer = async () => {
    setBusy(true)
    setError(null)
    try {
      const listing = await transferTicket(token, {
        idNumber: idNumber.trim(),
        ticketId: ticket.id,
        toName: toName.trim(),
        toPhone: toPhone.trim(),
      })
      setConfirming(false)
      setDone({ name: toName.trim(), phone: toPhone.trim(), listing })
    } catch (err) {
      setConfirming(false)
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    const message = `היי! העברתי לך את הכרטיס לסילבסטר של הפלייגראונד 🎉 הוא רשום עכשיו על השם ${done.name}. אפשר לבדוק כאן: ${checkUrl()}`
    return (
      <li className="space-y-2 rounded-2xl border-2 border-brand-black bg-brand-lime p-3 text-sm font-bold">
        <p className="text-base font-black">הכרטיס עבר ל{done.name} ✓</p>
        <a
          href={whatsappUrl(done.phone, message)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-xl border-2 border-brand-black bg-brand-whatsapp px-3 py-2 font-extrabold shadow-brutal-xs"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          לעדכן את הקונה בוואטסאפ
        </a>
        <button type="button" onClick={() => onDone(done.listing)} className="block text-xs underline underline-offset-2">
          סיום
        </button>
      </li>
    )
  }

  return (
    <li className="rounded-2xl border-2 border-brand-black bg-brand-cream p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-black">הכרטיס של {ticket.name}</span>
        {!open && (
          <Button variant="primary" onClick={() => setOpen(true)} className="px-3 py-2">
            העברה לקונה
          </Button>
        )}
      </div>
      {open && (
        <form onSubmit={review} className="mt-3 space-y-3" noValidate>
          <Field label="השם המלא של מי שקונה">
            <input className={inputClass} value={toName} onChange={(e) => setToName(e.target.value)} />
          </Field>
          <Field label="הטלפון של מי שקונה">
            <input className={inputClass} type="tel" dir="ltr" value={toPhone} onChange={(e) => setToPhone(e.target.value)} />
          </Field>
          <Field label="תעודת הזהות שלך (של מי שהזמין)" hint="לאישור שזה באמת את/ה">
            <input
              className={inputClass}
              inputMode="numeric"
              autoComplete="off"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
            />
          </Field>
          <ErrorBanner error={error} />
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              המשך
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              ביטול
            </Button>
          </div>
        </form>
      )}
      <ConfirmDialog
        open={confirming}
        title="להעביר את הכרטיס?"
        confirmLabel="כן, להעביר"
        busy={busy}
        onConfirm={transfer}
        onCancel={() => setConfirming(false)}
      >
        הכרטיס של {ticket.name} יעבור ל<strong>{toName.trim()}</strong> (<span dir="ltr">{toPhone.trim()}</span>). ההעברה
        סופית: אי אפשר לבטל אותה, והכרטיס לא יוכל לעבור שוב.
      </ConfirmDialog>
    </li>
  )
}
