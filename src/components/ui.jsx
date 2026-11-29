import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Loader2 } from 'lucide-react'

export function Spinner({ className = 'h-6 w-6' }) {
  return <Loader2 className={`animate-spin ${className}`} />
}

export function FullPageSpinner() {
  return (
    <Sky>
      <div className="grid min-h-screen place-items-center">
        <div className="grid h-20 w-20 place-items-center rounded-3xl border-[3px] border-brand-black bg-brand-white shadow-brutal">
          <Spinner className="h-9 w-9 text-brand-black" />
        </div>
      </div>
    </Sky>
  )
}

/* -------------------------------------------------------------------
   Decorative night sky from the poster: sparkles, fireworks and its
   sky-blue clouds. Pure inline SVG - no image files, no network calls.
   Everything sits behind the page and never swallows a tap; the motion
   stops for people who ask for reduced motion (index.css).
   ------------------------------------------------------------------- */

const CREAM = '#FBE899'

/** The poster's four-point star, a little taller than wide. */
export function Sparkle({ className = '', style }) {
  return (
    <svg viewBox="0 0 80 100" aria-hidden="true" className={`absolute ${className}`} style={style}>
      <path
        d="M40 2C43 36 50 46 77 50 50 54 43 64 40 98 37 64 30 54 3 50 30 46 37 36 40 2Z"
        fill={CREAM}
        stroke="#000"
        strokeWidth="4"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A burst of cream rays, outlined in black like the poster's fireworks. */
function Firework({ className = '', style, rays = 16 }) {
  const lines = Array.from({ length: rays }, (_, i) => {
    const a = (i / rays) * Math.PI * 2
    const inner = i % 2 ? 22 : 16
    const outer = i % 2 ? 40 : 47
    return [50 + Math.cos(a) * inner, 50 + Math.sin(a) * inner, 50 + Math.cos(a) * outer, 50 + Math.sin(a) * outer]
  })
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`absolute ${className}`} style={style}>
      {lines.map(([x1, y1, x2, y2], i) => (
        <line key={`o${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#000" strokeWidth="6" strokeLinecap="round" />
      ))}
      {lines.map(([x1, y1, x2, y2], i) => (
        <line key={`f${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={CREAM} strokeWidth="3" strokeLinecap="round" />
      ))}
    </svg>
  )
}

/** The poster's sprays of little cream dots. Fixed positions, so no reshuffle per render. */
const DOTS = Array.from({ length: 34 }, (_, i) => {
  const a = i * 2.39996 // golden angle: an even, organic spread
  const r = 8 + 40 * Math.sqrt((i + 1) / 34)
  return [50 + Math.cos(a) * r, 50 + Math.sin(a) * r * 0.8, 2.2 + ((i * 7) % 3) * 0.6]
})

function DotSpray({ className = '', style }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`absolute ${className}`} style={style}>
      {DOTS.map(([cx, cy, r], i) => (
        <ellipse key={i} cx={cx} cy={cy} rx={r} ry={r * 0.8} fill={CREAM} stroke="#000" strokeWidth="1.2" />
      ))}
    </svg>
  )
}

/** The poster's lumpy sky-blue cloud with a black outline. */
function Cloud({ className = '', style }) {
  return (
    <svg viewBox="0 0 170 64" aria-hidden="true" className={`absolute ${className}`} style={style}>
      <path
        d="M22 54c-10 0-16-6-14-13 2-6 9-8 15-6 0-9 9-15 18-12 4-10 17-13 26-7 6-9 21-10 29-2 8-5 20-2 23 6 9-3 19 2 19 10 9 0 15 6 13 13-1 6-7 9-13 9-7 3-14 3-19 0-6 4-15 4-21 0-6 4-15 4-21 0-6 4-15 4-21 0-6 3-12 3-18 0-6 3-11 3-16 2Z"
        fill="var(--color-brand-cloud)"
        stroke="#000"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <path d="M40 32c6-4 13-4 18 0M98 26c5-3 11-3 15 1" fill="none" stroke="#7fd0ff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

const delay = (s) => ({ animationDelay: `${s}s` })

/** Full-bleed night-sky backdrop used by every route. */
export function Sky({ children, className = '' }) {
  return (
    <div className={`relative min-h-screen overflow-hidden bg-brand-sky ${className}`}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 select-none">
        <DotSpray className="-right-6 top-2 h-36 w-36 opacity-90" />
        <Firework className="-left-16 -top-8 h-36 w-36 animate-burst" style={delay(0.4)} />
        <Firework className="right-[-2.5rem] top-[30rem] h-36 w-36 animate-burst" style={delay(2.6)} rays={14} />
        <Firework className="left-[-2rem] top-[58rem] h-32 w-32 animate-burst" style={delay(1.5)} />
        <DotSpray className="left-[-1.5rem] top-[54rem] h-28 w-28 opacity-80" />
        <DotSpray className="right-[-1rem] top-[78rem] h-32 w-32 opacity-80" />

        <Sparkle className="right-10 top-28 h-9 w-7 animate-twinkle" />
        <Sparkle className="left-6 top-[22rem] h-7 w-6 animate-twinkle" style={delay(1.1)} />
        <Sparkle className="right-4 top-[46rem] h-10 w-8 animate-twinkle" style={delay(2)} />
        <Sparkle className="left-10 top-[70rem] h-8 w-6 animate-twinkle" style={delay(0.6)} />
        <Sparkle className="right-12 top-[95rem] h-7 w-6 animate-twinkle" style={delay(1.7)} />

        <Cloud className="left-[-2.5rem] top-[16rem] h-12 w-36 animate-drift opacity-90" />
        <Cloud className="right-[-2rem] top-[36rem] h-10 w-32 animate-drift" style={delay(-9)} />
        <Cloud className="left-[-1rem] top-[86rem] h-12 w-36 animate-drift opacity-90" style={delay(-4)} />
      </div>
      <div className="relative">{children}</div>
    </div>
  )
}

/* ------------------------------ surfaces --------------------------- */

export function Card({ className = '', children, ...props }) {
  return (
    <div
      {...props}
      className={`rounded-3xl border-[3px] border-brand-black bg-brand-white p-5 shadow-brutal ${className}`}
    >
      {children}
    </div>
  )
}

/** Small hard-edged label chip. */
export function Badge({ tone = 'lime', className = '', children }) {
  const tones = {
    lime: 'bg-brand-lime text-brand-black',
    yellow: 'bg-brand-yellow text-brand-black',
    coral: 'bg-brand-coral text-brand-white',
    white: 'bg-brand-white text-brand-black',
    black: 'bg-brand-black text-brand-white',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-brand-black px-3 py-1
        text-xs font-extrabold shadow-brutal-xs sm:text-sm ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-extrabold text-brand-black">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs font-semibold text-brand-black/60">{hint}</span>}
    </label>
  )
}

export const inputClass =
  'w-full rounded-2xl border-[3px] border-brand-black bg-brand-white px-4 py-3.5 text-base font-bold ' +
  'text-brand-black shadow-brutal-xs outline-none transition placeholder:font-semibold ' +
  'placeholder:text-brand-black/35 focus:bg-brand-yellow focus:shadow-brutal-sm'

/* ------------------------------ actions ---------------------------- */

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-brand-black px-4 py-3 ' +
  'text-sm font-extrabold shadow-brutal-sm transition-all active:translate-x-[2px] ' +
  'active:translate-y-[2px] active:shadow-brutal-xs disabled:cursor-not-allowed ' +
  'disabled:opacity-50 disabled:active:translate-x-0 disabled:active:translate-y-0 ' +
  'disabled:active:shadow-brutal-sm'

export function Button({ variant = 'primary', className = '', busy = false, children, ...props }) {
  const variants = {
    primary: 'bg-brand-coral text-brand-white',
    success: 'bg-brand-lime text-brand-black',
    warning: 'bg-brand-yellow text-brand-black',
    danger: 'bg-brand-black text-brand-white',
    ghost: 'bg-brand-white text-brand-black',
  }
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={`${BUTTON_BASE} ${variants[variant]} ${className}`}
    >
      {busy && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  )
}

/**
 * "Back to the main page" pill. Pass `to` to navigate, or `onClick` when going
 * back only means resetting state on the current page.
 */
export function BackButton({ to, onClick, className = '' }) {
  const classes = `${BUTTON_BASE} bg-brand-white px-3 py-2 text-brand-black ${className}`
  const content = (
    <>
      <ArrowRight className="h-4 w-4" />
      חזרה לדף הראשי
    </>
  )
  return to ? (
    <Link to={to} className={classes}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={classes}>
      {content}
    </button>
  )
}

/**
 * Modal yes/no for destructive actions. Focus starts on the safe choice, and
 * Escape or a tap on the backdrop backs out - except while `busy`, so the
 * dialog stays up until the action it started has finished.
 */
export function ConfirmDialog({
  open, title, children, confirmLabel, cancelLabel = 'חזרה', busy = false, onConfirm, onCancel,
}) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-brand-black/60 p-4"
      onClick={() => !busy && onCancel()}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm space-y-4 rounded-3xl border-[3px] border-brand-black bg-brand-white p-6 shadow-brutal-lg"
      >
        <h2 id="confirm-dialog-title" className="text-xl font-black">
          {title}
        </h2>
        <div className="text-sm font-bold leading-relaxed text-brand-black/70">{children}</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" busy={busy} onClick={onConfirm} className="flex-1">
            {confirmLabel}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel} className="flex-1" autoFocus>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function ErrorBanner({ error, onDismiss }) {
  if (!error) return null
  return (
    <div
      role="alert"
      onClick={onDismiss}
      className="rounded-2xl border-[3px] border-brand-black bg-brand-coral px-4 py-3
        text-sm font-extrabold text-brand-white shadow-brutal-sm"
    >
      {typeof error === 'string' ? error : error.message}
    </div>
  )
}

export function StatusPill({ status }) {
  const tones = { pending: 'yellow', paid: 'lime', cancelled: 'white' }
  const labels = { pending: 'ממתין', paid: 'שולם', cancelled: 'בוטל' }
  return <Badge tone={tones[status] ?? 'white'}>{labels[status] ?? status}</Badge>
}
