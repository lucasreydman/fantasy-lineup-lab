import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react'
import { anyTip, drive, expected, learn, pace, tipAt, type LoadStep, type Timing } from '../lib/loading'
import { SPRINT, still, useArrived, wait } from '../lib/arrive'

const LINE_MS = 2200
const TIP_MS = 5200

/**
 * A wait, as a drive down the field: the ball goes by how long this took before (see lib/loading), the words say what's
 * happening now, and below is something worth knowing about the app. `done` of a step can be a share (0.4) when it's
 * counted. Opening a league goes through a few of these one after another, and each picks the ball up where it lies.
 */
export function Loader({ id, then, steps, done = false, bones = 0, bare }: {
  /** Which wait this is, to know how long it takes. */
  id: string
  /** The one that comes straight after: the bar is for both. */
  then?: string
  steps: LoadStep[]
  /** It's all here: run it in. The page shows when the ball gets there (`useArrived`). */
  done?: boolean
  /** Grey rows under it, where a list is coming. */
  bones?: number
  /** Without the panel around it. */
  bare?: boolean
}) {
  const [from] = useState(wait.pickUp)
  const [tick, setTick] = useState(0)
  const [tip, setTip] = useState(anyTip)
  const [out, setOut] = useState(false)

  const share = done ? 1 : steps.reduce((sum, s) => sum + Number(s.done), 0) / Math.max(1, steps.length)
  const now = steps.find((s) => Number(s.done) < 1) ?? steps[steps.length - 1]
  const lines = now?.says ?? []
  const line = lines[Math.min(tick, lines.length - 1)]

  const ball = useRef<HTMLSpanElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const run = useRef({ at: 0, marks: [] as (number | null)[], spot: (() => from) as (t: number) => number, going: [] as Animation[], learnt: false })
  // Counted steps move on a twentieth at a time.
  const key = steps.map((s) => (Number(s.done) >= 1 ? 1 : Math.floor(Number(s.done) * 20) / 20)).join()

  useLayoutEffect(() => {
    const r = run.current
    r.at = performance.now()
    // Where the last bar was a moment ago: this one can have been waiting to be shown.
    const start = wait.pickUp()
    r.spot = () => start
    const mine = {
      spot: () => r.spot(performance.now() - r.at),
      took: (): Timing => {
        const t = performance.now() - r.at
        return { steps: r.marks.map((m) => m ?? t), total: t }
      },
    }
    // On a tab that isn't the one you're looking at, there's no bar to hand on.
    const seen = !!ball.current?.offsetWidth
    if (seen) wait.on = mine
    return () => {
      if (seen) wait.leave(mine, id, r.learnt)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const r = run.current
    const t0 = performance.now() - r.at
    const shares = key.split(',').map(Number)
    r.marks = shares.map((s, i) => r.marks[i] ?? (done || s >= 1 ? t0 : null))
    const here = r.spot(t0)
    if (done && !r.learnt) {
      r.learnt = true
      learn(id, { steps: r.marks.map((m) => m ?? t0), total: t0 })
    }
    let frames: { at: number; offset: number }[]
    let ms: number
    if (done) {
      r.spot = () => 1
      frames = [{ at: here, offset: 0 }, { at: 1, offset: 1 }]
      ms = SPRINT
    } else if (still()) {
      // Motion's turned off: only what has really finished.
      const at = Math.max(here, from + (1 - from) * share * 0.9)
      r.spot = () => at
      frames = [{ at, offset: 0 }, { at, offset: 1 }]
      ms = 1
    } else {
      const own = expected(id, shares.length)
      const step = shares.findIndex((s) => s < 1)
      const since = Math.max(0, ...r.marks.map((m) => m ?? 0))
      const f = pace({ steps: own.steps, total: own.total + (then ? expected(then, 1).total : 0) }, r.marks, step >= 0 && shares[step] > 0 ? { step, since, at: t0, share: shares[step] } : undefined)
      r.spot = drive(f, t0, here)
      // Drawn ahead, so the browser can keep it moving while the page is busy working things out.
      ms = 60_000
      frames = Array.from({ length: 60 }, (_, i) => (i / 59) ** 3).map((offset) => ({ at: r.spot(t0 + offset * ms), offset }))
    }
    const old = r.going
    const timing = { duration: ms, fill: 'forwards', easing: done ? 'cubic-bezier(0.3, 0, 0.3, 1)' : 'linear' } as const
    r.going = [
      [ball.current, 0],
      [fill.current, -100],
    ].map(([el, by]) => (el as HTMLElement).animate(frames.map((x) => ({ transform: `translate3d(${x.at * 100 + (by as number)}%, 0, 0)`, offset: x.offset })), timing))
    for (const a of old) a.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, done, id, then])

  // The step's own lines, one after another; the last one stays.
  const first = lines[0]
  useEffect(() => {
    setTick(0)
    const t = window.setInterval(() => setTick((n) => n + 1), LINE_MS)
    return () => window.clearInterval(t)
  }, [first])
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

  return (
    <div data-tour="loading" data-carried={from > 0 || undefined} className={bare ? '' : 'overflow-hidden rounded-2xl bg-panel'}>
      <div className={bare ? '' : 'px-5 pt-3 pb-6'}>
        <div role="status" className="flex min-h-[3em] items-end justify-center text-center text-[14.5px] leading-normal font-semibold text-balance">
          <span key={line} className="pop-in inline-block">
            {line}
          </span>
        </div>
        <div role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((from + (1 - from) * share) * 100)} className="relative mx-auto mt-4 h-3 max-w-md">
          <span className="absolute inset-0 overflow-hidden rounded-[4px] bg-panel-3">
            <span ref={fill} className="absolute inset-0 bg-brand" style={{ transform: `translate3d(${from * 100 - 100}%, 0, 0)` }} />
            {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((yard) => (
              <span key={yard} className={`absolute top-0 w-px bg-bg/50 ${yard === 50 ? 'h-full' : 'h-[4px]'}`} style={{ left: `${yard}%` }} />
            ))}
          </span>
          <span ref={ball} className="absolute inset-0" style={{ transform: `translate3d(${from * 100}%, 0, 0)` }}>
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

/** A page that's ready as soon as the wait before it ends: lets that bar get to the end first. */
export function Arrive({ children }: { children: ReactNode }) {
  return useArrived(true) ? children : <Loader id="page" done bones={6} steps={[{ says: ['Opening the page…'], done: true }]} />
}

/** A football on its way, laces up. */
const Ball = () => (
  <svg viewBox="0 0 34 22" aria-hidden className="absolute top-1/2 left-0 h-[22px] w-[34px] -translate-x-1/2 -translate-y-1/2">
    <path d="M1.5 11C6 4 11 1.5 17 1.5S28 4 32.5 11C28 18 23 20.5 17 20.5S6 18 1.5 11z" fill="var(--color-ink)" stroke="var(--color-panel)" strokeWidth="2.5" />
    <path d="M11 11h12M13.5 8.5v5M17 8.5v5M20.5 8.5v5" stroke="var(--color-brand)" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
)
