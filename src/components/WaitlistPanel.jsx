import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ClipboardList, MessageCircle, PhoneCall, Undo2, X, XCircle } from 'lucide-react'
import { setWaitlistStatus } from '../lib/api'
import { formatDateTime, whatsappUrl } from '../lib/format'

/** Still in line: not sold yet and not removed. */
export const isLiveEntry = (entry) => entry.status === 'waiting' || entry.status === 'contacted'

const STATUS = {
  waiting: { label: 'ממתין', className: 'bg-brand-yellow' },
  contacted: { label: 'נוצר קשר', className: 'bg-brand-sky text-brand-white' },
  sold: { label: 'נמכר', className: 'bg-brand-lime' },
  removed: { label: 'הוסר', className: 'bg-brand-black/10 text-brand-black/60' },
}

const ticketsText = (count) => (count === 1 ? 'כרטיס אחד' : `${count} כרטיסים`)

/** The message the WhatsApp button types in, to offer them their tickets. */
const offerMessage = (entry) =>
  `היי ${entry.name.split(' ')[0]}! כאן צוות הפלייגראונד 🎡 נרשמת לרשימת ההמתנה למסיבת הסילבסטר (${ticketsText(
    entry.tickets
  )}) - ויש חדשות טובות: התפנו כרטיסים! רוצה שנשמור לך אותם?`

/**
 * "רשימת המתנה" on /admin: everyone who signed up while sales were paused, in
 * the order they joined, to sell to them in turn. `entries` comes with the
 * page's own data, so it updates live like the orders do.
 */
export default function WaitlistPanel({ entries, pin, onChanged, onPinError, onClose }) {
  const [showAll, setShowAll] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)

  // The page re-renders on every change; keep the effect from restarting.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onKey = (event) => event.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const live = entries.filter(isLiveEntry)
  const liveTickets = live.reduce((sum, entry) => sum + entry.tickets, 0)
  const shown = showAll ? entries : live
  // Place in line counts live entries only, so it matches what the person was told.
  const placeOf = new Map(live.map((entry, index) => [entry.id, index + 1]))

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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-brand-black/60">לפי סדר ההרשמה. מי שנרשם שוב עם אותו טלפון נשאר במקומו.</p>
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setShowAll((all) => !all)}
            className="rounded-xl border-2 border-brand-black px-2.5 py-1 text-xs font-extrabold shadow-brutal-xs"
          >
            {showAll ? 'רק מי שבתור' : `הצג הכול (${entries.length})`}
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-2xl border-2 border-brand-black bg-brand-coral px-3 py-2 text-sm font-extrabold text-brand-white">
            {error}
          </p>
        )}

        {shown.length > 0 ? (
          <ol className="max-h-[60vh] space-y-2 overflow-y-auto pe-1">
            {shown.map((entry) => {
              const place = placeOf.get(entry.id)
              const wa = whatsappUrl(entry.phone, offerMessage(entry))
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
                          <span dir="ltr">{entry.phone}</span> · {formatDateTime(entry.created_at)}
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

                  <div className="mt-2 flex flex-wrap gap-2">
                    {wa && (
                      <a
                        href={wa}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black bg-brand-whatsapp px-2.5 py-1
                          text-xs font-extrabold shadow-brutal-xs"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        וואטסאפ עם הצעה
                      </a>
                    )}
                    {entry.status === 'waiting' && (
                      <ActionButton busy={busy} icon={PhoneCall} onClick={() => setStatus(entry, 'contacted')}>
                        נוצר קשר
                      </ActionButton>
                    )}
                    {isLiveEntry(entry) && (
                      <>
                        <ActionButton busy={busy} icon={CheckCircle2} onClick={() => setStatus(entry, 'sold')}>
                          נמכר
                        </ActionButton>
                        <ActionButton busy={busy} icon={XCircle} onClick={() => setStatus(entry, 'removed')}>
                          הסר
                        </ActionButton>
                      </>
                    )}
                    {!isLiveEntry(entry) && (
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
    </div>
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
