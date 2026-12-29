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
 * wait a random 45-120 seconds, so the number is not flagged for spam. Who
 * was sent to is kept in the database (notify_sent), shared between admins.
 */

const WAIT_MIN = 45
const WAIT_MAX = 120
const WAIT_KEY = 'playground-notify-wait'

const messages = (first) => [
  `היי ${first}! 🎡 עדכון חשוב לסילבסטר של הפלייגראונד: עברנו מקום! 🎭 המסיבה תהיה ב${EVENT.venueFull}. אותו תאריך ואותן שעות, והכרטיס שלך תקף כרגיל ✨ קיבלת? 🙏`,
  `${first}, מה קורה? 😊 רק מעדכנים: מסיבת הסילבסטר עוברת ל${EVENT.venue} בירושלים 🎭 חמישי 31.12, 21:30. לא צריך לעשות כלום, הכרטיס בתוקף. נתראה על הרחבה 🪩`,
  `היי ${first}! שינוי קטן ושמח 🎉 הסילבסטר של הפלייגראונד יתקיים ב${EVENT.venueFull}. השעות והכרטיסים נשארים אותו דבר. בוויז מחפשים "${EVENT.venue}" 💃`,
  `${first} היי! 🎭 חשוב לדעת לפני חמישי: המסיבה עברה ל${EVENT.venue} בירושלים. 31.12 מ-21:30, הכרטיס שלך תקף. אשמח לאישור שראית 🙏`,
]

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
    for (const order of orders) {
      if (order.payment_status === 'cancelled') continue
      const tickets = order.tickets?.length ? order.tickets : [{ attendee_name: order.buyer_name, phone: order.buyer_phone }]
      for (const ticket of tickets) {
        const key = phoneKey(ticket.phone || order.buyer_phone)
        if (key.length < 9 || byPhone.has(key)) continue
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
    const until = Date.now() + (WAIT_MIN + Math.random() * (WAIT_MAX - WAIT_MIN)) * 1000
    localStorage.setItem(WAIT_KEY, String(until))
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
            ({WAIT_MIN}-{WAIT_MAX} שניות) כדי שוואטסאפ לא יחסום. כדאי לא יותר מ-30-40 הודעות בשעה. מה שנשלח נשמר לכל
            המנהלים.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="lime">
              נשלחו {sentCount} מתוך {people.length}
            </Badge>
            {waiting > 0 && (
              <Badge tone="yellow">
                <Hourglass className="h-4 w-4" />
                ההודעה הבאה בעוד {waiting} שניות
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
                        עוד {waiting} שנ׳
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
                  <p className="break-words rounded-xl bg-brand-black/5 p-2 text-xs font-bold leading-relaxed text-brand-black/70">{text}</p>
                </Card>
              </li>
            )
          })}
        </ul>
      </div>
    </Sky>
  )
}
