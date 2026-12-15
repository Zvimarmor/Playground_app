import { useEffect, useMemo, useRef, useState } from 'react'
import { LineChart, Table2, X } from 'lucide-react'

/**
 * "קצב מכירות" on /admin: tickets sold so far, day by day before the party,
 * against the 23.10 party at the same point. Built from the orders /admin
 * already holds, so it moves with every new order.
 */

// When the party starts; "days before" counts back from here.
const EVENT_START = Date.parse('2026-12-31T21:30:00+02:00')
const DAY = 864e5
const MAX_DAYS = 31

// The 23.10 party: public tickets sold (cancelled and staff left out) with at
// least d days still to go, for d = 31 down to 0. Counts only, from the order
// export of that party.
const PREV_NAME = '23.10'
const PREV_BY_DAYS_LEFT = [
  0, 0, 0, 0, 0, 2, 10, 16, 16, 16, 18, 18, 23, 27, 33, 34, 41, 47, 49, 58, 65, 72, 73, 73, 78, 80, 85, 91, 103, 119,
  149, 159,
]
const prevAt = (daysLeft) => PREV_BY_DAYS_LEFT[MAX_DAYS - daysLeft]

// Validated as a pair on white (scripts/validate_palette.js): sky = this
// party, coral = the previous one, which is also dashed.
const NOW_COLOR = 'var(--color-brand-sky)'
const PREV_COLOR = 'var(--color-brand-coral)'

// Tickets the rounds advertise. Only a milestone: the forecast is never capped at it.
const TARGET = 220

// The forecast needs some 23.10 sales to compare against first.
const MIN_PREV_FOR_FORECAST = 10

/**
 * How many tickets NYE ends with, from the 23.10 curve ("pickup" forecasting):
 * from here to the party NYE sells what 23.10 sold over the same days, times
 * k. Additive pickup (k = 1) assumes the same late demand as 23.10;
 * multiplicative (k = NYE/23.10 so far) assumes NYE keeps its lead in the same
 * proportion, which overshoots when NYE buyers simply buy earlier. The
 * forecast uses their geometric middle, k = sqrt(ratio); the range runs from
 * additive (low) to the same distance above. It narrows as the party nears.
 */
function forecastFrom(total, daysLeftNow, prevNow) {
  if (prevNow < MIN_PREV_FOR_FORECAST || daysLeftNow <= 0) return null
  const ratio = total / prevNow
  const k = Math.sqrt(ratio)
  const at = (d, factor) => total + factor * (prevAt(d) - prevNow)
  const days = []
  for (let d = Math.floor(daysLeftNow); d >= 0; d--) days.push(d)
  const points = [daysLeftNow, ...days.filter((d) => d < daysLeftNow)].map((d) => ({
    d,
    value: d === daysLeftNow ? total : at(d, k),
    low: d === daysLeftNow ? total : at(d, 1),
    high: d === daysLeftNow ? total : at(d, 2 * k - 1),
  }))
  const end = points[points.length - 1]
  return {
    points,
    // Days left when each curve reaches TARGET (null = not before the party).
    target: {
      expected: crossing(points, 'value'),
      earliest: crossing(points, 'high'),
      latest: crossing(points, 'low'),
    },
    ratio,
    final: Math.round(end.value),
    low: Math.round(end.low),
    high: Math.round(end.high),
  }
}

const dayLabel = (daysLeft) =>
  new Date(EVENT_START - daysLeft * DAY).toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'numeric',
  })

export default function SalesPace({ orders, onClose }) {
  const [now, setNow] = useState(Date.now())
  const [showTable, setShowTable] = useState(false)

  // The page re-renders on every order change; keep the effect from restarting.
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    const onKey = (event) => event.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const pace = useMemo(() => {
    const sales = orders
      .filter((order) => order.payment_status !== 'cancelled' && !order.is_manual)
      .map((order) => ({
        at: Date.parse(order.created_at),
        n: Number(order.tickets_count) || 0,
      }))
    const soldBy = (time) => sales.reduce((sum, sale) => (sale.at <= time ? sum + sale.n : sum), 0)
    const daysLeftNow = Math.max(0, (EVENT_START - now) / DAY)
    const total = soldBy(now)
    // One point per day boundary that has passed, then "now" between them.
    const points = []
    for (let d = MAX_DAYS; d >= Math.ceil(daysLeftNow); d--) points.push({ d, value: soldBy(EVENT_START - d * DAY) })
    if (daysLeftNow % 1 !== 0) points.push({ d: daysLeftNow, value: total, now: true })
    const startOfToday = new Date(now).setHours(0, 0, 0, 0)
    const prevNow = interpolatePrev(daysLeftNow)
    return {
      points,
      forecast: forecastFrom(total, daysLeftNow, prevNow),
      total,
      daysLeftNow,
      prevNow,
      today: total - soldBy(startOfToday),
      week: total - soldBy(now - 7 * DAY),
      prevWeek: Math.round(prevNow - interpolatePrev(Math.min(MAX_DAYS, daysLeftNow + 7))),
    }
  }, [orders, now])

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-brand-black/60 p-3 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sales-pace-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full min-w-0 max-w-3xl space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="sales-pace-title" className="flex items-center gap-2 text-2xl font-black">
              <LineChart className="h-6 w-6" />
              קצב מכירות
            </h2>
            <p className="text-xs font-bold text-brand-black/60">
              כרטיסים ציבוריים (בלי הלפרים ובלי ביטולים) לפי ימים לפני המסיבה · מתעדכן עם כל הזמנה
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

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="נמכרו עד עכשיו" value={pace.total} />
          <Stat label={`${PREV_NAME} באותה נקודה`} value={Math.round(pace.prevNow)} />
          <Stat label="היום" value={pace.today} />
          <Stat label="7 ימים אחרונים" value={pace.week} hint={`${pace.prevWeek} במסיבה הקודמת`} />
          {pace.forecast && (
            <Stat
              label="תחזית לסיום"
              value={`כ-${pace.forecast.final}`}
              hint={`בין ${pace.forecast.low} ל-${pace.forecast.high}`}
              className="col-span-2 bg-brand-lime/50 sm:col-span-1"
            />
          )}
        </div>

        {pace.total >= TARGET ? (
          <TargetNote>עברנו את ה-{TARGET} כרטיסים 🎉</TargetNote>
        ) : (
          pace.forecast && (
            <TargetNote>
              {pace.forecast.target.expected == null ? (
                <>לפי התחזית לא נגיע ל-{TARGET} כרטיסים עד המסיבה.</>
              ) : (
                <>
                  לפי התחזית נגיע ל-{TARGET} כרטיסים בערך ב-<strong>{dayLabel(pace.forecast.target.expected)}</strong>{' '}
                  (מוקדם: {dayLabel(pace.forecast.target.earliest)}, מאוחר:{' '}
                  {pace.forecast.target.latest == null ? 'לא לפני המסיבה' : dayLabel(pace.forecast.target.latest)})
                </>
              )}
            </TargetNote>
          )
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Legend forecast={!!pace.forecast} />
          <button
            type="button"
            aria-pressed={showTable}
            onClick={() => setShowTable((shown) => !shown)}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black px-2.5 py-1 text-xs font-extrabold
              shadow-brutal-xs"
          >
            {showTable ? <LineChart className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
            {showTable ? 'גרף' : 'טבלה'}
          </button>
        </div>

        {showTable ? (
          <PaceTable points={pace.points} forecast={pace.forecast} />
        ) : (
          <PaceChart points={pace.points} forecast={pace.forecast} />
        )}

        <p className="text-xs font-bold text-brand-black/50">
          {Math.floor(pace.daysLeftNow)} ימים למסיבה. ב-{PREV_NAME} נמכרו בסך הכול 159 כרטיסים, חצי מהם בשבוע האחרון.
        </p>
        {pace.forecast && (
          <p className="text-xs font-bold text-brand-black/50">
            איך מחושבת התחזית: מעכשיו ועד המסיבה מניחים שנמכור כמו ב-{PREV_NAME} באותם ימים, כפול מקדם. כרגע אנחנו פי{' '}
            {pace.forecast.ratio.toFixed(1)} מ-{PREV_NAME}, אבל חלק מזה כי קונים לסילבסטר מוקדם יותר, אז המקדם הוא באמצע
            (שורש: פי {Math.sqrt(pace.forecast.ratio).toFixed(1)}). הקצה התחתון של הטווח = בדיוק כמו {PREV_NAME} מעכשיו.
            התחזית מתעדכנת עם כל הזמנה ומתחדדת ככל שהמסיבה מתקרבת.
          </p>
        )}
      </div>
    </div>
  )
}

/** Days left when `key` of the forecast first reaches TARGET, between its day points. */
function crossing(points, key) {
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    if (b[key] >= TARGET && a[key] < TARGET) return a.d - ((TARGET - a[key]) / (b[key] - a[key])) * (a.d - b.d)
  }
  return null
}

/** The 23.10 count at a fractional number of days left, between its day points. */
function interpolatePrev(daysLeft) {
  const d = Math.min(MAX_DAYS, Math.max(0, daysLeft))
  const hi = Math.ceil(d)
  const lo = Math.floor(d)
  if (hi === lo) return prevAt(d)
  // More days left = earlier = fewer sold.
  return prevAt(hi) + (prevAt(lo) - prevAt(hi)) * (hi - d)
}

function TargetNote({ children }) {
  return (
    <p className="rounded-2xl border-2 border-dashed border-brand-black/40 px-3 py-2 text-sm font-bold">
      🎯 {children}
    </p>
  )
}

function Stat({ label, value, hint, className = 'bg-brand-cream' }) {
  return (
    <div className={`rounded-2xl border-2 border-brand-black px-3 py-2 ${className}`}>
      <div className="text-[0.7rem] font-extrabold text-brand-black/70">{label}</div>
      <div className="text-2xl font-black">{value}</div>
      {hint && <div className="text-[0.7rem] font-bold text-brand-black/60">{hint}</div>}
    </div>
  )
}

function Legend({ forecast }) {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs font-extrabold">
      <span className="inline-flex items-center gap-1.5">
        <svg width="20" height="6" aria-hidden="true">
          <line x1="0" y1="3" x2="20" y2="3" stroke={NOW_COLOR} strokeWidth="3" strokeLinecap="round" />
        </svg>
        NYE
      </span>
      <span className="inline-flex items-center gap-1.5">
        <svg width="20" height="6" aria-hidden="true">
          <line x1="0" y1="3" x2="20" y2="3" stroke={PREV_COLOR} strokeWidth="2" strokeDasharray="4 3" />
        </svg>
        המסיבה הקודמת ({PREV_NAME})
      </span>
      {forecast && (
        <span className="inline-flex items-center gap-1.5">
          <svg width="20" height="10" aria-hidden="true">
            <rect x="0" y="0" width="20" height="10" rx="2" fill={NOW_COLOR} fillOpacity="0.15" />
            <line
              x1="1"
              y1="5"
              x2="19"
              y2="5"
              stroke={NOW_COLOR}
              strokeWidth="2.5"
              strokeDasharray="0.1 4"
              strokeLinecap="round"
            />
          </svg>
          תחזית NYE וטווח
        </span>
      )}
    </div>
  )
}

const HEIGHT = 280
const PAD = { top: 16, right: 44, bottom: 30, left: 36 }

function PaceChart({ points, forecast }) {
  const boxRef = useRef(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null)

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.floor(entry.contentRect.width))))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const last = points[points.length - 1]
  const { max: yMax, ticks: yTicks } = niceAxis(
    Math.max(PREV_BY_DAYS_LEFT[MAX_DAYS], last?.value ?? 0, forecast?.high ?? 0, TARGET),
  )
  const innerW = width - PAD.left - PAD.right
  const innerH = HEIGHT - PAD.top - PAD.bottom
  // Time runs left to right: 31 days before on the left, the party on the right.
  const x = (d) => PAD.left + ((MAX_DAYS - d) / MAX_DAYS) * innerW
  const y = (v) => PAD.top + innerH - (v / yMax) * innerH
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.value).toFixed(1)}`).join('')
  const prevPoints = PREV_BY_DAYS_LEFT.map((value, i) => ({
    d: MAX_DAYS - i,
    value,
  }))
  const xTicks = width < 480 ? [28, 21, 14, 7, 0] : [31, 28, 21, 14, 7, 0]

  const onMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - rect.left) / rect.width) * width
    const d = Math.round(MAX_DAYS - ((px - PAD.left) / innerW) * MAX_DAYS)
    setHover(Math.min(MAX_DAYS, Math.max(0, d)))
  }
  const hoverNye = hover == null ? null : points.find((p) => p.d === hover && !p.now)
  const hoverForecast = hover == null || hoverNye ? null : forecast?.points.find((p) => p.d === hover)
  const band = forecast
    ? `${forecast.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.high).toFixed(1)}`).join('')}${[
        ...forecast.points,
      ]
        .reverse()
        .map((p) => `L${x(p.d).toFixed(1)},${y(p.low).toFixed(1)}`)
        .join('')}Z`
    : null

  if (!width) return <div ref={boxRef} className="w-full" style={{ height: HEIGHT }} />

  return (
    <div ref={boxRef} className="relative w-full" dir="ltr">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`גרף מצטבר: עד עכשיו ${last?.value ?? 0} כרטיסים, במסיבה הקודמת ${PREV_BY_DAYS_LEFT[MAX_DAYS]} בסך הכול`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        className="block touch-none select-none"
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} stroke="#000" strokeOpacity="0.08" />
            <text
              x={PAD.left - 6}
              y={y(tick)}
              dy="0.32em"
              textAnchor="end"
              className="fill-brand-black/50 text-[10px] font-bold"
            >
              {tick}
            </text>
          </g>
        ))}
        {xTicks.map((d) => (
          <text
            key={d}
            x={x(d)}
            y={HEIGHT - 10}
            textAnchor="middle"
            direction="rtl"
            className="fill-brand-black/50 text-[10px] font-bold"
          >
            {d === 0 ? 'המסיבה' : `${d} ימים`}
          </text>
        ))}

        {forecast && (
          <>
            <path d={band} fill={NOW_COLOR} fillOpacity="0.12" />
            <path
              d={path(forecast.points)}
              fill="none"
              stroke={NOW_COLOR}
              strokeWidth="3"
              strokeDasharray="0.1 6"
              strokeLinecap="round"
            />
          </>
        )}
        <path d={path(prevPoints)} fill="none" stroke={PREV_COLOR} strokeWidth="2" strokeDasharray="5 4" />
        <path
          d={path(points)}
          fill="none"
          stroke={NOW_COLOR}
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* The advertised 220: a milestone line, and where the forecast crosses it. */}
        <line
          x1={PAD.left}
          x2={width - PAD.right}
          y1={y(TARGET)}
          y2={y(TARGET)}
          stroke="#000"
          strokeOpacity="0.45"
          strokeDasharray="2 3"
        />
        <text x={PAD.left + 4} y={y(TARGET) - 5} className="fill-brand-black/60 text-[10px] font-black">
          {TARGET}
        </text>
        {forecast?.target.expected != null && (
          <>
            <circle
              cx={x(forecast.target.expected)}
              cy={y(TARGET)}
              r="4.5"
              fill="var(--color-brand-lime)"
              stroke="#000"
              strokeWidth="1.5"
            />
            <text
              x={x(forecast.target.expected) - 8}
              y={y(TARGET) - 8}
              textAnchor="end"
              className="fill-brand-black text-[11px] font-black"
            >
              {dayLabel(forecast.target.expected)}
            </text>
          </>
        )}

        {/* Direct labels at the line ends. */}
        <text
          x={x(0) + 6}
          y={y(PREV_BY_DAYS_LEFT[MAX_DAYS])}
          dy="0.32em"
          className="fill-brand-black text-[11px] font-black"
        >
          {PREV_BY_DAYS_LEFT[MAX_DAYS]}
        </text>
        {forecast && (
          <>
            <circle cx={x(0)} cy={y(forecast.final)} r="4" fill="#fff" stroke={NOW_COLOR} strokeWidth="2.5" />
            <text x={x(0) + 6} y={y(forecast.final)} dy="0.32em" className="fill-brand-black text-[11px] font-black">
              ~{forecast.final}
            </text>
          </>
        )}
        {last && (
          <>
            <circle cx={x(last.d)} cy={y(last.value)} r="5" fill={NOW_COLOR} stroke="#fff" strokeWidth="2" />
            <text
              x={x(last.d)}
              y={y(last.value) - 12}
              textAnchor="middle"
              className="fill-brand-black text-[12px] font-black"
            >
              {last.value} עכשיו
            </text>
          </>
        )}

        {hover != null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="#000" strokeOpacity="0.35" />
            {hoverNye && (
              <circle cx={x(hover)} cy={y(hoverNye.value)} r="4" fill={NOW_COLOR} stroke="#fff" strokeWidth="2" />
            )}
            {hoverForecast && (
              <circle
                cx={x(hover)}
                cy={y(hoverForecast.value)}
                r="4"
                fill="#fff"
                stroke={NOW_COLOR}
                strokeWidth="2.5"
              />
            )}
            <circle cx={x(hover)} cy={y(prevAt(hover))} r="4" fill={PREV_COLOR} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>

      {hover != null && (
        <div
          dir="rtl"
          className="pointer-events-none absolute top-2 rounded-xl border-2 border-brand-black bg-brand-white px-2.5 py-1.5
            text-xs font-bold shadow-brutal-xs"
          style={x(hover) > width / 2 ? { right: width - x(hover) + 10 } : { left: x(hover) + 10 }}
        >
          <div className="mb-0.5 text-brand-black/60">
            {hover === 0 ? 'יום המסיבה' : `${hover} ימים לפני`} · {dayLabel(hover)}
          </div>
          {hoverForecast ? (
            <TipRow
              color={NOW_COLOR}
              value={`כ-${Math.round(hoverForecast.value)}`}
              label={`תחזית (בין ${Math.round(hoverForecast.low)} ל-${Math.round(hoverForecast.high)})`}
              dotted
            />
          ) : (
            <TipRow color={NOW_COLOR} value={hoverNye ? hoverNye.value : '—'} label="NYE" />
          )}
          <TipRow color={PREV_COLOR} value={prevAt(hover)} label={PREV_NAME} dashed />
        </div>
      )}
    </div>
  )
}

function TipRow({ color, value, label, dashed, dotted }) {
  return (
    <div className="flex items-center gap-1.5">
      <svg width="12" height="4" aria-hidden="true">
        <line
          x1="0"
          y1="2"
          x2="12"
          y2="2"
          stroke={color}
          strokeWidth="2.5"
          strokeDasharray={dashed ? '3 2' : dotted ? '0.1 3.5' : undefined}
          strokeLinecap={dotted ? 'round' : undefined}
        />
      </svg>
      <strong className="text-sm font-black">{value}</strong>
      <span className="text-brand-black/60">{label}</span>
    </div>
  )
}

function PaceTable({ points, forecast }) {
  const rows = points.filter((p) => !p.now)
  const future = forecast ? forecast.points.slice(1) : []
  const last = points[points.length - 1]
  return (
    <div className="max-h-72 overflow-y-auto rounded-2xl border-2 border-brand-black">
      <table className="w-full text-right text-sm">
        <thead className="sticky top-0 bg-brand-yellow text-xs font-black">
          <tr>
            <th className="p-2">ימים לפני</th>
            <th className="p-2">תאריך</th>
            <th className="p-2">NYE (מצטבר)</th>
            <th className="p-2">נוספו</th>
            <th className="p-2">{PREV_NAME} (מצטבר)</th>
          </tr>
        </thead>
        <tbody className="font-bold">
          {future
            .map((p, i) => ({
              ...p,
              added: p.value - forecast.points[i].value,
            }))
            .reverse()
            .map((p) => (
              <tr key={`f${p.d}`} className="border-b border-brand-black/15 text-brand-black/55">
                <td className="p-2">{p.d}</td>
                <td className="p-2">{dayLabel(p.d)}</td>
                <td className="p-2 font-black">
                  כ-{Math.round(p.value)}{' '}
                  <span className="text-[0.65rem] font-bold">
                    תחזית (בין {Math.round(p.low)} ל-{Math.round(p.high)})
                  </span>
                </td>
                <td className="p-2">+{Math.round(p.added)}</td>
                <td className="p-2">{prevAt(p.d)}</td>
              </tr>
            ))}
          {last?.now && (
            <tr className="border-b border-brand-black/15 bg-brand-lime/40">
              <td className="p-2">עכשיו</td>
              <td className="p-2">היום</td>
              <td className="p-2 font-black">{last.value}</td>
              <td className="p-2">+{last.value - (rows[rows.length - 1]?.value ?? 0)}</td>
              <td className="p-2">{Math.round(interpolatePrev(last.d))}</td>
            </tr>
          )}
          {[...rows].reverse().map((p, i, list) => (
            <tr key={p.d} className="border-b border-brand-black/15 last:border-0">
              <td className="p-2">{p.d}</td>
              <td className="p-2">{dayLabel(p.d)}</td>
              <td className="p-2 font-black">{p.value}</td>
              <td className="p-2">{i < list.length - 1 ? `+${p.value - list[i + 1].value}` : ''}</td>
              <td className="p-2">{prevAt(p.d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A round axis top just above `value`, and its gridlines. */
function niceAxis(value) {
  const step = value > 150 ? 50 : value > 60 ? 25 : 10
  const max = Math.max(step, Math.ceil((value * 1.05) / step) * step)
  const ticks = []
  for (let tick = 0; tick <= max; tick += step) ticks.push(tick)
  return { max, ticks }
}
