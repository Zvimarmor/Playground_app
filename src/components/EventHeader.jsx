import { CalendarDays, Clock, MapPin, Navigation } from 'lucide-react'
import { EVENT } from '../lib/event'
import logoUrl from '../assets/playground-logo.webp'
import heroUrl from '../assets/playground-hero.webp'
import { Badge, Sparkle } from './ui'

const TBA = 'יפורסם בקרוב'

/** The poster's slime wordmark, cut out of the artwork itself. */
function Logo({ className = '' }) {
  return (
    <h1 className={className}>
      <img
        src={logoUrl}
        width="1078"
        height="268"
        alt={`${EVENT.title} ${EVENT.edition}`}
        className="mx-auto block h-auto w-full animate-wobble select-none"
        draggable="false"
      />
    </h1>
  )
}

/**
 * The poster, rebuilt for the page: the slime wordmark, the line-up in cream
 * type, the merry-go-round and the date and venue under it. `compact` keeps
 * the wordmark and three chips, for the staff views and the confirmation.
 */
export default function EventHeader({ compact = false, venueNote = false }) {
  if (compact) {
    return (
      <header className="@container">
        <Logo className="mx-auto max-w-sm" />
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <Badge tone="coral">
            <CalendarDays className="h-4 w-4" />
            <span dir="ltr">{EVENT.date}</span>
          </Badge>
          <Badge tone="yellow">
            <Clock className="h-4 w-4" />
            {EVENT.time ? <span dir="ltr">{EVENT.time}</span> : `שעה: ${TBA}`}
          </Badge>
          <Badge tone="lime">
            <MapPin className="h-4 w-4" />
            {EVENT.venueFull}
          </Badge>
        </div>
        {venueNote && <VenueMoved className="mt-4" />}
      </header>
    )
  }

  return (
    <header className="@container">
      <Logo className="-mx-2 sm:mx-0" />
      <Genres />
      <Lineup />
      <Hero />
      <DateAndPlace />
      <VenueMoved className="mt-5" />
    </header>
  )
}

/**
 * The "we moved" sticker (EVENT.venueMoved): the new venue, big and happy,
 * and a Waze button. Not shown once the flag is off.
 */
export function VenueMoved({ className = '' }) {
  if (!EVENT.venueMoved) return null
  return (
    <aside
      aria-label="המסיבה עברה מקום"
      className={`relative rotate-[-1.5deg] rounded-3xl border-[3px] border-brand-black bg-brand-pink p-4 text-center
        text-brand-black shadow-brutal ${className}`}
    >
      <span
        className="absolute -top-4 right-4 rotate-[6deg] rounded-xl border-2 border-brand-black bg-brand-yellow px-2.5 py-0.5
          text-sm font-black shadow-brutal-xs"
      >
        חדש! ✨
      </span>
      <p className="text-2xl font-black leading-tight">
        <span aria-hidden="true">🎭 </span>עברנו מקום!<span aria-hidden="true"> 🎉</span>
      </p>
      <p className="mt-1 text-base font-black">המיקום החדש של המסיבה:</p>
      <p className="mt-1.5 inline-block rounded-xl border-2 border-brand-black bg-brand-white px-3 py-1 text-xl font-black leading-snug">
        {EVENT.venueFull}
      </p>
      <p className="mt-2 text-sm font-bold">אותו תאריך, אותן שעות, אותם כרטיסים - רק כתובת חדשה 💃🕺</p>
      <a
        href={EVENT.venueWaze}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-white px-4 py-2
          text-sm font-black shadow-brutal-xs active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
      >
        <Navigation className="h-4 w-4" aria-hidden="true" />
        ניווט בוויז
      </a>
    </aside>
  )
}

/** One line for the order forms and the confirmation: where the party is. */
export function VenueReminder({ className = '' }) {
  if (!EVENT.venueMoved) return null
  return (
    <p
      className={`rounded-xl border-2 border-brand-black bg-brand-pink px-3 py-2 text-center text-sm font-black ${className}`}
    >
      <span aria-hidden="true">📍 </span>שימו לב: המסיבה ב{EVENT.venueFull}!<span aria-hidden="true"> 🎭</span>
    </p>
  )
}

// One colour per act, from the characters' clothes on the poster; the set
// time's pill wears the same colour as the name.
const ACT_COLORS = [
  'var(--color-brand-pink)',
  'var(--color-brand-lime)',
  'var(--color-brand-coral)',
  'var(--color-brand-purple)',
  'var(--color-brand-sun)',
]

/** The night's genres, once each, in set order - one line under the wordmark. */
function Genres() {
  const genres = [...new Set(EVENT.lineup.map((act) => act.genre).filter(Boolean))]
  if (genres.length === 0) return null
  return (
    <p
      dir="ltr"
      className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-poster [font-stretch:125%]
        text-xs font-extrabold tracking-wide text-brand-cream sm:text-sm"
    >
      {genres.map((genre, i) => (
        <span key={genre} className="flex items-center gap-2">
          {i > 0 && (
            <span className="text-brand-lime" aria-hidden="true">
              •
            </span>
          )}
          {genre}
        </span>
      ))}
    </p>
  )
}

/** Names in the poster's wide outlined type, each in its own colour, set time on the far side. */
function Lineup() {
  if (EVENT.lineup.length === 0) {
    return <p className="poster-type mt-6 text-center text-2xl">ליינאפ {TBA}</p>
  }
  return (
    <section aria-label="ליינאפ" className="relative mt-4 px-1">
      <ul dir="ltr" className="space-y-1.5">
        {EVENT.lineup.map((act, i) => (
          <li key={act.names.join('-')} className="grid grid-cols-[1fr_auto] items-center gap-2">
            <span
              className="poster-type min-w-0 text-[clamp(1.2rem,7.4cqi,2.3rem)] leading-none tracking-tight"
              style={{ color: ACT_COLORS[i % ACT_COLORS.length] }}
            >
              {act.names.join(' B2B ')}
            </span>
            {act.time && (
              <span
                className="shrink-0 rounded-full border-2 border-brand-black px-1.5 py-0.5
                  text-[0.7rem] font-extrabold tabular-nums text-brand-black shadow-brutal-xs"
                style={{ backgroundColor: ACT_COLORS[i % ACT_COLORS.length] }}
              >
                {act.time}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The merry-go-round and the playground around it, rocking gently. */
function Hero() {
  return (
    <div className="relative -mx-4 mt-3 sm:-mx-6">
      <img
        src={heroUrl}
        width="1081"
        height="665"
        alt="דמויות מסתובבות על קרוסלה בגן שעשועים, מתוך הפוסטר"
        className="block h-auto w-full origin-[50%_70%] animate-sway select-none
          [mask-image:linear-gradient(to_bottom,#000_88%,transparent)]"
        draggable="false"
        loading="eager"
      />
    </div>
  )
}

function DateAndPlace() {
  return (
    <section className="relative -mt-4 text-center sm:-mt-6">
      <Sparkle className="right-2 -top-6 h-10 w-8 animate-twinkle" />
      <p dir="ltr" className="poster-type text-[clamp(2.4rem,15cqi,4.5rem)] leading-none tracking-tight">
        {EVENT.posterDate}
      </p>
      <p
        className="mt-1.5 font-display text-[clamp(1.5rem,8.5cqi,2.4rem)] font-black leading-tight text-brand-lime"
        style={{ WebkitTextStroke: '0.045em #000', paintOrder: 'stroke fill', textShadow: '0.05em 0.05em 0 #000' }}
      >
        {EVENT.venue}
      </p>
      <div dir="ltr" className="mt-1 flex items-center justify-between gap-3 font-poster [font-stretch:125%] text-sm font-extrabold text-brand-cream sm:text-base">
        <span>{EVENT.venueArea}</span>
        <span className="tabular-nums">{EVENT.time ? EVENT.time.replaceAll(' ', '') : TBA}</span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <div
          className="flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-lime
            px-2 py-2.5 text-sm font-black shadow-brutal-sm sm:text-base"
        >
          <span aria-hidden="true">🍺</span>
          אלכוהול חופשי
        </div>
        <div
          className="flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-yellow
            px-2 py-2.5 text-sm font-black shadow-brutal-sm sm:text-base"
        >
          <span aria-hidden="true">🗓️</span>
          {EVENT.day} · {EVENT.city}
        </div>
      </div>
    </section>
  )
}
