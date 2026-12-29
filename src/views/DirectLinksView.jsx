import { useCallback, useEffect, useState } from 'react'
import { Check, Clock, Copy, Link2, Trash2 } from 'lucide-react'
import {
  createDirectLink, fetchConfig, fetchDirectLinks, fetchSoldCount, removeDirectLink, subscribeToChanges,
} from '../lib/api'
import { STATUS_LABELS, formatDateTime, formatMoney, isValidPhone, timeLeftText } from '../lib/format'
import { usePinGate } from '../hooks/usePinGate'
import PinGate from '../components/PinGate'
import {
  BackButton, Badge, Button, Card, ConfirmDialog, ErrorBanner, Field, FullPageSpinner, Sky, inputClass,
} from '../components/ui'

/*
 * /admin/links - personal links. The admin makes a link for someone by name
 * and phone, open for a set time, copies it and sends it by hand (no ready
 * message). They order as many tickets as they want, up to what is left
 * under the total limit, at 130 per ticket. Admin PIN only.
 */

const HOURS = [1, 3, 6, 12, 24, 48]
const DEFAULT_HOURS = 6

export const directLinkUrl = (token) => `${window.location.origin}/link/${token}`

export default function DirectLinksView() {
  const gate = usePinGate('admin')
  if (!gate.unlocked) {
    return (
      <PinGate
        title="קישורים אישיים"
        subtitle="הזינו את קוד המנהל"
        checking={gate.checking}
        error={gate.error}
        onSubmit={gate.submit}
      />
    )
  }
  return <DirectLinks pin={gate.pin} onPinError={gate.handleError} />
}

const hoursText = (h) => (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`)

function linkState(link, now) {
  if (link.status === 'removed') return { label: 'בוטל', tone: 'white' }
  if (link.status === 'used') return { label: 'הוזמן', tone: 'lime' }
  if (new Date(link.expires_at).getTime() <= now) return { label: 'פג תוקף', tone: 'coral' }
  return { label: `פעיל עוד ${timeLeftText(link.expires_at, now)}`, tone: 'yellow' }
}

function DirectLinks({ pin, onPinError }) {
  const [links, setLinks] = useState(null)
  const [config, setConfig] = useState(null)
  const [sold, setSold] = useState(null)
  const [error, setError] = useState(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [hours, setHours] = useState(DEFAULT_HOURS)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [removeTarget, setRemoveTarget] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const fail = useCallback((err) => {
    if (!onPinError(err)) setError(err)
  }, [onPinError])

  const load = useCallback(async () => {
    try {
      const [list, cfg, count] = await Promise.all([fetchDirectLinks(pin), fetchConfig(), fetchSoldCount()])
      setLinks(list)
      setConfig(cfg)
      setSold(count)
    } catch (err) {
      fail(err)
    }
  }, [pin, fail])

  useEffect(() => {
    load()
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    const unsubscribe = subscribeToChanges(load)
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [load])

  const copy = async (link) => {
    try {
      await navigator.clipboard.writeText(directLinkUrl(link.token))
      setCopiedId(link.id)
      setTimeout(() => setCopiedId((id) => (id === link.id ? null : id)), 2000)
    } catch {
      setError(new Error('לא הצלחתי להעתיק - אפשר לסמן את הלינק ולהעתיק ידנית'))
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    setError(null)
    setCreated(null)
    if (name.trim().length < 2) return setError(new Error('נא למלא שם מלא'))
    if (!isValidPhone(phone)) return setError(new Error('נא למלא מספר טלפון תקין'))
    setCreating(true)
    try {
      const link = await createDirectLink(pin, { name: name.trim(), phone: phone.trim(), hours })
      setCreated(link)
      setName('')
      setPhone('')
      await load()
    } catch (err) {
      fail(err)
    } finally {
      setCreating(false)
    }
  }

  const confirmRemove = async () => {
    setRemoving(true)
    try {
      await removeDirectLink(pin, removeTarget.id)
      setRemoveTarget(null)
      await load()
    } catch (err) {
      fail(err)
    } finally {
      setRemoving(false)
    }
  }

  if (!links) {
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

  const cap = config?.total_cap ?? null

  return (
    <Sky>
      <div className="mx-auto max-w-3xl space-y-5 p-4 pb-16 sm:p-6">
        <BackButton to="/admin" />

        <header className="rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal">
          <h1 className="flex items-center gap-2 text-xl font-black">
            <Link2 className="h-5 w-5" />
            קישורים אישיים
          </h1>
          <p className="mt-1 text-sm font-bold leading-relaxed text-brand-black/70">
            לינק לאדם מסוים לזמן קבוע: הוא בוחר כמה כרטיסים שהוא רוצה, ב-130 ₪ לכרטיס, ומשלם בפייבוקס. ההזמנה מחכה
            לאישור תשלום בדף המנהלים כמו כל הזמנה. מעתיקים את הלינק ושולחים אותו בעצמכם.
          </p>
          {cap != null && sold != null && (
            <p className="mt-2">
              <Badge tone={sold >= cap ? 'coral' : 'lime'}>
                {sold >= cap ? `הגענו ל-${cap} - הלינקים לא מקבלים הזמנות` : `נשארו ${cap - sold} כרטיסים עד ${cap}`}
              </Badge>
            </p>
          )}
        </header>

        <ErrorBanner error={error} onDismiss={() => setError(null)} />

        <Card>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="שם מלא">
                <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
              </Field>
              <Field label="טלפון">
                <input
                  className={inputClass}
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="050-0000000"
                />
              </Field>
            </div>
            <div>
              <span id="link-hours-label" className="mb-1.5 flex items-center gap-1.5 text-sm font-black">
                <Clock className="h-4 w-4" />
                הלינק פעיל למשך
              </span>
              <div role="group" aria-labelledby="link-hours-label" className="flex flex-wrap gap-1.5">
                {HOURS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={hours === option}
                    onClick={() => setHours(option)}
                    className={`rounded-lg border-2 border-brand-black px-3 py-1 text-sm font-extrabold ${hours === option ? 'bg-brand-black text-brand-white' : 'bg-brand-white'}`}
                  >
                    {hoursText(option)}
                  </button>
                ))}
              </div>
            </div>
            <Button type="submit" busy={creating} className="w-full">
              <Link2 className="h-4 w-4" />
              יצירת לינק
            </Button>
          </form>

          {created && (
            <div className="mt-4 space-y-2 rounded-2xl border-[3px] border-brand-black bg-brand-lime p-4">
              <p className="text-sm font-black">
                הלינק של {created.name} מוכן - פעיל עד {formatDateTime(created.expires_at)}
              </p>
              <LinkRow link={created} copied={copiedId === created.id} onCopy={() => copy(created)} />
            </div>
          )}
        </Card>

        <section className="space-y-3">
          <h2 className="text-lg font-black">כל הלינקים ({links.length})</h2>
          {links.length === 0 && <p className="text-sm font-bold text-brand-black/60">עוד אין לינקים.</p>}
          {links.map((link) => {
            const state = linkState(link, now)
            const open = state.tone === 'yellow'
            return (
              <Card key={link.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-black">{link.name}</p>
                    <p className="text-xs font-bold text-brand-black/60" dir="ltr">
                      {link.phone}
                    </p>
                  </div>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </div>
                <p className="text-xs font-bold text-brand-black/60">
                  נוצר {formatDateTime(link.created_at)} · עד {formatDateTime(link.expires_at)}
                </p>
                {link.order && (
                  <p className="text-sm font-extrabold">
                    {link.order.buyer_name}: {link.order.tickets_count} כרטיסים · {formatMoney(link.order.total_amount)} ·{' '}
                    {STATUS_LABELS[link.order.payment_status] ?? link.order.payment_status}
                  </p>
                )}
                {open && (
                  <div className="flex flex-wrap items-center gap-2">
                    <LinkRow link={link} copied={copiedId === link.id} onCopy={() => copy(link)} />
                    <Button variant="ghost" onClick={() => setRemoveTarget(link)} className="px-3 py-2 text-xs">
                      <Trash2 className="h-4 w-4" />
                      ביטול הלינק
                    </Button>
                  </div>
                )}
              </Card>
            )
          })}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="לבטל את הלינק?"
        confirmLabel="כן, בטל"
        busy={removing}
        onConfirm={confirmRemove}
        onCancel={() => setRemoveTarget(null)}
      >
        {removeTarget && `הלינק של ${removeTarget.name} יפסיק לעבוד מיד.`}
      </ConfirmDialog>
    </Sky>
  )
}

function LinkRow({ link, copied, onCopy }) {
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <input
        readOnly
        dir="ltr"
        value={directLinkUrl(link.token)}
        onFocus={(event) => event.target.select()}
        aria-label="הלינק"
        className={`${inputClass} min-w-0 flex-1 py-2 text-xs`}
      />
      <Button variant="ghost" onClick={onCopy} className="shrink-0 px-3 py-2 text-xs">
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? 'הועתק' : 'העתקה'}
      </Button>
    </div>
  )
}
