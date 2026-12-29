import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Hourglass, MessageCircle, Search, Undo2 } from 'lucide-react'
import { fetchNotifySent, fetchOrdersWithTickets, markNotified } from '../lib/api'
import { digitsOnly, localPhone, whatsappUrl } from '../lib/format'
import { EVENT } from '../lib/event'
import { usePinGate } from '../hooks/usePinGate'
import PinGate from '../components/PinGate'
import { BackButton, Badge, Button, Card, ErrorBanner, FullPageSpinner, Sky, inputClass } from '../components/ui'

/*
 * /admin/notify - the venue-change message, one person at a time. Every phone
 * on a ticket of an order that is not cancelled, once. "שליחה בוואטסאפ"
 * opens the chat with the message typed in (four wordings in turn, with the
 * first name); a person taps send in WhatsApp. After each one the buttons
 * wait a random 15-30 seconds, and after every 10 a 5-8 minute break, so
 * the number is not flagged for spam. Who
 * was sent to is kept in the database (notify_sent), shared between admins.
 */

// A short random wait between messages, and a longer break after every BATCH.
const WAIT_MIN = 15
const WAIT_MAX = 30
const BATCH = 10
const BREAK_MIN = 5 * 60
const BREAK_MAX = 8 * 60
const WAIT_KEY = 'playground-notify-wait'
const COUNT_KEY = 'playground-notify-count'
const between = (min, max) => (min + Math.random() * (max - min)) * 1000
const clock = (seconds) => (seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} דק׳` : `${seconds} שנ׳`)

// Same content in each: the new venue (not מוסללה), hours and tickets unchanged,
// a refund if they want one until Wednesday evening, and how to find it in Waze.
const messages = (first) => [
  `היי ${first}! שינוי קטן ושמח 🎉 הסילבסטר של הפלייגראונד יתקיים ב${EVENT.venueFull} (ולא במוסללה). השעות והכרטיסים נשארים אותו דבר. אם בא לך לבטל ולקבל החזר אנחנו נבין, רק עד רביעי בערב 🙏🫶\nבוויז מחפשים "${EVENT.venue}" 💃`,
  `היי ${first}! 🎡 עדכון חשוב לסילבסטר של הפלייגראונד: עברנו מקום! המסיבה תהיה ב${EVENT.venueFull} ולא במוסללה 🎭 אותן שעות, והכרטיס שלך תקף כרגיל ✨ ואם מעדיפים לבטל ולקבל החזר - אפשר עד רביעי בערב, ונבין לגמרי 🫶\nבוויז: "${EVENT.venue}" 📍`,
  `${first}, מה קורה? 😊 רק מעדכנים שהסילבסטר עובר מהמוסללה ל${EVENT.venue} בירושלים 🎭 חמישי 31.12, אותן שעות ואותם כרטיסים. אם זה לא מסתדר ובא לך החזר - פשוט כתבו לנו עד רביעי בערב 🙏\nבוויז מחפשים "${EVENT.venue}". נתראה על הרחבה 🪩`,
  `${first} היי! 🎉 שינוי מיקום לסילבסטר של הפלייגראונד: במקום המוסללה, נחגוג ב${EVENT.venueFull} 🎭 השעות לא משתנות והכרטיס בתוקף. רוצה לבטל ולקבל החזר? אין בעיה, עד רביעי בערב 🫶\nבוויז: "${EVENT.venue}" 💃`,
]

// The venue change went live then (commit 7630ad9 at 18:33 plus a few minutes
// for the deploy). Whoever ordered only after it saw the new venue on the
// site, so they get no message; a phone with an earlier order still does.
const VENUE_LIVE_AT = new Date('2026-12-29T18:38:51+02:00').getTime()

/** Local digits (0521234567), so +972 / 972 / 0 forms of one number are one person. */
const phoneKey = (phone) => digitsOnly(localPhone(phone))

export default function NotifyView() {
  const gate = usePinGate('admin')
  if (!gate.unlocked) {
    return (
      <PinGate
        title="הודעת שינוי מקום"
        subtitle="הזינו את קוד המנהל"
        checking={gate.checking}
        error={gate.error}
        onSubmit={gate.submit}
      />
    )
  }
  return <Notify pin={gate.pin} onPinError={gate.handleError} />
}

function Notify({ pin, onPinError }) {
  const [orders, setOrders] = useState(null)
  const [sent, setSent] = useState({})
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [showSent, setShowSent] = useState(false)
  const [waitUntil, setWaitUntil] = useState(() => Number(localStorage.getItem(WAIT_KEY)) || 0)
  const [onBreak, setOnBreak] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const fail = useCallback((err) => {
    if (!onPinError(err)) setError(err)
  }, [onPinError])

  const load = useCallback(async () => {
    try {
      const [list, done] = await Promise.all([fetchOrdersWithTickets(pin), fetchNotifySent(pin)])
      setOrders(list)
      setSent(done ?? {})
    } catch (err) {
      fail(err)
    }
  }, [pin, fail])

  useEffect(() => {
    load()
    // Other admins' sends show up without a reload.
    const refresh = setInterval(load, 30_000)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(refresh)
      clearInterval(tick)
    }
  }, [load])

  // One row per phone, named after the first ticket that carries it (the buyer comes first).
  const people = useMemo(() => {
    if (!orders) return []
    const byPhone = new Map()
    // Earliest live order per phone: only phones first seen before the change get the message.
    const firstOrder = new Map()
    for (const order of orders) {
      if (order.payment_status === 'cancelled') continue
      const at = new Date(order.created_at).getTime()
      for (const ticket of order.tickets?.length ? order.tickets : [{ phone: order.buyer_phone }]) {
        const key = phoneKey(ticket.phone || order.buyer_phone)
        firstOrder.set(key, Math.min(firstOrder.get(key) ?? Infinity, at))
      }
    }
    // Oldest order first, so each phone is named and badged after its first order.
    const byAge = [...orders].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    for (const order of byAge) {
      if (order.payment_status === 'cancelled') continue
      const tickets = order.tickets?.length ? order.tickets : [{ attendee_name: order.buyer_name, phone: order.buyer_phone }]
      for (const ticket of tickets) {
        const key = phoneKey(ticket.phone || order.buyer_phone)
        if (key.length < 9 || byPhone.has(key) || firstOrder.get(key) > VENUE_LIVE_AT) continue
        byPhone.set(key, {
          key,
          name: ticket.attendee_name || order.buyer_name,
          phone: ticket.phone || order.buyer_phone,
          helper: order.is_manual,
          pending: order.payment_status === 'pending',
        })
      }
    }
    return [...byPhone.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [orders])

  if (!orders) {
    return error ? (
      <Sky>
        <div className="p-6">
          <ErrorBanner error={error} />
        </div>
      </Sky>
    ) : (
      <FullPageSpinner />
    )
  }

  const waiting = Math.max(0, Math.ceil((waitUntil - now) / 1000))
  const sentCount = people.filter((person) => sent[person.key]).length
  const q = query.trim()
  const visible = people
    .map((person, index) => ({ ...person, index }))
    .filter((person) => showSent || !sent[person.key])
    .filter((person) => !q || person.name.includes(q) || person.key.includes(digitsOnly(q) || '\u0000'))

  const onSend = async (person) => {
    // Messages sent since the last break, kept across reloads.
    const count = (Number(localStorage.getItem(COUNT_KEY)) || 0) + 1
    const rest = count >= BATCH
    localStorage.setItem(COUNT_KEY, String(rest ? 0 : count))
    const until = Date.now() + (rest ? between(BREAK_MIN, BREAK_MAX) : between(WAIT_MIN, WAIT_MAX))
    localStorage.setItem(WAIT_KEY, String(until))
    setOnBreak(rest)
    setWaitUntil(until)
    setSent((map) => ({ ...map, [person.key]: new Date().toISOString() }))
    try {
      await markNotified(pin, person.key, true)
    } catch (err) {
      fail(err)
    }
  }

  const undo = async (person) => {
    setSent((map) => {
      const next = { ...map }
      delete next[person.key]
      return next
    })
    try {
      await markNotified(pin, person.key, false)
    } catch (err) {
      fail(err)
    }
  }

  return (
    <Sky>
      <div className="mx-auto max-w-3xl space-y-5 p-4 pb-16 sm:p-6">
        <BackButton to="/admin" />

        <header className="space-y-2 rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal">
          <h1 className="flex items-center gap-2 text-xl font-black">
            <MessageCircle className="h-5 w-5" />
            הודעת שינוי מקום
          </h1>
          <p className="text-sm font-bold leading-relaxed text-brand-black/70">
            לוחצים "שליחה בוואטסאפ", הצ'אט נפתח עם ההודעה כתובה, ושולחים בוואטסאפ. אחרי כל הודעה יש המתנה קצרה
            ({WAIT_MIN}-{WAIT_MAX} שניות), ואחרי כל {BATCH} הודעות הפסקה של 5-8 דקות, כדי שוואטסאפ לא יחסום. מה שנשלח נשמר לכל
            המנהלים.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="lime">
              נשלחו {sentCount} מתוך {people.length}
            </Badge>
            {waiting > 0 && (
              <Badge tone="yellow">
                <Hourglass className="h-4 w-4" />
                {onBreak || waiting > WAIT_MAX ? `הפסקה קצרה ☕ ממשיכים בעוד ${clock(waiting)}` : `ההודעה הבאה בעוד ${clock(waiting)}`}
              </Badge>
            )}
          </div>
        </header>

        <ErrorBanner error={error} onDismiss={() => setError(null)} />

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <input
              className={`${inputClass} pr-9`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="חיפוש לפי שם או טלפון"
              aria-label="חיפוש"
            />
          </label>
          <Button variant="ghost" aria-pressed={showSent} onClick={() => setShowSent((v) => !v)}>
            {showSent ? 'להסתיר את מי שנשלח' : 'להציג גם את מי שנשלח'}
          </Button>
        </div>

        {visible.length === 0 && (
          <Card className="text-center font-black">
            {people.length > 0 && sentCount === people.length ? 'נשלח לכולם! 🎉' : 'אין תוצאות'}
          </Card>
        )}

        <ul className="space-y-2">
          {visible.map((person) => {
            const first = person.name.trim().split(/\s+/)[0]
            const text = messages(first)[person.index % 4]
            const done = Boolean(sent[person.key])
            return (
              <li key={person.key}>
                <Card className={`space-y-2 ${done ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-black">
                        {person.name}{' '}
                        {person.helper && <Badge tone="white">הלפר</Badge>}{' '}
                        {person.pending && <Badge tone="coral">ממתין לתשלום</Badge>}
                      </p>
                      <p className="text-xs font-bold text-brand-black/60" dir="ltr">
                        {localPhone(person.phone)}
                      </p>
                    </div>
                    {done ? (
                      <div className="flex items-center gap-2">
                        <Badge tone="lime">
                          <Check className="h-4 w-4" />
                          נשלח
                        </Badge>
                        <Button variant="ghost" onClick={() => undo(person)} className="px-3 py-2 text-xs">
                          <Undo2 className="h-4 w-4" />
                          לא נשלח
                        </Button>
                      </div>
                    ) : waiting > 0 ? (
                      <span className="rounded-2xl border-2 border-brand-black/40 bg-brand-white px-4 py-3 text-sm font-extrabold text-brand-black/50">
                        <Hourglass className="ml-1 inline h-4 w-4" />
                        עוד {clock(waiting)}
                      </span>
                    ) : (
                      <a
                        href={whatsappUrl(person.phone, text)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => onSend(person)}
                        className="inline-flex items-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-whatsapp px-4 py-3
                          text-sm font-black shadow-brutal-sm active:translate-x-[2px] active:translate-y-[2px] active:shadow-brutal-xs"
                      >
                        <MessageCircle className="h-4 w-4" />
                        שליחה בוואטסאפ
                      </a>
                    )}
                  </div>
                  <p className="whitespace-pre-line break-words rounded-xl bg-brand-black/5 p-2 text-xs font-bold leading-relaxed text-brand-black/70">{text}</p>
                </Card>
              </li>
            )
          })}
        </ul>
      </div>
    </Sky>
  )
}
