import { useEffect, useState } from 'react'
import { fetchAdminMarket, removeListingAsAdmin } from '../lib/api'
import { formatDateTime, formatMoney, localPhone, whatsappUrl } from '../lib/format'
import { Badge, Button, Card, ConfirmDialog, ErrorBanner } from './ui'

const STATUS = { active: 'פעילה', done: 'הושלמה', removed: 'הוסרה' }

/**
 * /admin: the resale board - live posts (with a way to take one down) and
 * every ticket that changed hands, from whom to whom. Reloads with the rest
 * of the page (`version` changes on every load).
 */
export default function MarketAdmin({ pin, version, onPinError }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const load = async () => {
    try {
      setData(await fetchAdminMarket(pin))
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
      await removeListingAsAdmin(pin, target.id)
      setTarget(null)
      await load()
    } catch (err) {
      if (!onPinError?.(err)) setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (!data) return error ? <ErrorBanner error={error} /> : null

  const now = Date.now()
  const live = data.listings.filter((l) => l.status === 'active' && new Date(l.expires_at).getTime() > now)
  const sellTickets = live.filter((l) => l.kind === 'sell').reduce((sum, l) => sum + l.tickets, 0)
  const buyTickets = live.filter((l) => l.kind === 'buy').reduce((sum, l) => sum + l.tickets, 0)
  const shown = showAll ? data.listings : live

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-black text-brand-white drop-shadow-[2px_2px_0_#000]">
        לוח החלפת כרטיסים · {sellTickets} למכירה · {buyTickets} מבוקשים · {data.transfers.length} הועברו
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
            {shown.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm font-bold">
                <span>
                  <Badge tone={l.kind === 'sell' ? 'coral' : 'lime'} className="ml-2 px-2 py-0.5">
                    {l.kind === 'sell' ? 'מוכר' : 'מחפש'}
                  </Badge>
                  {l.name} · {l.tickets} {l.kind === 'sell' && `· ${formatMoney(l.price)}`} ·{' '}
                  <a href={whatsappUrl(l.phone)} target="_blank" rel="noopener noreferrer" dir="ltr" className="underline">
                    {localPhone(l.phone)}
                  </a>
                  <span className="mr-2 text-xs text-brand-black/50">
                    {formatDateTime(l.created_at)}
                    {l.status !== 'active' && ` · ${STATUS[l.status]}`}
                  </span>
                </span>
                {l.status === 'active' && (
                  <Button variant="ghost" onClick={() => setTarget(l)} className="px-2 py-1 text-xs">
                    הסרה
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {data.transfers.length > 0 && (
        <Card className="space-y-2">
          <h3 className="font-black">מסלול הכרטיסים (העברות)</h3>
          <ul className="divide-y-2 divide-brand-black/10 text-sm font-bold">
            {data.transfers.map((t) => (
              <li key={t.id} className="py-2">
                {t.from_name} ← {t.to_name}{' '}
                <span dir="ltr" className="text-brand-black/60">
                  ({localPhone(t.to_phone)})
                </span>{' '}
                · {formatMoney(t.price)}
                <span className="mr-2 text-xs text-brand-black/50">{formatDateTime(t.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(target)}
        title="להסיר את המודעה?"
        confirmLabel="הסרה"
        busy={busy}
        onConfirm={remove}
        onCancel={() => setTarget(null)}
      >
        {target && `המודעה של ${target.name} תרד מהלוח. הכרטיסים עצמם לא משתנים.`}
      </ConfirmDialog>
    </section>
  )
}
