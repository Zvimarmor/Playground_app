import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BadgeCheck, Banknote, Calculator, ClipboardList, Download, FileText, HardHat, Hourglass, Images, LineChart, LogOut, Mail, MessageCircle,
  RefreshCw,
  CheckCircle2, Receipt, Send, Ticket, TriangleAlert, Undo2, UserPlus, XCircle,
} from 'lucide-react'
import {
  createOrder, createPaidOrder, fetchConfig, fetchWaitlist, fetchOrdersWithTickets, fetchTiers, issueReceipt, recordCreditFailure, recordReceiptFailure,
  setCreditManual, setOrderStatus, setReceiptManual, subscribeToChanges,
} from '../lib/api'
import {
  STATUS_LABELS, TICKET_TYPE_LIST, TICKET_TYPES, formatDateTime, formatMoney, formatMoneyPrecise, isValidEmail, isValidIsraeliId,
  isValidPhone, localPhone, whatsappUrl,
} from '../lib/format'
import { OPEN_ENDED_CAPACITY, resolveActiveTier, soldByTierFromOrders } from '../lib/tiers'
import { EVENT } from '../lib/event'
import { downloadCsv } from '../lib/csv'
import { usePinGate } from '../hooks/usePinGate'
import PinGate from '../components/PinGate'
import ContactPicker from '../components/ContactPicker'
import EventHeader from '../components/EventHeader'
import SalesPace from '../components/SalesPace'
import WaitlistPanel, { isLiveEntry } from '../components/WaitlistPanel'
import MarketAdmin from '../components/MarketAdmin'
import {
  BackButton, Badge, Button, Card, ConfirmDialog, ErrorBanner, Field, FullPageSpinner, Sky, StatusPill, inputClass,
} from '../components/ui'

export default function AdminView() {
  const gate = usePinGate('admin')

  if (!gate.unlocked) {
    return (
      <PinGate
        title="ניהול האירוע"
        subtitle="הזינו את קוד המנהל"
        checking={gate.checking}
        error={gate.error}
        onSubmit={gate.submit}
      />
    )
  }
  return <Dashboard pin={gate.pin} onLock={gate.lock} onPinError={gate.handleError} />
}

function Dashboard({ pin, onLock, onPinError }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busyOrderId, setBusyOrderId] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [showPace, setShowPace] = useState(false)
  const [showWaitlist, setShowWaitlist] = useState(false)
  const [showTeam, setShowTeam] = useState(false)
  const [receiptBusyId, setReceiptBusyId] = useState(null)
  // Its own banner: load() clears `error` on every refresh, and this must stay until read.
  const [receiptNotice, setReceiptNotice] = useState(null)

  const load = useCallback(async () => {
    try {
      const [config, tiers, orders, waitlist] = await Promise.all([
        fetchConfig(),
        fetchTiers(),
        fetchOrdersWithTickets(pin),
        fetchWaitlist(pin),
      ])
      setData({ config, tiers, orders, waitlist })
      setError(null)
    } catch (err) {
      if (!onPinError(err)) setError(err)
    }
  }, [pin, onPinError])

  useEffect(() => {
    load()
    return subscribeToChanges(load)
  }, [load])

  const metrics = useMemo(() => {
    if (!data) return null
    // The team (helpers + orders entered by hand) is kept apart: only behind the "צוות" button.
    const guestOrders = data.orders.filter((order) => !isTeamOrder(order))
    const teamOrders = data.orders.filter(isTeamOrder)
    const live = guestOrders.filter((order) => order.payment_status !== 'cancelled')
    const paid = guestOrders.filter((order) => order.payment_status === 'paid')
    const pending = guestOrders.filter((order) => order.payment_status === 'pending')
    const paidTickets = paid.flatMap((order) => order.tickets ?? [])
    const countTickets = (orders) => orders.reduce((sum, order) => sum + order.tickets_count, 0)
    const sold = countTickets(live)
    const liveTeam = teamOrders.filter((order) => order.payment_status !== 'cancelled')
    const teamTickets = liveTeam.flatMap((order) => order.tickets ?? [])
    const paidPublic = paid
    const paidPublicTickets = countTickets(paidPublic)
    const paidPublicRevenue = paidPublic.reduce((sum, order) => sum + Number(order.total_amount), 0)
    return {
      sold,
      guestOrders,
      teamOrders,
      team: {
        helpers: countTickets(liveTeam.filter((order) => order.is_manual)),
        paidByHand: countTickets(liveTeam.filter((order) => !order.is_manual)),
        revenue: liveTeam
          .filter((order) => order.payment_status === 'paid')
          .reduce((sum, order) => sum + Number(order.total_amount), 0),
        checkedIn: teamTickets.filter((ticket) => ticket.is_checked_in).length,
      },
      // All money received, the team's payments included.
      paidRevenue: data.orders
        .filter((order) => order.payment_status === 'paid')
        .reduce((sum, order) => sum + Number(order.total_amount), 0),
      paidPublicTickets,
      averagePrice: paidPublicTickets > 0 ? paidPublicRevenue / paidPublicTickets : 0,
      pendingRevenue: pending.reduce((sum, order) => sum + Number(order.total_amount), 0),
      eligible: paidTickets.length,
      checkedIn: paidTickets.filter((ticket) => ticket.is_checked_in).length,
      pendingOrders: pending,
    }
  }, [data])

  if (!data || !metrics) {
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

  const { tier: activeTier, remainingInTier } = resolveActiveTier(data.tiers, soldByTierFromOrders(data.orders))

  const updateStatus = async (orderId, status) => {
    setBusyOrderId(orderId)
    try {
      await setOrderStatus(pin, orderId, status)
      await load()
    } catch (err) {
      if (!onPinError(err)) setError(err)
      return
    } finally {
      setBusyOrderId(null)
    }
    // An approved public order gets its receipt straight away. The approval
    // already stands; if this fails, the order shows a retry button.
    const order = data.orders.find((candidate) => candidate.id === orderId)
    if (status === 'paid' && order && !order.is_manual && Number(order.total_amount) > 0) {
      await runReceipt(orderId)
    }
    // A cancelled order whose receipt was issued (or may have been) gets its
    // credit receipt straight away. The cancellation already stands.
    if (status === 'cancelled' && order && creditDueOnCancel(order)) {
      await runCredit(orderId)
    }
  }

  // Never throws, like runReceipt: the order stays cancelled whatever happens.
  const runCredit = async (orderId, options) => {
    setReceiptBusyId(orderId)
    setReceiptNotice(null)
    try {
      await issueReceipt(pin, orderId, { ...options, credit: true })
    } catch (err) {
      if (onPinError(err)) return
      const reason = err?.message || String(err)
      if (err?.status !== 409 && !options?.redeliver) {
        await recordCreditFailure(pin, orderId, reason).catch(() => {})
      }
      setReceiptNotice(
        new Error(
          isSumitBillingBlock(reason)
            ? SUMIT_BILLING_MESSAGE
            : options?.redeliver
              ? `שליחת הזיכוי נכשלה: ${reason}`
              : err?.status === 409
                ? reason
                : `ההזמנה בוטלה ✓ אבל קבלת הזיכוי לא הופקה אוטומטית - צריך להפיק אותה ב-SUMIT. הסיבה: ${reason}`
        )
      )
    } finally {
      setReceiptBusyId(null)
      await load()
    }
  }

  const markCreditManual = async (orderId, manual) => {
    setReceiptBusyId(orderId)
    try {
      await setCreditManual(pin, orderId, manual)
    } catch (err) {
      if (!onPinError(err)) setError(err)
    } finally {
      setReceiptBusyId(null)
      await load()
    }
  }

  // Never throws: the order is already paid, and nothing that goes wrong
  // with its receipt may undo that or break the page. A failure is written
  // onto the order (unless the Edge Function already did), so it shows the
  // red "manual receipt" warning until the receipt is retried or marked done.
  const runReceipt = async (orderId, options) => {
    setReceiptBusyId(orderId)
    setReceiptNotice(null)
    try {
      await issueReceipt(pin, orderId, options)
    } catch (err) {
      if (onPinError(err)) return
      const reason = err?.message || String(err)
      // 409: another attempt is issuing it right now - not a failure.
      if (err?.status !== 409 && !options?.redeliver) {
        await recordReceiptFailure(pin, orderId, reason).catch(() => {})
      }
      setReceiptNotice(
        new Error(
          isSumitBillingBlock(reason)
            ? SUMIT_BILLING_MESSAGE
            : options?.redeliver
              ? `שליחת הקבלה נכשלה: ${reason}`
              : err?.status === 409
                ? reason
                : `התשלום אושר ✓ אבל הקבלה לא הופקה אוטומטית - חובה לשלוח קבלה ידנית. הסיבה: ${reason}`
        )
      )
    } finally {
      setReceiptBusyId(null)
      await load()
    }
  }

  const markManual = async (orderId, manual) => {
    setReceiptBusyId(orderId)
    try {
      await setReceiptManual(pin, orderId, manual)
    } catch (err) {
      if (!onPinError(err)) setError(err)
    } finally {
      setReceiptBusyId(null)
      await load()
    }
  }

  const confirmCancel = async () => {
    await updateStatus(cancelTarget.id, 'cancelled')
    setCancelTarget(null)
  }

  const exportCsv = (orders = metrics.guestOrders, name = 'attendees') => {
    // One row per attendee on every order that wasn't cancelled. A group order's
    // price is split evenly, so each guest on a 280 quad shows 70.
    const rows = orders
      .filter((order) => order.payment_status !== 'cancelled')
      .flatMap((order) =>
        (order.tickets ?? []).map((ticket) => [
          ticket.attendee_name,
          localPhone(ticket.phone || order.buyer_phone),
          ticket.is_checked_in ? 'כן' : 'לא',
          ticket.is_checked_in ? formatDateTime(ticket.checked_in_at) : '',
          Number(order.total_amount) / (order.tickets_count || 1),
          order.is_manual
            ? 'הלפר'
            : `${TICKET_TYPES[order.ticket_type]?.label ?? order.ticket_type}${isPaidManually(order) ? ' (שולם ידנית)' : ''}`,
          STATUS_LABELS[order.payment_status],
          order.buyer_name,
          order.buyer_id_number ?? '',
          order.buyer_email ?? '',
          order.receipt?.document_number ?? (order.receipt?.status === 'manual' ? 'הופקה ידנית' : ''),
        ])
      )
    downloadCsv(
      `${name}-${new Date().toISOString().slice(0, 10)}.csv`,
      ['שם', 'טלפון', 'נכנס למסיבה', 'שעת כניסה', 'מחיר ששולם (₪)', 'סוג כרטיס', 'סטטוס תשלום', 'שם הרוכש',
        'ת"ז רוכש', 'אימייל רוכש', 'מספר קבלה'],
      rows
    )
  }

  return (
    <Sky>
      <div className="mx-auto max-w-4xl space-y-6 p-4 pb-16 sm:p-6">
        <BackButton to="/" />
        <div>
          <EventHeader compact />
        </div>

        <header className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal">
          <div>
            <h1 className="text-xl font-black">{data.config?.event_name ?? 'ניהול האירוע'}</h1>
            <div className="mt-1">
              <Badge tone={activeTier ? 'lime' : 'coral'}>
                {activeTier ? `סבב פעיל: ${activeTier.name}` : 'כל הכרטיסים נמכרו'}
              </Badge>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={load} aria-label="רענון" className="px-3">
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button variant="ghost" onClick={() => setShowWaitlist(true)}>
              <ClipboardList className="h-4 w-4" />
              רשימת המתנה ({data.waitlist.filter(isLiveEntry).length})
            </Button>
            <Button variant="ghost" onClick={() => setShowPace(true)}>
              <LineChart className="h-4 w-4" />
              קצב מכירות
            </Button>
            <Button variant="ghost" onClick={() => setShowTeam(!showTeam)} aria-expanded={showTeam}>
              <HardHat className="h-4 w-4" />
              צוות ({metrics.team.helpers + metrics.team.paidByHand})
            </Button>
            <Button variant="ghost" onClick={() => exportCsv()}>
              <Download className="h-4 w-4" />
              ייצוא CSV
            </Button>
            <Link
              to="/admin/photos"
              className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-white
                px-4 py-3 text-sm font-extrabold shadow-brutal-sm transition-all active:translate-x-[2px]
                active:translate-y-[2px] active:shadow-brutal-xs"
            >
              <Images className="h-4 w-4" />
              אלבום
            </Link>
            <Link
              to="/admin/expenses"
              className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-yellow
                px-4 py-3 text-sm font-extrabold shadow-brutal-sm transition-all active:translate-x-[2px]
                active:translate-y-[2px] active:shadow-brutal-xs"
            >
              <Receipt className="h-4 w-4" />
              הוצאות וקבלות
            </Link>
            <Button variant="ghost" onClick={onLock} aria-label="יציאה" className="px-3">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        <ErrorBanner error={receiptNotice} onDismiss={() => setReceiptNotice(null)} />

        <section className="grid gap-3 sm:grid-cols-3">
          <Metric
            tone="lime"
            icon={Ticket}
            label="כרטיסים שנמכרו באתר"
            value={metrics.sold}
            hint={
              data.config?.sales_paused && EVENT.pausedMode === 'soldout'
                ? 'כל הכרטיסים נמכרו - המכירה באתר סגורה'
                : data.config?.sales_paused
                ? 'המכירה באתר עצורה ידנית - מוצגת רשימת המתנה (אפשר עדיין להוסיף ידנית)'
                : data.config?.sales_cap != null && metrics.sold >= data.config.sales_cap
                ? `הגענו ל-${data.config.sales_cap}: המכירה באתר עצורה (אפשר עדיין להוסיף ידנית)`
                : !activeTier
                ? 'הזמנות ציבוריות פעילות · כל הכרטיסים נמכרו'
                : activeTier.capacity >= OPEN_ENDED_CAPACITY
                  ? `הזמנות ציבוריות פעילות · ${activeTier.name}${
                      activeTier.ends_at
                        ? ` עד ${new Date(activeTier.ends_at).toLocaleString('he-IL', {
                            timeZone: 'Asia/Jerusalem',
                            day: 'numeric',
                            month: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''
                    }`
                  : `הזמנות ציבוריות פעילות · עוד ${remainingInTier} ב${activeTier.name}`
            }
          />
          <Metric
            tone="yellow"
            icon={Banknote}
            label='סה"כ הכנסות מאושרות'
            value={formatMoney(metrics.paidRevenue)}
            hint={`${metrics.checkedIn} מתוך ${metrics.eligible} כבר נכנסו לאירוע`}
          />
          <Metric
            tone="coral"
            icon={Hourglass}
            label="ממתינים לאישור תשלום"
            value={metrics.pendingOrders.length}
            hint={`${formatMoney(metrics.pendingRevenue)} ממתינים לאישור`}
          />
          <Metric
            tone="lime"
            icon={Calculator}
            label="מחיר ממוצע לכרטיס"
            value={formatMoneyPrecise(metrics.averagePrice)}
            hint={`לפי ${metrics.paidPublicTickets} כרטיסים ששולמו באתר`}
          />
        </section>

        <PendingApprovals
          orders={metrics.pendingOrders}
          busyOrderId={busyOrderId}
          onApprove={(id) => updateStatus(id, 'paid')}
          onCancel={setCancelTarget}
        />

        <MarketAdmin pin={pin} version={data.orders} onPinError={onPinError} />

        <ManualEntry pin={pin} onCreated={load} onReceipt={runReceipt} onPinError={onPinError} />

        {showTeam && (
          <TeamSection
            team={metrics.team}
            guests={metrics.sold}
            onExport={() => exportCsv(metrics.teamOrders, 'team')}
            onClose={() => setShowTeam(false)}
          >
            <AllOrders
              title="הזמנות הצוות"
              orders={metrics.teamOrders}
              busyOrderId={busyOrderId}
              receiptBusyId={receiptBusyId}
              eventName={data.config?.event_name}
              onCancel={setCancelTarget}
              onReceipt={runReceipt}
              onMarkManual={markManual}
              onCredit={runCredit}
              onMarkCreditManual={markCreditManual}
            />
          </TeamSection>
        )}

        <AllOrders
          orders={metrics.guestOrders}
          busyOrderId={busyOrderId}
          receiptBusyId={receiptBusyId}
          eventName={data.config?.event_name}
          onCancel={setCancelTarget}
          onReceipt={runReceipt}
          onMarkManual={markManual}
          onCredit={runCredit}
          onMarkCreditManual={markCreditManual}
        />
      </div>

      {showPace && <SalesPace orders={metrics.guestOrders} onClose={() => setShowPace(false)} />}
      {showWaitlist && (
        <WaitlistPanel
          entries={data.waitlist}
          orders={data.orders}
          totalCap={data.config?.total_cap ?? null}
          soldCount={metrics.sold}
          pin={pin}
          onChanged={load}
          onReceipt={runReceipt}
          onPinError={onPinError}
          onClose={() => setShowWaitlist(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={cancelTarget?.payment_status === 'paid' ? 'האם לבטל הזמנה ששולמה?' : 'לבטל את ההזמנה?'}
        confirmLabel="כן, בטל הזמנה"
        busy={Boolean(cancelTarget) && busyOrderId === cancelTarget.id}
        onConfirm={confirmCancel}
        onCancel={() => setCancelTarget(null)}
      >
        {cancelTarget && (
          <>
            ההזמנה של <strong className="text-brand-black">{cancelTarget.buyer_name}</strong> (
            {cancelTarget.tickets_count} {cancelTarget.tickets_count === 1 ? 'כרטיס' : 'כרטיסים'},{' '}
            {formatMoney(cancelTarget.total_amount)}) תבוטל
            {cancelTarget.is_manual ? '.' : ' והמקומות יחזרו למכירה.'}
            {cancelTarget.payment_status === 'paid' && (
              <>
                <br />
                הכרטיסים יוסרו מרשימת הכניסה והספירה תתעדכן.
              </>
            )}
            <br />
            אי אפשר לשחזר הזמנה שבוטלה.
            {cancelTarget.payment_status === 'paid' && creditDueOnCancel(cancelTarget) && (
              <>
                <br />
                <span className="mt-3 block rounded-xl border-2 border-brand-black bg-brand-yellow p-3 text-brand-black">
                  <strong className="flex items-center gap-1.5">
                    <TriangleAlert className="h-4 w-4 shrink-0" />
                    שימו לב: הביטול יפיק אוטומטית קבלת זיכוי ב-SUMIT
                  </strong>
                  {cancelTarget.receipt.status === 'issued'
                    ? `הזיכוי יבטל את קבלה ${cancelTarget.receipt.document_number ?? ''}`
                    : 'אם הופקה קבלה ב-SUMIT, הזיכוי יבטל אותה'}
                  {cancelTarget.buyer_email ? ' וישלח לקונה במייל.' : '. אין לקונה מייל - שולחים לו בוואטסאפ.'}{' '}
                  את הכסף עצמו מחזירים בנפרד ב-PayBox.
                </span>
              </>
            )}
            {cancelTarget.payment_status === 'paid' && cancelTarget.receipt?.status === 'manual' && (
              <>
                <br />
                <strong className="text-brand-black">
                  הקבלה הופקה ידנית - את הזיכוי צריך להפיק ידנית ב-SUMIT.
                </strong>
              </>
            )}
          </>
        )}
      </ConfirmDialog>
    </Sky>
  )
}

function Metric({ icon: Icon, label, value, hint, tone }) {
  const tones = {
    lime: 'bg-brand-lime text-brand-black',
    yellow: 'bg-brand-yellow text-brand-black',
    coral: 'bg-brand-coral text-brand-white',
    white: 'bg-brand-white text-brand-black',
    black: 'bg-brand-black text-brand-white',
  }
  return (
    <div className={`rounded-3xl border-[3px] border-brand-black p-5 shadow-brutal ${tones[tone]}`}>
      <div className="flex items-center gap-2 text-sm font-extrabold">
        <Icon className="h-5 w-5" />
        {label}
      </div>
      <div className="mt-2 text-3xl font-black">{value}</div>
      {hint && <div className="mt-1 text-xs font-bold opacity-75">{hint}</div>}
    </div>
  )
}

function SectionTitle({ children }) {
  return <h2 className="text-lg font-black text-brand-white drop-shadow-[2px_2px_0_#000]">{children}</h2>
}

function PendingApprovals({ orders, busyOrderId, onApprove, onCancel }) {
  return (
    <section className="space-y-3">
      <SectionTitle>ממתינים לאישור תשלום ({orders.length})</SectionTitle>
      {orders.length === 0 ? (
        <Card className="text-center text-sm font-extrabold text-brand-black/60">
          אין הזמנות שממתינות לאישור.
        </Card>
      ) : (
        orders.map((order) => (
          <Card key={order.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-lg font-black">{order.buyer_name}</div>
              <div className="text-sm font-bold text-brand-black/60" dir="ltr">
                {order.buyer_phone}
              </div>
              <BuyerDetails order={order} />
              <div className="mt-1 text-xs font-bold text-brand-black/60">
                {TICKET_TYPES[order.ticket_type]?.label} · {order.tickets_count} כרטיסים ·{' '}
                {formatDateTime(order.created_at)}
                {order.tier_name && ` · ${order.tier_name}`}
              </div>
              <div className="mt-1 text-xs font-bold text-brand-black/70">
                משתתפים: {(order.tickets ?? []).map((ticket) => ticket.attendee_name).join(', ')}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-2xl font-black">{formatMoney(order.total_amount)}</div>
              <Button
                variant="success"
                busy={busyOrderId === order.id}
                onClick={() => onApprove(order.id)}
              >
                <BadgeCheck className="h-4 w-4" />
                אשר תשלום
              </Button>
              <Button
                variant="danger"
                busy={busyOrderId === order.id}
                onClick={() => onCancel(order)}
              >
                <XCircle className="h-4 w-4" />
                בטל הזמנה
              </Button>
            </div>
          </Card>
        ))
      )}
    </section>
  )
}

/** How a "שולם ידנית" order was paid, as /admin shows it. */
const PAYMENT_METHODS = { paybox: 'PayBox', bit: 'ביט', cash: 'מזומן', transfer: 'העברה בנקאית' }

/** Added from /admin and paid outside the site: counted, with money and a receipt. */
const isPaidManually = (order) => order.source === 'manual' && !order.is_manual

/** Helpers and orders entered by hand: the team. Off the door list and the counts; /admin shows them behind "צוות". */
const isTeamOrder = (order) => order.is_manual || order.source === 'manual'

function TeamSection({ team, guests, onExport, onClose, children }) {
  return (
    <section className="space-y-3 rounded-3xl border-[3px] border-brand-black bg-brand-cream p-4 shadow-brutal">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-black">צוות: הלפרים ומי שהוכנס ידנית</h2>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onExport} className="px-3 py-2">
            <Download className="h-4 w-4" />
            ייצוא CSV
          </Button>
          <Button variant="ghost" onClick={onClose} className="px-3 py-2">
            סגירה
          </Button>
        </div>
      </div>
      <p className="text-sm font-bold leading-relaxed">
        {team.helpers} הלפרים · {team.paidByHand} שולם ידנית ({formatMoney(team.revenue)}) · {team.checkedIn} סומנו
        כנכנסו
      </p>
      <p className="text-sm font-bold leading-relaxed">
        סה״כ על הגג: <strong>{guests + team.helpers + team.paidByHand}</strong> ({guests} אורחים מהאתר +{' '}
        {team.helpers + team.paidByHand} צוות)
      </p>
      <p className="text-xs font-bold text-brand-black/60">
        הצוות לא מופיע ברשימת הכניסה (/door) ולא בספירת הכרטיסים. הוספה ידנית חדשה תופיע כאן.
      </p>
      {children}
    </section>
  )
}

/**
 * Adding someone by hand, as one of two kinds:
 *  - הלפר: free, not counted in the 220, no receipt.
 *  - שולם ידנית: paid outside the site - counted, its amount counts, and a
 *    receipt is issued (emailed if there is an address).
 */
function ManualEntry({ pin, onCreated, onReceipt, onPinError }) {
  const [kind, setKind] = useState('helper')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('')
  const [email, setEmail] = useState('')
  const [idNumber, setIdNumber] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [guests, setGuests] = useState(['', '', ''])
  const [guestPhones, setGuestPhones] = useState(['', '', ''])
  const [ticketType, setTicketType] = useState('single')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const extraGuests = TICKET_TYPES[ticketType].count - 1

  const submit = async (event) => {
    event.preventDefault()
    setError(null)
    setDone(null)
    if (name.trim().length < 2) return setError('נא למלא שם מלא')
    if (!isValidPhone(phone)) return setError('נא למלא מספר טלפון תקין')
    const guestNames = guests.slice(0, extraGuests).map((guest) => guest.trim())
    if (guestNames.some((guest) => guest.length < 2)) return setError('נא למלא את שמות כל המשתתפים')
    const phones = guestPhones.slice(0, extraGuests).map((guestPhone) => guestPhone.trim())
    if (phones.some((guestPhone) => guestPhone && !isValidPhone(guestPhone))) {
      return setError('מספר טלפון של משתתף אינו תקין')
    }
    const paid = kind === 'paid'
    const sum = Number(amount)
    if (paid) {
      if (!(sum > 0)) return setError('נא למלא את הסכום ששולם')
      if (!method) return setError('נא לבחור איך שולם')
      if (email.trim() && !isValidEmail(email)) return setError('כתובת האימייל אינה תקינה')
      if (idNumber.trim() && !isValidIsraeliId(idNumber)) return setError('מספר תעודת הזהות אינו תקין - בדקו את הספרות')
    }

    setBusy(true)
    try {
      const who = extraGuests > 0 ? `${name} ועוד ${extraGuests} נוספו לרשימה` : `${name} נוסף/ה לרשימה`
      if (paid) {
        const order = await createPaidOrder({
          buyerName: name, buyerPhone: phone, ticketType, guestNames, guestPhones: phones,
          amount: sum, paymentMethod: method, buyerEmail: email.trim(), buyerIdNumber: idNumber.trim(), pin,
        })
        setDone(`${who} (שולם ${formatMoney(sum)}). ${email.trim() ? 'הקבלה נשלחת למייל.' : 'הקבלה מופקת (אין מייל - אפשר לשלוח אותה בוואטסאפ מהרשימה).'}`)
        setAmount('')
        setMethod('')
        setEmail('')
        setIdNumber('')
        // Never throws; a failure shows on the order with its retry button.
        await onReceipt(order.id)
      } else {
        await createOrder({ buyerName: name, buyerPhone: phone, ticketType, guestNames, guestPhones: phones, pin })
        setDone(who)
      }
      setName('')
      setPhone('')
      setGuests(['', '', ''])
      setGuestPhones(['', '', ''])
      setTicketType('single')
      await onCreated()
    } catch (err) {
      if (!onPinError(err)) setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-3">
      <SectionTitle>הוספה ידנית: הלפר או שולם ידנית</SectionTitle>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Field label="מה זה?">
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { key: 'helper', title: 'הלפר', hint: 'לא שילם · בצוות, לא ברשימת הכניסה · בלי קבלה' },
                { key: 'paid', title: 'שולם ידנית', hint: 'בצוות, לא ברשימת הכניסה · הכסף נספר · יוצאת קבלה' },
              ].map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={kind === option.key}
                  onClick={() => setKind(option.key)}
                  className={`rounded-2xl border-2 border-brand-black px-4 py-2.5 text-start shadow-brutal-xs transition-all
                    active:translate-x-[2px] active:translate-y-[2px] ${
                      kind === option.key ? (option.key === 'paid' ? 'bg-brand-lime' : 'bg-brand-yellow') : 'bg-brand-white'
                    }`}
                >
                  <div className="text-sm font-black">{option.title}</div>
                  <div className="text-xs font-bold text-brand-black/60">{option.hint}</div>
                </button>
              ))}
            </div>
          </Field>

          <ContactPicker
            onPick={({ name: pickedName, phone: pickedPhone }) => {
              if (pickedName) setName(pickedName)
              if (pickedPhone) setPhone(pickedPhone)
            }}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="שם מלא">
              <input
                className={inputClass}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="ישראל ישראלי"
              />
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

          <Field label="סוג כרטיס">
            <div className="flex flex-wrap gap-2">
              {TICKET_TYPE_LIST.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setTicketType(option.key)}
                  className={`rounded-2xl border-2 border-brand-black px-4 py-2.5 text-sm font-extrabold
                    shadow-brutal-xs transition-all active:translate-x-[2px] active:translate-y-[2px] ${
                      ticketType === option.key ? 'bg-brand-yellow' : 'bg-brand-white'
                    }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </Field>

          {extraGuests > 0 && (
            <div className="space-y-4">
              {Array.from({ length: extraGuests }, (_, index) => (
                <Field key={index} label={`משתתף ${index + 2}`}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className={inputClass}
                      value={guests[index]}
                      onChange={(event) => {
                        const next = [...guests]
                        next[index] = event.target.value
                        setGuests(next)
                      }}
                      placeholder="שם מלא"
                    />
                    <input
                      className={inputClass}
                      type="tel"
                      value={guestPhones[index]}
                      onChange={(event) => {
                        const next = [...guestPhones]
                        next[index] = event.target.value
                        setGuestPhones(next)
                      }}
                      placeholder="טלפון (לא חובה)"
                    />
                  </div>
                </Field>
              ))}
              <p className="text-xs font-bold text-brand-black/60">בלי טלפון? ישויך מספר הרוכש.</p>
            </div>
          )}

          {kind === 'paid' && (
            <div className="space-y-4 rounded-2xl border-2 border-dashed border-brand-black/40 p-3">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="כמה שולם (₪, סך הכול)">
                  <input
                    className={inputClass}
                    type="number"
                    inputMode="decimal"
                    min="1"
                    step="any"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder="100"
                  />
                </Field>
                <Field label="איך שולם">
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(PAYMENT_METHODS).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={method === key}
                        onClick={() => setMethod(key)}
                        className={`rounded-xl border-2 border-brand-black px-3 py-2 text-sm font-extrabold shadow-brutal-xs ${
                          method === key ? 'bg-brand-yellow' : 'bg-brand-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="אימייל לקבלה (מומלץ)">
                  <input
                    className={inputClass}
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                  />
                </Field>
                <Field label="ת״ז לקבלה (לא חובה)">
                  <input
                    className={inputClass}
                    inputMode="numeric"
                    dir="ltr"
                    value={idNumber}
                    onChange={(event) => setIdNumber(event.target.value)}
                  />
                </Field>
              </div>
            </div>
          )}

          <p className="text-xs font-bold text-brand-black/60">
            {kind === 'paid'
              ? `ייווצרו ${TICKET_TYPES[ticketType].count} כרטיסים בסטטוס "שולם", בצוות (מוצגים רק בכפתור "צוות", לא ברשימת הכניסה). הסכום ייכנס להכנסות, ותופק קבלה ב-SUMIT.`
              : `ייווצרו ${TICKET_TYPES[ticketType].count} כרטיסי הלפר ללא עלות, בצוות (מוצגים רק בכפתור "צוות", לא ברשימת הכניסה).`}
          </p>

          <ErrorBanner error={error} onDismiss={() => setError(null)} />
          {done && (
            <p className="rounded-2xl border-[3px] border-brand-black bg-brand-lime px-4 py-3 text-sm font-extrabold shadow-brutal-xs">
              {done}
            </p>
          )}

          <Button type="submit" busy={busy}>
            <UserPlus className="h-4 w-4" />
            הוסף לרשימה
          </Button>
        </form>
      </Card>
    </section>
  )
}

/**
 * The other attendees on a group order. The first ticket is the buyer's own;
 * a guest phone is shown only when it differs from the buyer's, since a blank
 * guest phone falls back to the buyer's number.
 */
function GuestPills({ tickets, buyerPhone }) {
  const guests = tickets.slice(1)
  if (guests.length === 0) return null
  return (
    <ul className="mt-1.5 flex max-w-xs flex-wrap gap-1">
      {guests.map((ticket) => (
        <li
          key={ticket.id}
          className="rounded-md border border-brand-black/30 bg-brand-yellow/60 px-1.5 py-0.5 text-xs font-bold leading-tight"
        >
          {ticket.attendee_name}
          {ticket.phone && ticket.phone !== buyerPhone && (
            <span className="ms-1 font-semibold text-brand-black/60" dir="ltr">
              {ticket.phone}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function AllOrders({
  title = 'כל ההזמנות', orders, busyOrderId, receiptBusyId, eventName, onCancel, onReceipt, onMarkManual, onCredit, onMarkCreditManual,
}) {
  const [onlyMissing, setOnlyMissing] = useState(false)
  // While its receipt / credit is being issued, an order is not "missing" one yet.
  const problemOf = (order) => (receiptBusyId === order.id ? null : receiptProblem(order) ?? creditProblem(order))
  const missing = orders.filter((order) => problemOf(order))
  const shown = onlyMissing ? missing : orders
  const filterClass = (active) =>
    `inline-flex items-center gap-1.5 rounded-2xl border-2 border-brand-black px-3 py-2 text-xs font-extrabold
      shadow-brutal-xs transition-all active:translate-x-[2px] active:translate-y-[2px] ${active}`
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>
          {title} ({orders.length})
        </SectionTitle>
        <div className="flex flex-wrap gap-2" role="group" aria-label="סינון הזמנות">
          <button
            type="button"
            aria-pressed={!onlyMissing}
            onClick={() => setOnlyMissing(false)}
            className={filterClass(onlyMissing ? 'bg-brand-white' : 'bg-brand-yellow')}
          >
            הכול
          </button>
          <button
            type="button"
            aria-pressed={onlyMissing}
            onClick={() => setOnlyMissing(true)}
            className={filterClass(
              onlyMissing ? 'bg-[#E11D2E] text-brand-white' : missing.length ? 'bg-brand-white text-[#B00020]' : 'bg-brand-white'
            )}
          >
            <TriangleAlert className="h-4 w-4" />
            חסרה קבלה / זיכוי ({missing.length})
          </button>
        </div>
      </div>
      {onlyMissing && missing.length === 0 && (
        <Card className="text-center text-sm font-extrabold text-brand-black/60">
          אין הזמנות שחסרה להן קבלה או זיכוי 🎉
        </Card>
      )}
      <Card className={`overflow-x-auto p-0 ${onlyMissing && missing.length === 0 ? 'hidden' : ''}`}>
        <table className="w-full text-right text-sm">
          <thead className="border-b-[3px] border-brand-black bg-brand-yellow text-xs font-black">
            <tr>
              <th className="p-3">שם</th>
              <th className="p-3">טלפון</th>
              <th className="p-3">כרטיס</th>
              <th className="p-3">סכום</th>
              <th className="p-3">סטטוס</th>
              <th className="p-3">קבלה</th>
              <th className="p-3">נכנסו</th>
              <th className="p-3" aria-label="פעולות" />
            </tr>
          </thead>
          <tbody>
            {shown.map((order) => {
              const tickets = order.tickets ?? []
              const chatUrl = whatsappUrl(order.buyer_phone)
              return (
                <tr key={order.id} className="border-b-2 border-brand-black/15 last:border-0">
                  <td className="p-3 font-extrabold">
                    {chatUrl ? (
                      <a
                        href={chatUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="פתח צ׳אט בוואטסאפ"
                        className="inline-flex items-center gap-1.5 underline decoration-2 underline-offset-4 hover:text-[#128C7E]"
                      >
                        <MessageCircle className="h-4 w-4 shrink-0 text-[#25D366]" />
                        {order.buyer_name}
                      </a>
                    ) : (
                      order.buyer_name
                    )}
                    {order.is_manual && (
                      <Badge tone="black" className="ms-2 whitespace-nowrap px-2 py-0.5">
                        הלפר
                      </Badge>
                    )}
                    {isPaidManually(order) && (
                      <Badge tone="yellow" className="ms-2 whitespace-nowrap px-2 py-0.5">
                        שולם ידנית{PAYMENT_METHODS[order.payment_method] ? ` · ${PAYMENT_METHODS[order.payment_method]}` : ''}
                      </Badge>
                    )}
                    <ManualReceiptAlert
                      problem={problemOf(order)}
                      label={order.payment_status === 'cancelled' ? CREDIT_ALERT : undefined}
                    />
                    <GuestPills tickets={tickets} buyerPhone={order.buyer_phone} />
                  </td>
                  <td className="p-3 font-bold text-brand-black/60" dir="ltr">
                    {chatUrl ? (
                      <a href={chatUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {order.buyer_phone}
                      </a>
                    ) : (
                      order.buyer_phone
                    )}
                    <BuyerDetails order={order} />
                  </td>
                  <td className="p-3 font-bold text-brand-black/70">
                    {TICKET_TYPES[order.ticket_type]?.short ?? order.ticket_type} ({order.tickets_count})
                  </td>
                  <td className="p-3 font-black">{formatMoney(order.total_amount)}</td>
                  <td className="p-3">
                    <StatusPill status={order.payment_status} />
                  </td>
                  <td className="p-3">
                    {order.payment_status === 'cancelled' ? (
                      <CreditCell
                        order={order}
                        eventName={eventName}
                        busy={receiptBusyId === order.id}
                        onRun={(options) => onCredit(order.id, options)}
                        onMarkManual={(manual) => onMarkCreditManual(order.id, manual)}
                      />
                    ) : (
                      <ReceiptCell
                        order={order}
                        eventName={eventName}
                        busy={receiptBusyId === order.id}
                        onRun={(options) => onReceipt(order.id, options)}
                        onMarkManual={(manual) => onMarkManual(order.id, manual)}
                      />
                    )}
                  </td>
                  <td className="p-3 font-bold text-brand-black/70" dir="ltr">
                    {tickets.filter((ticket) => ticket.is_checked_in).length} / {tickets.length}
                  </td>
                  <td className="p-3">
                    {order.payment_status === 'paid' && (
                      <Button
                        variant="danger"
                        busy={busyOrderId === order.id}
                        onClick={() => onCancel(order)}
                        className="whitespace-nowrap px-3 py-2 text-xs"
                      >
                        <XCircle className="h-4 w-4" />
                        בטל הזמנה
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
    </section>
  )
}

/** ID number and email under the phone; older orders have neither. */
function BuyerDetails({ order }) {
  if (!order.buyer_id_number && !order.buyer_email) return null
  return (
    <div className="mt-0.5 space-y-0.5 text-xs font-bold text-brand-black/60">
      {order.buyer_id_number && <div className="whitespace-nowrap">ת״ז {order.buyer_id_number}</div>}
      {order.buyer_email && (
        <div className="truncate" dir="ltr">
          {order.buyer_email}
        </div>
      )}
    </div>
  )
}

// email is how receipts go out; whatsapp / sms only appear on receipts from before that.
const DELIVERY_LABELS = { email: 'מייל', whatsapp: 'וואטסאפ', sms: 'SMS' }

/**
 * The SUMIT receipt of a paid public order: its number and PDF link, how it
 * reached the buyer, a WhatsApp chat with the link typed in, and a retry for
 * whichever step failed. Retrying never issues a second receipt - the Edge
 * Function only re-sends one that exists.
 */
function ReceiptCell({ order, eventName, busy, onRun, onMarkManual }) {
  if (!needsReceipt(order)) {
    return <span className="text-brand-black/40">—</span>
  }
  const receipt = order.receipt
  const small = 'whitespace-nowrap px-3 py-1.5 text-xs'
  const problem = receiptProblem(order)

  if (busy && (!receipt || problem)) {
    return <Badge tone="yellow">בהפקה…</Badge>
  }

  if (problem) {
    return (
      <div className="space-y-1.5">
        <ManualReceiptAlert problem={problem} />
        <div className="flex flex-wrap gap-1.5">
          <Button variant="warning" busy={busy} onClick={() => onRun()} className={small}>
            <FileText className="h-4 w-4" />
            {receipt ? 'נסה שוב' : 'הפק קבלה'}
          </Button>
          <Button variant="ghost" busy={busy} onClick={() => onMarkManual(true)} className={small}>
            <CheckCircle2 className="h-4 w-4" />
            סמן שהופקה ידנית
          </Button>
        </div>
      </div>
    )
  }
  if (receipt.status === 'issuing') {
    return <Badge tone="yellow">בהפקה…</Badge>
  }
  if (receipt.status === 'manual') {
    return (
      <div className="space-y-1.5 text-xs font-bold">
        <Badge tone="lime" className="px-2 py-0.5">
          <CheckCircle2 className="h-3.5 w-3.5" />
          הופקה ידנית
        </Badge>
        {receipt.manual_at && <div className="text-brand-black/50">{formatDateTime(receipt.manual_at)}</div>}
        <button
          type="button"
          disabled={busy}
          onClick={() => onMarkManual(false)}
          className="inline-flex items-center gap-1 text-brand-black/60 underline underline-offset-2 disabled:opacity-50"
        >
          <Undo2 className="h-3.5 w-3.5" />
          בטל סימון
        </button>
      </div>
    )
  }

  const firstName = order.buyer_name.trim().split(/\s+/)[0]
  const chatUrl = receipt.download_url
    ? whatsappUrl(
        order.buyer_phone,
        `היי ${firstName}, תודה שקנית כרטיס ל-${eventName ?? 'PLAYGROUND'}! הקבלה שלך` +
          `${receipt.document_number ? ` מס' ${receipt.document_number}` : ''}: ${receipt.download_url}`
      )
    : null

  return (
    <div className="space-y-1.5 text-xs font-bold">
      {receipt.download_url ? (
        <a
          href={receipt.download_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-black underline decoration-2 underline-offset-4"
        >
          <FileText className="h-4 w-4" />
          קבלה {receipt.document_number ?? ''}
        </a>
      ) : (
        <span className="font-black">קבלה {receipt.document_number ?? ''}</span>
      )}

      <div className="flex flex-wrap items-center gap-1">
        {receipt.delivery_status === 'sent' && (
          <Badge tone="lime" className="px-2 py-0.5">
            נשלחה ב{DELIVERY_LABELS[receipt.delivery_channel] ?? receipt.delivery_channel}
          </Badge>
        )}
        {receipt.delivery_status === 'failed' && (
          <Badge tone="coral" className="px-2 py-0.5">
            <span title={receipt.delivery_error ?? ''}>השליחה נכשלה</span>
          </Badge>
        )}
        {receipt.delivery_status === 'pending' && (
          <Badge tone="yellow" className="px-2 py-0.5">
            טרם נשלחה
          </Badge>
        )}
        {receipt.delivery_status === 'manual' && (
          <Badge tone="yellow" className="px-2 py-0.5">
            אין מייל - לשלוח בוואטסאפ
          </Badge>
        )}
        {receipt.email_status === 'queued' && receipt.delivery_channel !== 'email' && (
          <Badge tone="white" className="px-2 py-0.5">
            <Mail className="h-3.5 w-3.5" />
            מייל
          </Badge>
        )}
      </div>
      {receipt.delivery_status === 'failed' && receipt.delivery_error && (
        <div className="max-w-[14rem] text-brand-coral">{receipt.delivery_error}</div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {chatUrl && (
          <a
            href={chatUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border-2 border-brand-black bg-brand-whatsapp px-2.5 py-1
              shadow-brutal-xs"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            שליחה בוואטסאפ
          </a>
        )}
        {(receipt.delivery_status === 'failed' || receipt.delivery_status === 'pending') && order.buyer_email && (
          <Button variant="warning" busy={busy} onClick={() => onRun({ redeliver: true })} className={small}>
            <Send className="h-3.5 w-3.5" />
            שלח שוב במייל
          </Button>
        )}
      </div>
    </div>
  )
}

/** A paid public order - the only kind that gets a receipt. */
const needsReceipt = (order) =>
  order.payment_status === 'paid' && !order.is_manual && Number(order.total_amount) > 0

/** An attempt still "issuing" after this long died without telling anyone. */
const STALE_ISSUING_MS = 5 * 60 * 1000

/**
 * Why a paid order still has no receipt, or null when it has one (issued
 * automatically or marked as issued by hand) or one is being issued now.
 */
function receiptProblem(order) {
  if (!needsReceipt(order)) return null
  const receipt = order.receipt
  if (!receipt) return 'עדיין לא הופקה קבלה להזמנה הזו'
  if (receipt.status === 'failed') return receipt.error || 'שגיאה לא ידועה'
  if (receipt.status === 'issuing' && Date.now() - new Date(receipt.claimed_at).getTime() > STALE_ISSUING_MS) {
    return 'ההפקה נתקעה - לא התקבלה תשובה משרת הקבלות'
  }
  return null
}

/**
 * Cancelling this paid order should credit its receipt: one was issued, or
 * an attempt failed / got stuck and may have reached SUMIT. Same rule as
 * set_order_status() in the database.
 */
const creditDueOnCancel = (order) =>
  !order.is_manual && ['issued', 'failed', 'issuing'].includes(order.receipt?.status)

const CREDIT_ALERT = 'חובה להפיק זיכוי ידני (שגיאה בהפקת זיכוי)'

/**
 * Why a cancelled order's credit receipt is still missing, or null. Orders
 * cancelled before credits were automatic have no credit_status and are
 * left alone - those are credited by hand.
 */
function creditProblem(order) {
  if (order.payment_status !== 'cancelled') return null
  const receipt = order.receipt
  if (!receipt?.credit_status) return null
  if (receipt.credit_status === 'failed') return receipt.credit_error || 'שגיאה לא ידועה'
  if (receipt.credit_status === 'pending') return 'הזיכוי עדיין לא הופק'
  if (
    receipt.credit_status === 'issuing' &&
    Date.now() - new Date(receipt.credit_claimed_at).getTime() > STALE_ISSUING_MS
  ) {
    return 'ההפקה נתקעה - לא התקבלה תשובה משרת הקבלות'
  }
  return null
}

/**
 * A cancelled order's receipt column: the original receipt and its credit
 * receipt (קבלת זיכוי) - number, PDF link, how it reached the buyer, a
 * WhatsApp chat with the link typed in, and a retry. Retrying never credits
 * twice.
 */
function CreditCell({ order, eventName, busy, onRun, onMarkManual }) {
  const receipt = order.receipt
  if (!receipt || order.is_manual) return <span className="text-brand-black/40">—</span>
  const small = 'whitespace-nowrap px-3 py-1.5 text-xs'
  const problem = creditProblem(order)
  const original = receipt.document_number ? (
    <div className="text-brand-black/50 line-through">קבלה {receipt.document_number}</div>
  ) : null

  // Cancelled before credits were automatic, or the receipt was made by hand.
  if (!receipt.credit_status) {
    if (receipt.status !== 'issued' && receipt.status !== 'manual') return <span className="text-brand-black/40">—</span>
    return (
      <div className="space-y-1 text-xs font-bold">
        {original}
        <div className="text-brand-black/60">זיכוי ידני ב-SUMIT</div>
      </div>
    )
  }
  if (busy && (problem || receipt.credit_status !== 'issued')) {
    return <Badge tone="yellow">זיכוי בהפקה…</Badge>
  }
  if (problem) {
    return (
      <div className="space-y-1.5 text-xs font-bold">
        {original}
        <ManualReceiptAlert problem={problem} label={CREDIT_ALERT} />
        <div className="flex flex-wrap gap-1.5">
          <Button variant="warning" busy={busy} onClick={() => onRun()} className={small}>
            <FileText className="h-4 w-4" />
            {receipt.credit_status === 'pending' ? 'הפק זיכוי' : 'נסה שוב'}
          </Button>
          <Button variant="ghost" busy={busy} onClick={() => onMarkManual(true)} className={small}>
            <CheckCircle2 className="h-4 w-4" />
            סמן שהופק ידנית
          </Button>
        </div>
      </div>
    )
  }
  if (receipt.credit_status === 'issuing') return <Badge tone="yellow">זיכוי בהפקה…</Badge>
  if (receipt.credit_status === 'none') {
    return <div className="text-xs font-bold text-brand-black/50">לא הופקה קבלה - אין צורך בזיכוי</div>
  }
  if (receipt.credit_status === 'manual') {
    return (
      <div className="space-y-1.5 text-xs font-bold">
        {original}
        <Badge tone="lime" className="px-2 py-0.5">
          <CheckCircle2 className="h-3.5 w-3.5" />
          זיכוי הופק ידנית
        </Badge>
        <button
          type="button"
          disabled={busy}
          onClick={() => onMarkManual(false)}
          className="flex items-center gap-1 text-brand-black/60 underline underline-offset-2 disabled:opacity-50"
        >
          <Undo2 className="h-3.5 w-3.5" />
          בטל סימון
        </button>
      </div>
    )
  }

  const firstName = order.buyer_name.trim().split(/\s+/)[0]
  const chatUrl = receipt.credit_download_url
    ? whatsappUrl(
        order.buyer_phone,
        `היי ${firstName}, ההזמנה שלך ל-${eventName ?? 'PLAYGROUND'} בוטלה. קבלת הזיכוי` +
          `${receipt.credit_document_number ? ` מס' ${receipt.credit_document_number}` : ''}: ${receipt.credit_download_url}`
      )
    : null
  const label = `זיכוי ${receipt.credit_document_number ?? ''}`

  return (
    <div className="space-y-1.5 text-xs font-bold">
      {original}
      {receipt.credit_download_url ? (
        <a
          href={receipt.credit_download_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-black underline decoration-2 underline-offset-4"
        >
          <FileText className="h-4 w-4" />
          {label}
        </a>
      ) : (
        <span className="font-black">{label}</span>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {receipt.credit_delivery_status === 'sent' && (
          <Badge tone="lime" className="px-2 py-0.5">
            נשלח במייל
          </Badge>
        )}
        {receipt.credit_delivery_status === 'failed' && (
          <Badge tone="coral" className="px-2 py-0.5">
            <span title={receipt.credit_delivery_error ?? ''}>השליחה נכשלה</span>
          </Badge>
        )}
        {receipt.credit_delivery_status === 'manual' && (
          <Badge tone="yellow" className="px-2 py-0.5">
            אין מייל - לשלוח בוואטסאפ
          </Badge>
        )}
      </div>
      {receipt.credit_delivery_status === 'failed' && receipt.credit_delivery_error && (
        <div className="max-w-[14rem] text-brand-coral">{receipt.credit_delivery_error}</div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {chatUrl && (
          <a
            href={chatUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border-2 border-brand-black bg-brand-whatsapp px-2.5 py-1
              shadow-brutal-xs"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            שליחה בוואטסאפ
          </a>
        )}
        {receipt.credit_delivery_status !== 'sent' && receipt.credit_delivery_status !== 'manual' && order.buyer_email && (
          <Button variant="warning" busy={busy} onClick={() => onRun({ redeliver: true })} className={small}>
            <Send className="h-3.5 w-3.5" />
            שלח שוב במייל
          </Button>
        )}
      </div>
    </div>
  )
}

/** The red "send a receipt by hand" warning, with the technical reason one tap away. */
/** SUMIT stopped API access because the account's billing credit (אובליגו) ran out. */
const isSumitBillingBlock = (reason) => /ActionsBilling|obligo/i.test(reason ?? '')
const SUMIT_BILLING_MESSAGE =
  'SUMIT חסם את הפקת הקבלות: חשבון ה-SUMIT הגיע למסגרת החיוב (אובליגו). ' +
  'מסדירים את התשלום ב-SUMIT (חיוב / מנוי) ואז לוחצים "נסה שוב". זו לא תקלה באתר.'

function ManualReceiptAlert({ problem, label = 'חובה לשלוח קבלה ידנית (שגיאה בהפקת קבלה)' }) {
  if (!problem) return null
  if (isSumitBillingBlock(problem)) {
    label = 'SUMIT חסם - צריך להסדיר תשלום ב-SUMIT'
    problem = SUMIT_BILLING_MESSAGE
  }
  return (
    <details className="mt-1.5 max-w-[16rem] text-start">
      <summary
        title={problem}
        className="inline-flex cursor-pointer list-none items-start gap-1 rounded-lg border-2 border-brand-black bg-[#E11D2E]
          px-2 py-1 text-xs font-black leading-snug text-brand-white shadow-brutal-xs [&::-webkit-details-marker]:hidden"
      >
        <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
        {label}
      </summary>
      <div className="mt-1 rounded-lg border border-brand-black/30 bg-brand-white px-2 py-1 text-[0.7rem] font-bold text-brand-black/70">
        {problem}
      </div>
    </details>
  )
}
