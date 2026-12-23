import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Link2,
  MessageCircle,
  PhoneCall,
  Ticket,
  Undo2,
  X,
  XCircle,
} from 'lucide-react'
import { EVENT } from '../lib/event'
import { offerWaitlist, sellFromWaitlist, setWaitlistStatus } from '../lib/api'
import {
  formatDateTime,
  formatMoney,
  formatTime,
  timeLeftText,
  isValidEmail,
  isValidIsraeliId,
  whatsappUrl,
} from '../lib/format'

/** Still in line: not sold yet and not removed. */
export const isLiveEntry = (entry) => entry.status === 'waiting' || entry.status === 'contacted'

const STATUS = {
  waiting: { label: 'ממתין', className: 'bg-brand-yellow' },
  contacted: { label: 'נוצר קשר', className: 'bg-brand-sky text-brand-white' },
  sold: { label: 'נמכר', className: 'bg-brand-lime' },
  removed: { label: 'הוסר', className: 'bg-brand-black/10 text-brand-black/60' },
}

const ticketsText = (count) => (count === 1 ? 'כרטיס אחד' : `${count} כרטיסים`)

/** How long a new offer link works, in hours. */
const OFFER_HOURS = [1, 2, 3, 6, 12, 24]
const DEFAULT_OFFER_HOURS = 3

export const offerUrl = (token) => `${window.location.origin}/offer/${token}`

/** 'open' | 'expired' | null (no link) - for a live entry. */
const offerState = (entry, now) => {
  if (!entry.offer_token || entry.status !== 'contacted') return null
  return new Date(entry.offer_expires_at).getTime() > now ? 'open' : 'expired'
}

/** "עד 14:30" today, else with the date. */
const untilText = (iso) =>
  new Date(iso).toDateString() === new Date().toDateString() ? formatTime(iso) : formatDateTime(iso)

/** The message the WhatsApp button types in: their personal link, how long it works, the prices. */
const offerMessage = (entry, now) => {
  const { small, group, groupFrom } = EVENT.waitlistPrices
  return [
    `היי ${entry.name.split(' ')[0]}! כאן צוות הפלייגראונד 🎡`,
    `יש חדשות טובות: התפנו כרטיסים למסיבת הסילבסטר 🎉 ביקשת ברשימת ההמתנה ${ticketsText(entry.tickets)} - ובלינק אפשר לבחור כמה שרוצים.`,
    '',
    `זה הלינק האישי שלך להזמנה. הוא פעיל עוד ${timeLeftText(entry.offer_expires_at, now)} (עד ${untilText(entry.offer_expires_at)}):`,
    offerUrl(entry.offer_token),
    '',
    `המחיר: ${small} ₪ לכרטיס, ומ-${groupFrom} כרטיסים ומעלה ${group} ₪ לכרטיס.`,
    'בלינק רושמים את השם של כל מי שמגיע (וטלפון אם רוצים), ומשלמים בפייבוקס - בדיוק את הסכום שמופיע שם 💛',
    '',
    `⏳ חשוב לדעת: ב-${untilText(entry.offer_expires_at)} הלינק נסגר, ואחרי זה כבר לא יהיה אפשר לקנות כרטיסים למסיבה - הם עוברים לבאים בתור ברשימה. אז אם בא לך להגיע - עדיף לא לחכות לרגע האחרון 😉`,
    '',
    'מחכים לראות אותך על הרחבה! 🪩',
  ].join('\n')
}

/**
 * "רשימת המתנה" on /admin: everyone who signed up while sales were paused, in
 * the order they joined, to sell to them in turn. `entries` comes with the
 * page's own data, so it updates live like the orders do.
 */
export default function WaitlistPanel({
  entries,
  orders = [],
  totalCap = null,
  soldCount = 0,
  pin,
  onChanged,
  onReceipt,
  onPinError,
  onClose,
}) {
  const [showAll, setShowAll] = useState(false)
  const [selling, setSelling] = useState(null)
  const [sold, setSold] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [hours, setHours] = useState(DEFAULT_OFFER_HOURS)
  const [copiedId, setCopiedId] = useState(null)
  // Re-render every half minute so links show as expired when they do.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  // The page re-renders on every change; keep the effect from restarting.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const sellingRef = useRef(null)
  sellingRef.current = selling
  useEffect(() => {
    // Escape closes the sale form first, then the list.
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      if (sellingRef.current) setSelling(null)
      else closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const live = entries.filter(isLiveEntry)
  const liveTickets = live.reduce((sum, entry) => sum + entry.tickets, 0)
  const shown = showAll ? entries : live
  // Place in line counts live entries only, so it matches what the person was told.
  const placeOf = new Map(live.map((entry, index) => [entry.id, index + 1]))

  const orderById = new Map(orders.map((order) => [order.id, order]))
  const openOffers = live.filter((entry) => offerState(entry, now) === 'open')
  const viaLinkTickets = entries.reduce((sum, entry) => {
    const order = entry.order_id && orderById.get(entry.order_id)
    return order && order.payment_status !== 'cancelled' ? sum + order.tickets_count : sum
  }, 0)

  const makeOffer = async (entry) => {
    setBusyId(entry.id)
    setError(null)
    try {
      await offerWaitlist(pin, entry.id, hours)
      await onChanged()
    } catch (err) {
      if (!onPinError(err)) setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  const copyLink = async (entry) => {
    try {
      await navigator.clipboard.writeText(offerUrl(entry.offer_token))
      setCopiedId(entry.id)
      setTimeout(() => setCopiedId((id) => (id === entry.id ? null : id)), 2000)
    } catch {
      setError('לא הצלחתי להעתיק - אפשר לשלוח בוואטסאפ במקום')
    }
  }

  const setStatus = async (entry, status) => {
    setBusyId(entry.id)
    setError(null)
    try {
      await setWaitlistStatus(pin, entry.id, status)
      await onChanged()
    } catch (err) {
      if (!onPinError(err)) setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-brand-black/60 p-3 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="waitlist-panel-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full min-w-0 max-w-3xl space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="waitlist-panel-title" className="flex items-center gap-2 text-2xl font-black">
              <ClipboardList className="h-6 w-6" aria-hidden="true" />
              רשימת המתנה
            </h2>
            <p className="text-sm font-bold text-brand-black/70">
              {live.length === 0
                ? 'אין כרגע אף אחד ברשימה'
                : `${live.length} ${live.length === 1 ? 'איש' : 'אנשים'} בתור · ${ticketsText(liveTickets)} בסך הכול`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירה"
            className="rounded-xl border-2 border-brand-black p-1.5 shadow-brutal-xs"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 rounded-2xl border-2 border-brand-black bg-brand-yellow p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span id="offer-hours-label" className="flex items-center gap-1.5 text-sm font-black">
              <Clock className="h-4 w-4" aria-hidden="true" />
              לינק חדש בתוקף ל:
            </span>
            <div role="group" aria-labelledby="offer-hours-label" className="flex flex-wrap gap-1.5">
              {OFFER_HOURS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={hours === option}
                  onClick={() => setHours(option)}
                  className={`rounded-lg border-2 border-brand-black px-2 py-0.5 text-xs font-extrabold ${hours === option ? 'bg-brand-black text-brand-white' : 'bg-brand-white'}`}
                >
                  {option === 1 ? 'שעה' : option === 2 ? 'שעתיים' : `${option} שעות`}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs font-bold text-brand-black/70">
            {openOffers.length} {openOffers.length === 1 ? 'לינק פתוח' : 'לינקים פתוחים'} (עד{' '}
            {ticketsText(openOffers.reduce((sum, entry) => sum + entry.tickets, 0))}) · הוזמנו בלינקים:{' '}
            {ticketsText(viaLinkTickets)}
            {viaLinkTickets > 0 && ' - כל הזמנה מחכה ל"אשר תשלום" ברשימת ההזמנות'}
          </p>
          {totalCap != null && (
            <p className="text-sm font-black">
              {soldCount >= totalCap
                ? `הגענו ל-${totalCap} כרטיסים - הלינקים כבר לא מקבלים הזמנות`
                : `נשארו ${ticketsText(totalCap - soldCount)} עד ${totalCap} (${soldCount} נמכרו)`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-brand-black/60">
            לפי סדר ההרשמה. מי שנרשם שוב עם אותו טלפון נשאר במקומו.
          </p>
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setShowAll((all) => !all)}
            className="rounded-xl border-2 border-brand-black px-2.5 py-1 text-xs font-extrabold shadow-brutal-xs"
          >
            {showAll ? 'רק מי שבתור' : `הצג הכול (${entries.length})`}
          </button>
        </div>

        {sold && (
          <p
            role="status"
            className="rounded-2xl border-2 border-brand-black bg-brand-lime px-3 py-2 text-sm font-extrabold"
          >
            {sold}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-2xl border-2 border-brand-black bg-brand-coral px-3 py-2 text-sm font-extrabold text-brand-white"
          >
            {error}
          </p>
        )}

        {shown.length > 0 ? (
          <ol className="max-h-[60vh] space-y-2 overflow-y-auto pe-1">
            {shown.map((entry) => {
              const place = placeOf.get(entry.id)
              const offer = isLiveEntry(entry) ? offerState(entry, now) : null
              const wa = offer === 'open' ? whatsappUrl(entry.phone, offerMessage(entry, now)) : null
              const linkOrder = entry.order_id ? orderById.get(entry.order_id) : null
              const busy = busyId === entry.id
              return (
                <li
                  key={entry.id}
                  className={`rounded-2xl border-2 border-brand-black p-3 ${isLiveEntry(entry) ? 'bg-brand-cream' : 'bg-brand-white opacity-70'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border-2 border-brand-black bg-brand-white text-sm font-black"
                        aria-label={place ? `מקום ${place}` : 'לא בתור'}
                      >
                        {place ?? '—'}
                      </span>
                      <div className="min-w-0">
                        <div className="font-black">{entry.name}</div>
                        <div className="text-sm font-bold text-brand-black/60">
                          <span dir="ltr">{entry.phone}</span>
                          {entry.email && (
                            <>
                              {' · '}
                              <span dir="ltr">{entry.email}</span>
                            </>
                          )}{' '}
                          · {formatDateTime(entry.created_at)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-xl border-2 border-brand-black bg-brand-white px-2.5 py-0.5 text-sm font-black">
                        {ticketsText(entry.tickets)}
                      </span>
                      <span
                        className={`rounded-xl border-2 border-brand-black px-2.5 py-0.5 text-xs font-extrabold ${STATUS[entry.status].className}`}
                      >
                        {STATUS[entry.status].label}
                      </span>
                    </div>
                  </div>

                  {(offer || linkOrder) && (
                    <p
                      className={`mt-2 inline-flex items-center gap-1.5 rounded-lg border-2 border-brand-black px-2 py-0.5 text-xs font-extrabold ${
                        linkOrder
                          ? 'bg-brand-lime'
                          : offer === 'open'
                            ? 'bg-brand-white'
                            : 'bg-brand-coral text-brand-white'
                      }`}
                    >
                      <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {linkOrder
                        ? `הזמינו בלינק ${ticketsText(linkOrder.tickets_count)} · ${
                            linkOrder.payment_status === 'paid'
                              ? 'שולם'
                              : linkOrder.payment_status === 'cancelled'
                                ? 'ההזמנה בוטלה'
                                : 'ממתין לתשלום'
                          }`
                        : offer === 'open'
                          ? `לינק בתוקף עד ${formatDateTime(entry.offer_expires_at)}`
                          : `הלינק פג ב-${formatDateTime(entry.offer_expires_at)}`}
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap gap-2">
                    {isLiveEntry(entry) && offer !== 'open' && (
                      <ActionButton busy={busy} icon={Link2} onClick={() => makeOffer(entry)}>
                        {offer === 'expired' ? 'לינק חדש' : 'צור לינק'}
                      </ActionButton>
                    )}
                    {wa && (
                      <a
                        href={wa}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black bg-brand-whatsapp px-2.5 py-1
                          text-xs font-extrabold shadow-brutal-xs"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        שלח בוואטסאפ
                      </a>
                    )}
                    {offer === 'open' && (
                      <ActionButton busy={busy} icon={Copy} onClick={() => copyLink(entry)}>
                        {copiedId === entry.id ? 'הועתק!' : 'העתק לינק'}
                      </ActionButton>
                    )}
                    {entry.status === 'waiting' && (
                      <ActionButton busy={busy} icon={PhoneCall} onClick={() => setStatus(entry, 'contacted')}>
                        נוצר קשר
                      </ActionButton>
                    )}
                    {isLiveEntry(entry) && (
                      <>
                        <ActionButton
                          busy={busy}
                          icon={CheckCircle2}
                          onClick={() => {
                            setSold(null)
                            setSelling(entry)
                          }}
                        >
                          נמכר
                        </ActionButton>
                        <ActionButton busy={busy} icon={XCircle} onClick={() => setStatus(entry, 'removed')}>
                          הסר
                        </ActionButton>
                      </>
                    )}
                    {entry.status === 'removed' && (
                      <ActionButton busy={busy} icon={Undo2} onClick={() => setStatus(entry, 'waiting')}>
                        החזר לרשימה
                      </ActionButton>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="rounded-2xl border-2 border-dashed border-brand-black/40 p-6 text-center font-bold text-brand-black/60">
            {showAll ? 'עוד אף אחד לא נרשם' : 'אין כרגע אף אחד בתור'}
          </p>
        )}
      </div>
      {selling && (
        <SellDialog
          entry={selling}
          pin={pin}
          onPinError={onPinError}
          onCancel={() => setSelling(null)}
          onSold={async (order, summary) => {
            setSelling(null)
            setSold(summary)
            await onChanged()
            // Never throws; a failure shows on the order with its retry button.
            await onReceipt(order.id)
          }}
        />
      )}
    </div>
  )
}

const PAYMENT_METHODS = { paybox: 'PayBox', bit: 'ביט', cash: 'מזומן', transfer: 'העברה בנקאית' }

/**
 * "נמכר": the sale's details, then a second screen that spells out what is
 * about to happen. Nothing is created until "כן, לאשר את המכירה".
 */
function SellDialog({ entry, pin, onPinError, onCancel, onSold }) {
  const [step, setStep] = useState('form')
  const [tickets, setTickets] = useState(entry.tickets)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('')
  const [email, setEmail] = useState(entry.email ?? '')
  const [idNumber, setIdNumber] = useState('')
  const [guests, setGuests] = useState(() => Array(9).fill(''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const sum = Number(amount)

  const review = (event) => {
    event.preventDefault()
    setError(null)
    if (!(sum > 0)) return setError('נא למלא את הסכום ששולם')
    if (!method) return setError('נא לבחור איך שולם')
    if (email.trim() && !isValidEmail(email)) return setError('כתובת האימייל אינה תקינה')
    if (idNumber.trim() && !isValidIsraeliId(idNumber)) return setError('מספר תעודת הזהות אינו תקין - בדקו את הספרות')
    setStep('confirm')
  }

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      const order = await sellFromWaitlist(pin, entry.id, {
        tickets,
        amount: sum,
        paymentMethod: method,
        email: email.trim(),
        idNumber: idNumber.trim(),
        guestNames: guests.slice(0, tickets - 1).map((name) => name.trim()),
      })
      await onSold(
        order,
        `${entry.name}: ${ticketsText(tickets)} נוספו לרשימת המוזמנים. ${
          email.trim()
            ? 'הקבלה מופקת ונשלחת למייל.'
            : 'הקבלה מופקת (אין מייל - אפשר לשלוח אותה בוואטסאפ מרשימת ההזמנות).'
        }`,
      )
    } catch (err) {
      if (!onPinError(err)) setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-brand-black/60 p-3 sm:items-center"
      role="presentation"
      onClick={busy ? undefined : onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sell-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-5 shadow-brutal"
      >
        <h3 id="sell-title" className="flex items-center gap-2 text-xl font-black">
          <Ticket className="h-5 w-5" aria-hidden="true" />
          {step === 'form' ? `מכירה ל${entry.name}` : 'לאשר את המכירה?'}
        </h3>

        {step === 'form' ? (
          <form onSubmit={review} className="space-y-3" noValidate>
            <SellField label="כמה כרטיסים" group>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: 10 }, (_, i) => i + 1).map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={tickets === count}
                    onClick={() => setTickets(count)}
                    className={`h-9 w-9 rounded-xl border-2 border-brand-black text-sm font-black ${
                      tickets === count ? 'bg-brand-yellow' : 'bg-brand-white'
                    }`}
                  >
                    {count}
                  </button>
                ))}
              </div>
              {tickets !== entry.tickets && (
                <p className="mt-1 text-xs font-bold text-brand-black/60">ברשימה ביקשו {ticketsText(entry.tickets)}</p>
              )}
            </SellField>
            <SellField label="כמה שולם (₪, סך הכול)">
              <input
                className={sellInput}
                type="number"
                inputMode="decimal"
                min="1"
                step="any"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  setError(null)
                }}
                placeholder={String(tickets * 100)}
              />
            </SellField>
            <SellField label="איך שולם" group>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(PAYMENT_METHODS).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={method === key}
                    onClick={() => {
                      setMethod(key)
                      setError(null)
                    }}
                    className={`rounded-xl border-2 border-brand-black px-3 py-1.5 text-sm font-extrabold ${
                      method === key ? 'bg-brand-yellow' : 'bg-brand-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </SellField>
            <SellField label="אימייל לקבלה">
              <input
                className={sellInput}
                type="email"
                dir="ltr"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </SellField>
            <SellField label="ת״ז לקבלה (לא חובה)">
              <input
                className={sellInput}
                inputMode="numeric"
                dir="ltr"
                value={idNumber}
                onChange={(event) => setIdNumber(event.target.value)}
              />
            </SellField>
            {tickets > 1 && (
              <SellField label="שמות שאר המשתתפים (לא חובה)" group>
                <div className="space-y-1.5">
                  {Array.from({ length: tickets - 1 }, (_, i) => (
                    <input
                      key={i}
                      className={sellInput}
                      aria-label={`משתתף ${i + 2}`}
                      placeholder={`משתתף ${i + 2}`}
                      value={guests[i]}
                      onChange={(event) =>
                        setGuests((list) => list.map((name, j) => (j === i ? event.target.value : name)))
                      }
                    />
                  ))}
                </div>
              </SellField>
            )}

            {error && (
              <p role="alert" className="text-sm font-extrabold text-brand-coral">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 rounded-2xl border-2 border-brand-black bg-brand-yellow px-4 py-2.5 font-black shadow-brutal-xs"
              >
                המשך לאישור
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="rounded-2xl border-2 border-brand-black bg-brand-white px-4 py-2.5 font-extrabold"
              >
                ביטול
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-1.5 rounded-2xl border-2 border-brand-black bg-brand-cream p-3 text-sm font-bold">
              <li>
                <strong className="font-black">{entry.name}</strong> · <span dir="ltr">{entry.phone}</span>
              </li>
              <li>
                {ticketsText(tickets)} · {formatMoney(sum)} ב{PAYMENT_METHODS[method]}
              </li>
              <li>
                {email.trim() ? (
                  <>
                    קבלה תישלח ל-<span dir="ltr">{email.trim()}</span>
                  </>
                ) : (
                  'קבלה תופק בלי מייל'
                )}
              </li>
            </ul>
            <p className="text-sm font-bold leading-relaxed">
              באישור: {ticketsText(tickets)} נוספים לרשימת המוזמנים ונספרים בכרטיסים שנמכרו, {formatMoney(sum)} נכנסים
              להכנסות, מופקת קבלה ב-SUMIT, והרישום מסומן "נמכר" ברשימת ההמתנה.
            </p>

            {error && (
              <p role="alert" className="text-sm font-extrabold text-brand-coral">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={confirm}
                className="flex-1 rounded-2xl border-2 border-brand-black bg-brand-lime px-4 py-2.5 font-black shadow-brutal-xs disabled:opacity-60"
              >
                {busy ? 'רגע...' : 'כן, לאשר את המכירה'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep('form')}
                className="inline-flex items-center gap-1 rounded-2xl border-2 border-brand-black bg-brand-white px-4 py-2.5 font-extrabold"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                חזרה
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const sellInput =
  'w-full rounded-xl border-2 border-brand-black bg-brand-white px-3 py-2 text-base font-bold outline-none focus:ring-4 focus:ring-brand-yellow'

function SellField({ label, group = false, children }) {
  // A button group must not sit in a <label>: clicking the text would press its first button.
  if (group) {
    return (
      <div role="group" aria-label={label}>
        <span className="mb-1 block text-sm font-extrabold">{label}</span>
        {children}
      </div>
    )
  }
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-extrabold">{label}</span>
      {children}
    </label>
  )
}

function ActionButton({ busy, icon: Icon, onClick, children }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black bg-brand-white px-2.5 py-1 text-xs font-extrabold
        shadow-brutal-xs disabled:opacity-50"
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </button>
  )
}
