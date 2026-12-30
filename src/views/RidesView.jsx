import { useCallback, useEffect, useState } from 'react'
import { Car, Clock, Hand, MapPin, MessageCircle, RefreshCw, Trash2 } from 'lucide-react'
import { createRide, fetchRideContact, fetchRidesBoard, removeRide } from '../lib/api'
import { isValidPhone, whatsappUrl } from '../lib/format'
import { Button, Card, ConfirmDialog, ErrorBanner, Field, Spinner, inputClass } from '../components/ui'
import { EVENT } from '../lib/event'

const Emoji = ({ children }) => <span aria-hidden="true">{children}</span>

/* ------------------------------ saved posts ------------------------------ */

// The posts made in this browser, so their owner can remove them.
const SAVED_KEY = 'playground-rides'

const readSaved = () => {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const writeSaved = (list) => {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 10)))
  } catch {
    // Private mode: the post still goes up, it just can't be removed from here.
  }
}

/* -------------------------------- helpers -------------------------------- */

const DIRECTIONS = {
  to: { label: 'הלוך למסיבה', emoji: '🪩' },
  back: { label: 'חזור הביתה', emoji: '🏠' },
  both: { label: 'הלוך וחזור', emoji: '🔁' },
}

const seatsText = (n) => (n === 1 ? 'מקום אחד' : `${n} מקומות`)

const agoText = (iso, now = Date.now()) => {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
  if (minutes < 2) return 'עכשיו'
  if (minutes < 60) return `לפני ${minutes} דקות`
  const hours = Math.floor(minutes / 60)
  if (hours === 1) return 'לפני שעה'
  if (hours === 2) return 'לפני שעתיים'
  return `לפני ${hours} שעות`
}

/* ------------------------------ the board -------------------------------- */

/**
 * The home page after the sell-out: a rides board. People post that they have
 * room in the car or that they look for a ride, and talk on WhatsApp. Loads
 * once, again when the tab comes back into view, and on "refresh".
 */
export function RidesBoard() {
  const [board, setBoard] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [tab, setTab] = useState('offer')
  const [mode, setMode] = useState(null)
  const [saved, setSaved] = useState(readSaved)
  const [posted, setPosted] = useState(false)

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      setBoard(await fetchRidesBoard())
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

  const onPosted = (kind, post) => {
    const list = [post, ...saved.filter((item) => item.token !== post.token)]
    setSaved(list)
    writeSaved(list)
    setMode(null)
    setTab(kind)
    setPosted(true)
    load()
  }

  const onRemoved = (token) => {
    const list = saved.filter((item) => item.token !== token)
    setSaved(list)
    writeSaved(list)
    load()
  }

  const offer = board?.offer ?? []
  const seek = board?.seek ?? []
  const listings = tab === 'offer' ? offer : seek
  const mine = new Map(saved.map((item) => [item.id, item.token]))

  return (
    <div className="space-y-5">
      <section
        aria-labelledby="rides-title"
        className="space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-5 shadow-brutal"
      >
        <div className="text-center">
          <h2 id="rides-title" className="text-2xl font-black leading-tight sm:text-3xl">
            לוח טרמפים <Emoji>🚗💨</Emoji>
          </h2>
          <p className="mt-2 text-sm font-bold leading-relaxed text-brand-black/75 sm:text-base">
            בואו נגיע ביחד ל{EVENT.venue}! <Emoji>🎭</Emoji> יש לכם מקום פנוי באוטו? מחפשים איך להגיע, או איך לחזור הביתה
            אחרי שנרקוד עד הבוקר? <Emoji>🌙</Emoji> מפרסמים כאן ומדברים בוואטסאפ <Emoji>💬</Emoji>
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={mode === 'offer' ? 'danger' : 'primary'}
            className="py-4 text-base"
            onClick={() => setMode(mode === 'offer' ? null : 'offer')}
            aria-expanded={mode === 'offer'}
          >
            <Car className="h-5 w-5" aria-hidden="true" />
            יש לי מקום באוטו
          </Button>
          <Button
            variant={mode === 'seek' ? 'danger' : 'success'}
            className="py-4 text-base"
            onClick={() => setMode(mode === 'seek' ? null : 'seek')}
            aria-expanded={mode === 'seek'}
          >
            <Hand className="h-5 w-5" aria-hidden="true" />
            מחפשים טרמפ
          </Button>
        </div>

        {mode && <RideForm key={mode} kind={mode} onClose={() => setMode(null)} onPosted={onPosted} />}

        {posted && !mode && (
          <p className="rounded-2xl border-2 border-brand-black bg-brand-lime p-3 text-center text-sm font-black" role="status">
            המודעה עלתה ללוח! <Emoji>🎉</Emoji> מי שרואה אותה יכול לכתוב לכם בוואטסאפ. נסיעה טובה <Emoji>🚗✨</Emoji>
          </p>
        )}
      </section>

      <section aria-label="המודעות בלוח" className="space-y-3">
        <div className="flex items-center gap-2">
          <div role="tablist" className="grid flex-1 grid-cols-2 gap-2">
            {[
              { key: 'offer', label: '🚗 מציעים', count: offer.length },
              { key: 'seek', label: '🙋 מחפשים', count: seek.length },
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
            {tab === 'offer'
              ? 'עוד אין טרמפים בלוח... יש לכם מקום באוטו? תהיו הראשונים! 🚗💛'
              : 'אף אחד לא מחפש טרמפ כרגע. מחפשים בעצמכם? פרסמו, ומי שנוסע יראה אתכם 👀'}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {listings.map((ride) => (
              <RideCard key={ride.id} ride={ride} kind={tab} token={mine.get(ride.id)} onRemoved={onRemoved} />
            ))}
          </ul>
        )}
      </section>

      <Tips />
    </div>
  )
}

function RideCard({ ride, kind, token, onRemoved }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [removing, setRemoving] = useState(false)
  const direction = DIRECTIONS[ride.direction] ?? DIRECTIONS.to

  const message =
    kind === 'offer'
      ? `היי ${ride.name}! ראיתי בלוח הטרמפים של הפלייגראונד שיש לך מקום באוטו (${ride.city}, ${direction.label}) 🚗 עדיין רלוונטי?`
      : `היי ${ride.name}! ראיתי בלוח הטרמפים של הפלייגראונד שמחפשים טרמפ (${ride.city}, ${direction.label}) - יש לי מקום באוטו 🚗`

  const contact = async () => {
    // Open the tab now, while the tap still counts as a user action; point it at WhatsApp once the phone arrives.
    const win = window.open('', '_blank')
    setBusy(true)
    setError(null)
    try {
      const phone = await fetchRideContact(ride.id)
      if (!phone) throw new Error('המודעה הזו כבר לא בלוח')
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

  const remove = async () => {
    setRemoving(true)
    try {
      await removeRide(token)
      setConfirm(false)
      onRemoved(token)
    } catch (err) {
      setError(err)
      setRemoving(false)
      setConfirm(false)
    }
  }

  return (
    <li className="rounded-2xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-lg font-black leading-tight">
          {ride.name}{' '}
          <span className="font-extrabold text-brand-black/70">
            · {kind === 'offer' ? `${seatsText(ride.seats)} פנויים` : `מחפשים ${seatsText(ride.seats)}`}
          </span>
        </p>
        <p className="shrink-0 text-xs font-bold text-brand-black/55">{agoText(ride.created_at)}</p>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-sm font-extrabold">
        <span className="inline-flex items-center gap-1 rounded-full border-2 border-brand-black bg-brand-yellow px-2.5 py-0.5">
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
          {ride.city}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border-2 border-brand-black bg-brand-pink px-2.5 py-0.5">
          <Emoji>{direction.emoji}</Emoji> {direction.label}
        </span>
        {ride.ride_time && (
          <span className="inline-flex items-center gap-1 rounded-full border-2 border-brand-black bg-brand-white px-2.5 py-0.5">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {ride.ride_time}
          </span>
        )}
      </div>

      {ride.note && <p className="mt-2 break-words text-sm font-bold leading-relaxed text-brand-black/80">{ride.note}</p>}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {token ? (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="inline-flex items-center gap-1 text-sm font-extrabold underline underline-offset-2"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            מחיקת המודעה שלי
          </button>
        ) : (
          <span />
        )}
        {!token && (
          <Button variant="success" busy={busy} onClick={contact} className="bg-brand-whatsapp px-3 py-2">
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            דברו בוואטסאפ
          </Button>
        )}
      </div>
      {error && <p className="mt-2 text-sm font-extrabold text-brand-coral">{error.message}</p>}

      <ConfirmDialog
        open={confirm}
        title="למחוק את המודעה?"
        confirmLabel="מחיקה"
        busy={removing}
        onConfirm={remove}
        onCancel={() => setConfirm(false)}
      >
        היא תרד מהלוח, ואף אחד לא יוכל לפנות אליכם דרכה.
      </ConfirmDialog>
    </li>
  )
}

function Tips() {
  return (
    <Card className="space-y-3 bg-brand-yellow">
      <h3 className="text-lg font-black">
        כמה טיפים קטנים <Emoji>💡</Emoji>
      </h3>
      <ul className="space-y-1.5 text-sm font-bold leading-relaxed">
        <li>
          <Emoji>⛽</Emoji> נהוג להתחלק בדלק - סגרו את זה מראש בוואטסאפ
        </li>
        <li>
          <Emoji>🚫🍾</Emoji> נהגים ונהגות - לא שותים. אנחנו רוצים את כולכם בשלום גם ב-2027!
        </li>
        <li>
          <Emoji>📍</Emoji> בוויז מחפשים &quot;{EVENT.venue}&quot;
        </li>
        <li>
          <Emoji>🕛</Emoji> כל המודעות נשארות בלוח עד אחרי המסיבה (1.1 בצהריים), גם לטרמפים חזרה. מצאתם כבר? אפשר למחוק את המודעה
        </li>
      </ul>
      <p className="border-t-2 border-brand-black/15 pt-3 text-xs font-bold leading-relaxed text-brand-black/75">
        הטלפון שלכם לא מוצג בלוח - הוא נפתח רק למי שלוחץ &quot;דברו בוואטסאפ&quot;. התיאום הוא ישירות ביניכם, והצוות לא
        אחראי על הנסיעות.
      </p>
    </Card>
  )
}

/* --------------------------------- form ---------------------------------- */

function RideForm({ kind, onClose, onPosted }) {
  const offer = kind === 'offer'
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [city, setCity] = useState('')
  const [direction, setDirection] = useState('both')
  const [seats, setSeats] = useState(offer ? 3 : 1)
  const [rideTime, setRideTime] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const publish = async (event) => {
    event.preventDefault()
    if (name.trim().length < 2) return setError('נא למלא שם')
    if (!isValidPhone(phone)) return setError('נא למלא מספר טלפון תקין')
    if (city.trim().length < 2) return setError('נא למלא מאיפה יוצאים (או לאן חוזרים)')
    setBusy(true)
    setError(null)
    try {
      const { id, token } = await createRide({
        kind,
        name: name.trim(),
        phone: phone.trim(),
        city: city.trim(),
        direction,
        seats,
        rideTime: rideTime.trim(),
        note: note.trim(),
      })
      onPosted(kind, { id, token })
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border-[3px] border-brand-black bg-brand-cream p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-black">
          {offer ? (
            <>
              יש לי מקום באוטו <Emoji>🚗</Emoji>
            </>
          ) : (
            <>
              מחפשים טרמפ <Emoji>🙋</Emoji>
            </>
          )}
        </h3>
        <button type="button" onClick={onClose} className="text-sm font-extrabold underline underline-offset-2">
          סגירה
        </button>
      </div>

      <form onSubmit={publish} className="space-y-3" noValidate>
        <Field label="שם" hint="בלוח מופיע רק השם הפרטי">
          <input className={inputClass} autoComplete="name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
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
        <Field label={offer ? 'יוצאים מ...' : 'מאיפה?'} hint="עיר או שכונה">
          <input
            className={inputClass}
            maxLength={40}
            placeholder="למשל: תל אביב, גבעתיים, רחביה"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-extrabold">לאיזה כיוון?</span>
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(DIRECTIONS).map(([key, option]) => (
              <button
                key={key}
                type="button"
                aria-pressed={direction === key}
                onClick={() => setDirection(key)}
                className={`rounded-2xl border-[3px] border-brand-black px-2 py-2.5 text-sm font-black shadow-brutal-xs ${
                  direction === key ? 'bg-brand-yellow' : 'bg-brand-white'
                }`}
              >
                <Emoji>{option.emoji}</Emoji> {option.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-extrabold">{offer ? 'כמה מקומות פנויים?' : 'לכמה אנשים?'}</span>
          <div className="flex items-center gap-3">
            <Stepper label="אחד פחות" disabled={seats <= 1} onClick={() => setSeats(seats - 1)}>
              −
            </Stepper>
            <span className="min-w-12 text-center text-3xl font-black tabular-nums" aria-live="polite">
              {seats}
            </span>
            <Stepper label="עוד אחד" disabled={seats >= 8} onClick={() => setSeats(seats + 1)}>
              +
            </Stepper>
          </div>
        </div>

        <Field label="מתי? (לא חובה)">
          <input
            className={inputClass}
            maxLength={30}
            placeholder={offer ? 'למשל: יוצאים ב-21:30' : 'למשל: אחרי 21:00'}
            value={rideTime}
            onChange={(e) => setRideTime(e.target.value)}
          />
        </Field>
        <Field label="משהו נוסף? (לא חובה)">
          <textarea
            className={`${inputClass} min-h-20 resize-y`}
            maxLength={200}
            placeholder={offer ? 'למשל: אוסף מהרכבת, יש מקום לתיק 🎒' : 'למשל: נשמח להתחלק בדלק ⛽'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>

        <ErrorBanner error={error} />
        <Button type="submit" variant="success" busy={busy} className="w-full py-3.5 text-base">
          פרסום בלוח <Emoji>🚀</Emoji>
        </Button>
      </form>
    </div>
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
