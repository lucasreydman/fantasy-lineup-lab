import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { anyTip, creep, tipAt, type LoadStep } from '../lib/loading'

/**
 * The ball last on screen. Opening a league goes through a few of these one after another (the league, then the page's
 * code, then its numbers): the next one picks the ball up where it lies instead of starting over. The first picks up
 * from the bar in index.html.
 */
const last: { ball: HTMLElement | null; at: number; spot: number } = { ball: null, at: Date.now(), spot: 0.05 }
const CARRY = 600
/** How far down the field a ball is right now, mid-glide included. */
const spotOf = (ball: HTMLElement) => (ball.offsetWidth ? Math.min(0.97, Math.max(0, new DOMMatrixReadOnly(getComputedStyle(ball).transform).m41 / ball.offsetWidth)) : 0)
const pickUp = () => (last.ball?.isConnected ? spotOf(last.ball) : Date.now() - last.at < CARRY ? last.spot : 0)

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const LINE_MS = 2200
const TIP_MS = 5200

/**
 * A wait, as a drive down the field: the ball moves up as each step really finishes, the words say what's happening
 * now, and below is something worth knowing about the app. `done` of a step can be a share (0.4) when it's counted.
 */
export function Loader({ steps, bones = 0, bare }: { steps: LoadStep[]; /** Grey rows under it, where a list is coming. */ bones?: number; /** Without the panel around it. */ bare?: boolean }) {
  const [from] = useState(pickUp)
  const [tick, setTick] = useState(0)
  const [tip, setTip] = useState(anyTip)
  const [out, setOut] = useState(false)

  const share = steps.reduce((sum, s) => sum + Number(s.done), 0) / Math.max(1, steps.length)
  const reached = from + (1 - from) * share
  const next = creep(reached, (1 - from) / Math.max(1, steps.length))
  const now = steps.find((s) => Number(s.done) < 1) ?? steps[steps.length - 1]
  const lines = now?.says ?? []
  const line = lines[Math.min(tick, lines.length - 1)]

  const ball = useRef<HTMLSpanElement>(null)
  // First to where things really stand, then a slow creep towards the next step, so it never looks stuck.
  const [spot, setSpot] = useState({ at: from, ms: 0 })
  useEffect(() => {
    // Never back: the creep can be ahead of a step that turns out to be counted.
    const here = ball.current ? spotOf(ball.current) : 0
    setSpot({ at: Math.max(reached, here), ms: 450 })
    // Not when motion's turned off: the creep would land at once, as progress nobody's made.
    if (still()) return
    const t = window.setTimeout(() => setSpot({ at: Math.max(next, here), ms: 9000 }), 460)
    return () => window.clearTimeout(t)
  }, [reached, next])
  useLayoutEffect(() => {
    const el = ball.current
    if (!el) return
    last.ball = el
    return () => {
      last.at = Date.now()
      last.spot = spotOf(el)
    }
  }, [])

  // The step's own lines, one after another; the last one stays.
  const key = lines[0]
  useEffect(() => {
    setTick(0)
    const t = window.setInterval(() => setTick((n) => n + 1), LINE_MS)
    return () => window.clearInterval(t)
  }, [key])
  useEffect(() => {
    let swap = 0
    const t = window.setInterval(() => {
      setOut(true)
      swap = window.setTimeout(() => {
        setTip((i) => i + 1)
        setOut(false)
      }, 240)
    }, TIP_MS)
    return () => {
      window.clearInterval(t)
      window.clearTimeout(swap)
    }
  }, [])

  const x = `translate3d(${spot.at * 100}%, 0, 0)`
  const glide = { transition: `transform ${spot.ms}ms ${spot.ms > 1000 ? 'cubic-bezier(0.1, 0.6, 0.3, 1)' : 'var(--ease-glide)'}` }
  return (
    <div data-tour="loading" data-carried={from > 0 || undefined} className={bare ? '' : 'overflow-hidden rounded-2xl bg-panel'}>
      <div className={bare ? '' : 'px-5 pt-3 pb-6'}>
        <div role="status" className="flex min-h-[3em] items-end justify-center text-center text-[14.5px] leading-normal font-semibold text-balance">
          <span key={line} className="pop-in inline-block">
            {line}
          </span>
        </div>
        <div role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(reached * 100)} className="relative mx-auto mt-4 h-3 max-w-md">
          <span className="absolute inset-0 overflow-hidden rounded-[4px] bg-panel-3">
            <span className="absolute inset-0 bg-brand" style={{ transform: `translate3d(${spot.at * 100 - 100}%, 0, 0)`, ...glide }} />
            {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((yard) => (
              <span key={yard} className={`absolute top-0 w-px bg-bg/50 ${yard === 50 ? 'h-full' : 'h-[4px]'}`} style={{ left: `${yard}%` }} />
            ))}
          </span>
          <span ref={ball} className="absolute inset-0" style={{ transform: x, ...glide }}>
            <Ball />
          </span>
        </div>
        <p className={`mx-auto mt-5 min-h-[3.1em] max-w-md text-center text-[12.5px] leading-relaxed text-muted transition-opacity duration-200 ${out ? 'opacity-0' : ''}`}>{tipAt(tip)}</p>
      </div>
      {bones > 0 && (
        <div aria-hidden className="border-t border-line">
          {Array.from({ length: bones }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line/60 px-4 py-3 last:border-b-0" style={{ opacity: 1 - i / (bones + 1) }}>
              <span className="bone h-7 w-10" />
              <span className="bone size-8 !rounded-full" />
              <span className="min-w-0 flex-1 space-y-2">
                <span className="bone block h-3" style={{ width: `${[46, 58, 40, 52, 44][i % 5]}%` }} />
                <span className="bone block h-2.5 w-1/4" />
              </span>
              <span className="bone h-3.5 w-9" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** A football on its way, laces up. */
const Ball = () => (
  <svg viewBox="0 0 34 22" aria-hidden className="absolute top-1/2 left-0 h-[22px] w-[34px] -translate-x-1/2 -translate-y-1/2">
    <path d="M1.5 11C6 4 11 1.5 17 1.5S28 4 32.5 11C28 18 23 20.5 17 20.5S6 18 1.5 11z" fill="var(--color-ink)" stroke="var(--color-panel)" strokeWidth="2.5" />
    <path d="M11 11h12M13.5 8.5v5M17 8.5v5M20.5 8.5v5" stroke="var(--color-brand)" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
)
