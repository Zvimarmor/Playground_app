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

// A round ending at midnight is described by its last whole day; one ending
// at midnight after Shabbat as "מוצ״ש".
function lastDayOf(tier) {
  const ends = Date.parse(tier.ends_at)
  const atMidnight = partsOf(ends).time === '00:00'
  const day = partsOf(atMidnight ? ends - 60_000 : ends)
  return { ...day, motzash: atMidnight && day.weekday === 'Sat' }
}

/**
 * "עד מוצ״ש 12.12", "עד 24.12", "עד 30.12 ב-20:00" (a round ending mid-day),
 * or, for the open-ended last round, when it starts: "מ-30.12 ב-20:00 ועד
 * הערב עצמו" (or "בערב עצמו" if the round before has no date).
 */
function untilLabel(tier, previous) {
  if (!tier.ends_at) {
    if (!previous?.ends_at) return 'בערב עצמו'
    const from = partsOf(Date.parse(previous.ends_at))
    return from.time === '00:00' ? `מ-${from.date} ועד הערב עצמו` : `מ-${from.date} ב-${from.time} ועד הערב עצמו`
  }
  const day = lastDayOf(tier)
  if (day.motzash) return `עד מוצ״ש ${day.date}`
  return partsOf(Date.parse(tier.ends_at)).time === '00:00'
    ? `עד ${day.date}`
    : `עד ${day.date} ב-${day.time}`
}

/** "המחיר עולה במוצ״ש 12.12" / "המחיר עולה אחרי 24.12" / "המחיר עולה ב-30.12 ב-20:00". */
function riseLabel(tier) {
  const day = lastDayOf(tier)
  if (day.motzash) return `המחיר עולה במוצ״ש ${day.date}`
  return partsOf(Date.parse(tier.ends_at)).time === '00:00'
    ? `המחיר עולה אחרי ${day.date}`
    : `המחיר עולה ב-${day.date} ב-${day.time}`
}

/**
 * The rounds, one bar each: the one on sale now in lime
 * with a "עכשיו" flag, the ones gone faded and struck through, the ones ahead
 * waiting. Static markup, no extra requests.
 */
export default function PriceStairs({ tiers, activeTier, now = Date.now() }) {
  const sorted = sortTiers(tiers)
  const activeIndex = sorted.findIndex((tier) => tier.id === activeTier?.id)
  const hasNext = activeIndex > -1 && activeIndex < sorted.length - 1 && Boolean(activeTier.ends_at)

  return (
    <section
      aria-label="מחירי הכרטיסים"
      className="rounded-3xl border-[3px] border-brand-black bg-brand-cream p-4 shadow-brutal"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h2 className="text-lg font-black leading-tight">מחירי הכרטיסים</h2>
        {hasNext && (
          <span className="rounded-full border-2 border-brand-black bg-brand-coral px-3 py-0.5 text-xs font-extrabold text-brand-white shadow-brutal-xs sm:text-sm">
            {riseLabel(activeTier)}
          </span>
        )}
      </div>

      <ol className="mt-3 space-y-2">
        {sorted.map((tier, i) => {
          const current = i === activeIndex
          const past = activeIndex > -1 ? i < activeIndex : tierExpired(tier, now)
          return (
            <li
              key={tier.id}
              aria-current={current ? 'step' : undefined}
              className={`flex items-center justify-between gap-2 rounded-2xl border-2 px-3 py-1.5
                ${current
                  ? 'border-brand-black bg-brand-lime shadow-brutal-sm'
                  : past
                    ? 'border-brand-black/25 text-brand-black/40'
                    : 'border-brand-black bg-brand-white'}`}
            >
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className={`font-black ${past ? 'line-through' : ''}`}>{tier.name}</span>
                  {current && (
                    <span className="rounded-full bg-brand-black px-1.5 text-[0.65rem] font-extrabold leading-4 text-brand-lime">
                      עכשיו
                    </span>
                  )}
                </div>
                <div className={`text-xs font-bold ${past ? '' : 'text-brand-black/60'}`}>
                  {past ? 'נגמר' : untilLabel(tier, sorted[i - 1])}
                </div>
              </div>
              <div className={`shrink-0 text-end leading-tight tabular-nums ${past ? 'line-through' : ''}`}>
                <div className="text-xl font-black">{formatMoney(tier.price_single)}</div>
                {tier.price_quad != null && (
                  <div className={`text-[0.7rem] font-bold ${past ? '' : 'text-brand-black/60'}`}>
                    רביעייה {formatMoney(tier.price_quad)}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
