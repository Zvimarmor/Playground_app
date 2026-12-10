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

/** The round after `active` that has not already passed, or null. */
export function nextTier(tiers, active, now = Date.now()) {
  if (!active?.ends_at) return null
  const sorted = sortTiers(tiers)
  return sorted.slice(sorted.findIndex((t) => t.id === active.id) + 1).find((t) => !tierExpired(t, now)) ?? null
}

/**
 * When the next price takes over, as a short prefix for it: "אחרי מוצ״ש",
 * "מ-25.12", or "בערב עצמו" for the open-ended last round.
 */
export function whenNext(active, next) {
  if (!next.ends_at) return 'בערב עצמו'
  const day = lastDayOf(active)
  if (day.motzash) return 'אחרי מוצ״ש'
  return `אחרי ${day.date}`
}

/**
 * One small pill beside "בחירת כרטיס": the round on sale and when its price
 * goes up - "מוקדמות · עד מוצ״ש 12.12".
 */
export function RoundPill({ tier, hasNext }) {
  const day = tier.ends_at && hasNext ? lastDayOf(tier) : null
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-brand-black bg-brand-lime px-3 py-0.5 text-xs font-extrabold shadow-brutal-xs sm:text-sm">
      <span className="sr-only">הסבב שנמכר עכשיו: </span>
      {tier.name}
      {day && (
        <>
          <span aria-hidden="true">·</span>
          <span>עד {day.motzash ? `מוצ״ש ${day.date}` : day.date}</span>
        </>
      )}
    </span>
  )
}

/**
 * Under a ticket's price: what the same ticket will cost in the next round
 * ("אחרי מוצ״ש ₪100"), or that it stops being sold ("עד 24.12 בלבד").
 */
export function NextPrice({ active, next, priceField }) {
  if (!next) return null
  const price = next[priceField]
  const text =
    price === null || price === undefined || price === ''
      ? `עד ${lastDayOf(active).date} בלבד`
      : `${whenNext(active, next)} ${formatMoney(price)}`
  return <div className="mt-0.5 text-xs font-bold text-brand-black/55">{text}</div>
}
