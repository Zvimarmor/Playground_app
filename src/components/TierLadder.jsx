import { formatMoney } from '../lib/format'
import { sortTiers, tierExpired } from '../lib/tiers'

const TZ = 'Asia/Jerusalem'

// Day, month, weekday and time of an instant, on the Israeli clock.
function partsOf(ms) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, day: 'numeric', month: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value])
  )
  return { date: `${parts.day}.${parts.month}`, weekday: parts.weekday, time: `${parts.hour}:${parts.minute}` }
}

/**
 * When a round's price is good until, in words: "עד מוצ״ש 12.12" for a round
 * ending at midnight after Shabbat, otherwise "עד 24.12" (for a midnight end,
 * the last whole day).
 */
export function untilLabel(tier) {
  if (!tier.ends_at) return 'בערב עצמו'
  const ends = Date.parse(tier.ends_at)
  const { time } = partsOf(ends)
  if (time === '00:00') {
    const lastDay = partsOf(ends - 60_000)
    return lastDay.weekday === 'Sat' ? `עד מוצ״ש ${lastDay.date}` : `עד ${lastDay.date}`
  }
  return `עד ${partsOf(ends).date}`
}

/** When the next price takes over, as a nudge: "המחיר עולה במוצ״ש 12.12". */
export function riseLabel(tier) {
  const ends = Date.parse(tier.ends_at)
  const { date, time } = partsOf(ends)
  if (time === '00:00') {
    const lastDay = partsOf(ends - 60_000)
    if (lastDay.weekday === 'Sat') return `המחיר עולה במוצ״ש ${lastDay.date}`
    return `המחיר עולה ב-${date}`
  }
  return `המחיר עולה ב-${date}, ${time}`
}

/**
 * The price ladder: every round with its price and the date it holds until,
 * the current one lit up and the ones gone struck through - so buyers see the
 * next price rise coming. Static markup, no extra requests.
 */
export default function TierLadder({ tiers, activeTier }) {
  const sorted = sortTiers(tiers)
  const activeIndex = sorted.findIndex((tier) => tier.id === activeTier?.id)

  return (
    <section
      aria-label="מחירי הכרטיסים"
      className="rounded-3xl border-[3px] border-brand-black bg-brand-lime p-4 shadow-brutal"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h2 className="text-lg font-black leading-tight">מחירי הכרטיסים</h2>
        {activeTier.ends_at && activeIndex < sorted.length - 1 && (
          <div className="rounded-xl border-2 border-brand-black bg-brand-black px-2.5 py-1 text-xs font-extrabold text-brand-lime sm:text-sm">
            {riseLabel(activeTier)}
          </div>
        )}
      </div>

      <ol className="mt-3 space-y-1">
        {sorted.map((tier, i) => {
          const past = i < activeIndex || (activeIndex === -1 && tierExpired(tier))
          const current = i === activeIndex
          return (
            <li
              key={tier.id}
              aria-current={current ? 'step' : undefined}
              className={`grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl px-2.5 py-1.5 ${
                current ? 'bg-brand-black text-brand-lime' : past ? 'text-brand-black/45' : 'text-brand-black'
              }`}
            >
              <div className="min-w-0">
                <span className={`font-black ${past ? 'line-through' : ''}`}>{tier.name}</span>
                {current && <span className="sr-only"> - הסבב שנמכר עכשיו</span>}
                <span className={`ms-2 text-xs font-bold ${current ? 'text-brand-lime/80' : 'opacity-70'}`}>
                  {past ? 'נגמר' : untilLabel(tier)}
                </span>
              </div>
              <div className={`text-end tabular-nums ${past ? 'line-through' : ''}`}>
                <span className="text-lg font-black">{formatMoney(tier.price_single)}</span>
                {tier.price_quad != null && (
                  <span className={`block text-[0.7rem] font-bold ${current ? 'text-brand-lime/80' : 'opacity-70'}`}>
                    רביעייה {formatMoney(tier.price_quad)}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
