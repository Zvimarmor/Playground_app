import { useCallback, useEffect, useState } from 'react'
import { Car, Hand, MessageCircle, RefreshCw, Trash2 } from 'lucide-react'
import { createRide, fetchRideContact, fetchRidesBoard, removeRide } from '../lib/api'
import { isValidPhone, whatsappUrl } from '../lib/format'
import { Button, ConfirmDialog, ErrorBanner, Field, Spinner, inputClass } from '../components/ui'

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
            יש מקום באוטו? מחפשים טרמפ? כתבו מאיפה וכמה <Emoji>👇</Emoji>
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
            המודעה עלתה! <Emoji>🎉</Emoji>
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
              ? 'עוד אין טרמפים 🚗'
              : 'אף אחד לא מחפש כרגע 👀'}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {listings.map((ride) => (
              <RideCard key={ride.id} ride={ride} kind={tab} token={mine.get(ride.id)} onRemoved={onRemoved} />
            ))}
          </ul>
        )}
      </section>

    </div>
  )
}

function RideCard({ ride, kind, token, onRemoved }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [removing, setRemoving] = useState(false)

  const message =
    kind === 'offer'
      ? `היי ${ride.name}! ראיתי בלוח הטרמפים של הפלייגראונד שיש לך מקום באוטו מ${ride.city} 🚗 עדיין רלוונטי?`
      : `היי ${ride.name}! ראיתי בלוח הטרמפים של הפלייגראונד שמחפשים טרמפ מ${ride.city} - יש לי מקום באוטו 🚗`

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
            · <Emoji>📍</Emoji> {ride.city} · {kind === 'offer' ? `${seatsText(ride.seats)} פנויים` : seatsText(ride.seats)}
          </span>
        </p>
        <p className="shrink-0 text-xs font-bold text-brand-black/55">{agoText(ride.created_at)}</p>
      </div>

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

/* --------------------------------- form ---------------------------------- */

function RideForm({ kind, onClose, onPosted }) {
  const offer = kind === 'offer'
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [city, setCity] = useState('')
  const [seats, setSeats] = useState(offer ? 3 : 1)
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
        direction: 'both',
        seats,
        rideTime: '',
        note: '',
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
        <Field label="טלפון לוואטסאפ" hint="לא מוצג בלוח">
          <input
            className={inputClass}
            type="tel"
            dir="ltr"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field label={offer ? 'מאיפה יוצאים?' : 'מאיפה צריך?'}>
          <input
            className={inputClass}
            maxLength={40}
            placeholder="למשל: תל אביב, גבעתיים, רחביה"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-extrabold">{offer ? 'כמה מקומות?' : 'לכמה אנשים?'}</span>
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
