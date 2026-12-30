import { useEffect, useState } from 'react'
import { fetchAdminRides, removeRideAsAdmin } from '../lib/api'
import { formatDateTime, localPhone, whatsappUrl } from '../lib/format'
import { Badge, Button, Card, ConfirmDialog, ErrorBanner } from './ui'

const DIRECTION = { to: 'הלוך', back: 'חזור', both: 'הלוך וחזור' }

/**
 * /admin: the rides board - every post with its phone, and a way to take one
 * down. Reloads with the rest of the page (`version` changes on every load).
 */
export default function RidesAdmin({ pin, version, onPinError }) {
  const [rides, setRides] = useState(null)
  const [error, setError] = useState(null)
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const load = async () => {
    try {
      setRides(await fetchAdminRides(pin))
      setError(null)
    } catch (err) {
      if (!onPinError?.(err)) setError(err)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, version])

  const remove = async () => {
    setBusy(true)
    try {
      await removeRideAsAdmin(pin, target.id)
      setTarget(null)
      await load()
    } catch (err) {
      if (!onPinError?.(err)) setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (!rides) return error ? <ErrorBanner error={error} /> : null

  const now = Date.now()
  const live = rides.filter((r) => r.status === 'active' && new Date(r.expires_at).getTime() > now)
  const offers = live.filter((r) => r.kind === 'offer').length
  const shown = showAll ? rides : live

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-black text-brand-white drop-shadow-[2px_2px_0_#000]">
        לוח טרמפים 🚗 · {offers} מציעים · {live.length - offers} מחפשים
      </h2>
      <ErrorBanner error={error} />

      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-black">{showAll ? 'כל המודעות' : 'מודעות פעילות'}</h3>
          <button type="button" onClick={() => setShowAll(!showAll)} className="text-sm font-extrabold underline">
            {showAll ? 'רק פעילות' : 'הצג הכל'}
          </button>
        </div>
        {shown.length === 0 ? (
          <p className="text-sm font-bold text-brand-black/60">אין מודעות.</p>
        ) : (
          <ul className="divide-y-2 divide-brand-black/10">
            {shown.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm font-bold">
                <span className="min-w-0 break-words">
                  <Badge tone={r.kind === 'offer' ? 'coral' : 'lime'} className="ml-2 px-2 py-0.5">
                    {r.kind === 'offer' ? 'מציע' : 'מחפש'}
                  </Badge>
                  {r.name} · {r.city} · {DIRECTION[r.direction]} · {r.seats}
                  {r.ride_time && ` · ${r.ride_time}`} ·{' '}
                  <a href={whatsappUrl(r.phone)} target="_blank" rel="noopener noreferrer" dir="ltr" className="underline">
                    {localPhone(r.phone)}
                  </a>
                  {r.note && <span className="block text-xs text-brand-black/70">{r.note}</span>}
                  <span className="block text-xs text-brand-black/50">
                    {formatDateTime(r.created_at)}
                    {r.status !== 'active' && ' · הוסרה'}
                  </span>
                </span>
                {r.status === 'active' && (
                  <Button variant="ghost" onClick={() => setTarget(r)} className="px-2 py-1 text-xs">
                    הסרה
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(target)}
        title="להסיר את המודעה?"
        confirmLabel="הסרה"
        busy={busy}
        onConfirm={remove}
        onCancel={() => setTarget(null)}
      >
        {target && `המודעה של ${target.name} תרד מלוח הטרמפים.`}
      </ConfirmDialog>
    </section>
  )
}
