import { CalendarDays, Clock, MapPin } from 'lucide-react'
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
export default function EventHeader({ compact = false }) {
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
      </header>
    )
  }

  return (
    <header className="@container">
      <Logo className="-mx-2 sm:mx-0" />
      <Lineup />
      <Hero />
      <DateAndPlace />
    </header>
  )
}

/** Names in the poster's wide cream type, genre beside each, set time on the far side. */
function Lineup() {
  if (EVENT.lineup.length === 0) {
    return <p className="poster-type mt-6 text-center text-2xl">ליינאפ {TBA}</p>
  }
  return (
    <section aria-label="ליינאפ" className="relative mt-6 px-1">
      <ul dir="ltr" className="space-y-1.5">
        {EVENT.lineup.map((act) => (
          <li key={act.names.join('-')} className="flex items-baseline gap-2">
            <span className="poster-type text-[clamp(1.2rem,7.4cqi,2.3rem)] leading-none tracking-tight">
              {act.names.join(' B2B ')}
            </span>
            {act.genre && (
              <span className="font-poster [font-stretch:125%] text-[0.7rem] font-extrabold tracking-wide text-brand-cream sm:text-xs">
                {act.genre}
              </span>
            )}
            {act.time && (
              <span className="ms-auto shrink-0 rounded-full border-2 border-brand-black bg-brand-cloud px-1.5 py-0.5
                text-[0.7rem] font-extrabold tabular-nums text-brand-white shadow-brutal-xs">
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
    <div className="relative -mx-4 mt-4 sm:-mx-6">
      <img
        src={heroUrl}
        width="1081"
        height="806"
        alt="דמויות מסתובבות על קרוסלה בגן שעשועים, מתוך הפוסטר"
        className="block h-auto w-full origin-[50%_70%] animate-sway select-none
          [mask-image:linear-gradient(to_bottom,#000_82%,transparent)]"
        draggable="false"
        loading="eager"
      />
    </div>
  )
}

function DateAndPlace() {
  return (
    <section className="relative -mt-14 text-center sm:-mt-20">
      <Sparkle className="right-2 -top-6 h-10 w-8 animate-twinkle" />
      <p dir="ltr" className="poster-type text-[clamp(2.6rem,16.5cqi,5rem)] leading-none tracking-tight">
        {EVENT.posterDate}
      </p>
      <p
        className="mt-2 font-display text-[clamp(1.6rem,9cqi,2.6rem)] font-black leading-tight text-brand-lime"
        style={{ WebkitTextStroke: '0.045em #000', paintOrder: 'stroke fill', textShadow: '0.05em 0.05em 0 #000' }}
      >
        {EVENT.venue}
      </p>
      <div dir="ltr" className="mt-1 flex items-center justify-between gap-3 font-poster [font-stretch:125%] text-sm font-extrabold text-brand-cream sm:text-base">
        <span>{EVENT.venueArea}</span>
        <span className="tabular-nums">{EVENT.time ? EVENT.time.replaceAll(' ', '') : TBA}</span>
      </div>

      <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
        <div
          className="flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-lime
            px-4 py-3 text-lg font-black shadow-brutal-sm"
        >
          <span aria-hidden="true">🍺</span>
          אלכוהול חופשי
        </div>
        <div
          className="flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-yellow
            px-4 py-3 text-base font-black shadow-brutal-sm"
        >
          <span aria-hidden="true">🗓️</span>
          יום {EVENT.day} · {EVENT.city}
        </div>
      </div>
    </section>
  )
}
