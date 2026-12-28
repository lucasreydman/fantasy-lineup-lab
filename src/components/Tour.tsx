import { page as scroller } from '../lib/scroller'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useDialog } from '../lib/dialog'
import { useLeave } from '../lib/leave'
import { glide, settled, type Spring } from '../lib/spring'
import { tourSteps, type TourLeague, type TourView } from '../lib/tour'

interface Props {
  league: TourLeague
  onView: (v: TourView) => void
  /** The tab after this one, to start loading it. */
  onAhead: (v: TourView) => void
  /** Shown at the end when it isn't on the home screen yet. */
  onInstall?: () => void
  onClose: () => void
}

/** Left, top, width, height. */
type Box = [number, number, number, number]

const PAD = 6
const ROUND = 14
/** Once everything's in place, how often to check the page hasn't moved underneath. */
const LOOK_MS = 160

/** The part of the page a step points at, by its data-tour name, if it's on screen. */
const find = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((el) => el.getClientRects().length > 0) ?? null

const rounded = ([x, y, w, h]: Box) => {
  const r = Math.min(ROUND, w / 2, h / 2)
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`
}

/** Where a light starts from, or goes out to: the middle of its box. */
const pinch = ([x, y, w, h]: Box): Box => [x + w / 2, y + h / 2, 0, 0]

/**
 * A walk through the reader's own league: each step opens a tab, lights up one thing on it and says what it's for.
 * The page behind is the real one, so it may still be loading; the light goes on when the part turns up.
 *
 * The light, and the page scrolling under it, are drawn frame by frame by one spring outside React: a page that's busy
 * loading, or a part that moves while the light is on its way, bends the path instead of making it jump.
 */
export function Tour({ league, onView, onAhead, onInstall, onClose }: Props) {
  const steps = tourSteps(league)
  const [at, setAt] = useState(0)
  const [back, setBack] = useState(false)
  const dialog = useDialog(onClose)
  useLeave(dialog)
  const next = useRef<HTMLButtonElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const dim = useRef<SVGPathElement>(null)
  const ring = useRef<SVGPathElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1
  const go = (to: number) => {
    setBack(to < at)
    setAt(to)
  }

  const show = useRef(onView)
  const ahead = useRef(onAhead)
  useEffect(() => {
    show.current = onView
    ahead.current = onAhead
  })
  const coming = steps[at + 1]?.view
  useEffect(() => {
    if (!coming) return
    // After this step has finished moving.
    const t = window.setTimeout(() => ahead.current(coming), 700)
    return () => window.clearTimeout(t)
  }, [coming])
  useEffect(() => {
    if (step.view) show.current(step.view)
    next.current?.focus({ preventScroll: true })
  }, [step.view, at])

  // The card grows and shrinks to fit the words.
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const el = words.current
    if (!el) return
    const fit = () => setHeight(el.offsetHeight)
    fit()
    const seen = new ResizeObserver(fit)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])

  const now = useRef(step)
  useEffect(() => {
    now.current = step
  }, [step])
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const page = scroller()
    let raf = 0
    let timer = 0
    let then = 0
    let drawn = ''
    let scroll: Spring | null = null
    /** The part's light and the tab's, each with the box it was last sent to. */
    const lights: { s: Spring[]; to: Box }[] = []

    const aim = (): { boxes: (Box | null)[]; top: number | null } => {
      const { target, view } = now.current
      const top = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
      const cardTop = (words.current?.parentElement?.parentElement?.getBoundingClientRect().bottom ?? innerHeight) - (words.current?.offsetHeight ?? 0)
      const floor = cardTop - 14
      let box: Box | null = null
      let to: number | null = null
      // Not on the page yet: the light waits on the loading bar.
      const el = target ? (find(target) ?? find('loading')) : null
      if (el) {
        const inHeader = !!el.closest('header')
        const r = el.getBoundingClientRect()
        if (!inHeader) to = Math.max(0, Math.min(page.scrollHeight - page.clientHeight, page.scrollTop + r.top - (top + 14)))
        // Where it will be once the page has finished scrolling.
        const by = to === null ? 0 : page.scrollTop - to
        const y = Math.max(inHeader ? 2 : top + 2, r.top + by - PAD)
        const x = Math.max(4, r.left - PAD)
        const h = Math.min(r.bottom + by + PAD, floor) - y
        if (h > 20) box = [x, y, Math.min(innerWidth - 4, r.right + PAD) - x, h]
      }
      const tab = view && target !== 'league' ? document.querySelector('nav [data-lit]')?.getBoundingClientRect() : null
      return { boxes: [box, tab && tab.top >= top ? [tab.left, tab.top, tab.width, tab.height] : null], top: to }
    }

    const frame = (t: number) => {
      // A long gap is a phone catching up: carry on from where it was rather than leaping ahead.
      const dt = still ? 10 : Math.min(0.05, then ? (t - then) / 1000 : 1 / 60)
      then = t
      const { boxes, top } = aim()
      let busy = false
      if (top === null) scroll = null
      else {
        scroll = glide(scroll && Math.abs(scroll.x - page.scrollTop) < 3 ? scroll : { x: page.scrollTop, v: 0 }, top, dt)
        if (settled(scroll, top)) {
          if (Math.abs(page.scrollTop - top) > 1) page.scrollTop = top
          scroll = null
        } else {
          page.scrollTop = scroll.x
          busy = true
        }
      }
      const shapes = boxes.map((want, i) => {
        const light = lights[i]
        if (!light && !want) return ''
        const to = want ?? pinch(light.to)
        const s = (light?.s ?? pinch(to).map((x) => ({ x, v: 0 }))).map((x, k) => glide(x, to[k], dt))
        if (!s.every((x, k) => settled(x, to[k]))) busy = true
        else if (!want) {
          delete lights[i]
          return ''
        }
        lights[i] = { s, to: want ?? light.to }
        return rounded(s.map((x, k) => (k > 1 ? Math.max(0, x.x) : x.x)) as Box)
      })
      const d = `M0 0H${innerWidth}V${innerHeight}H0z${shapes.join('')}`
      if (d !== drawn) {
        dim.current?.setAttribute('d', d)
        ring.current?.setAttribute('d', shapes[0])
        // Gone before it's a dot.
        const s = lights[0]?.s
        if (s) ring.current?.setAttribute('opacity', String(Math.max(0, Math.min(1, (Math.min(s[2].x, s[3].x) - 14) / 26))))
        drawn = d
      }
      if (busy) raf = requestAnimationFrame(frame)
      else
        timer = window.setTimeout(() => {
          then = 0
          raf = requestAnimationFrame(frame)
        }, LOOK_MS)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" className="fades fixed inset-0 z-50 touch-none outline-none">
      <svg className="fade-in absolute inset-0 size-full" aria-hidden>
        <path ref={dim} fillRule="evenodd" fill="var(--color-bg)" fillOpacity="0.82" />
        <path ref={ring} fill="none" stroke="var(--color-brand)" strokeWidth="2" />
      </svg>

      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--bar-h)+0.75rem)] flex justify-center px-3 sm:bottom-6">
        <div
          className="card-in pointer-events-auto flex w-full max-w-md flex-col justify-end overflow-hidden rounded-2xl bg-panel-3 shadow-2xl ring-1 ring-faint/40 transition-[height] duration-[380ms]"
          style={{ height }}
        >
          <div ref={words} className="max-h-[60dvh] shrink-0 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain p-4">
            <div className="flex items-center gap-3">
              <span role="img" aria-label={`Step ${at + 1} of ${steps.length}`} className="flex min-w-0 flex-1 gap-1">
                {steps.map((s, i) => (
                  <span key={s.title} className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/20">
                    <span className="block h-full origin-left rounded-full bg-brand transition-transform duration-[380ms]" style={{ transform: `scaleX(${i <= at ? 1 : 0})` }} />
                  </span>
                ))}
              </span>
              <button
                type="button"
                onClick={onClose}
                tabIndex={last ? -1 : undefined}
                className={`-my-2 -mr-2 rounded-full px-3 py-2.5 text-[12.5px] font-semibold text-muted transition hover:text-ink ${last ? 'pointer-events-none opacity-0' : ''}`}
              >
                Skip the tour
              </button>
            </div>
            <div key={at} className="step-in" style={{ '--from': back ? '-24px' : '24px' } as CSSProperties}>
              <h2 id="tour-title" className="mt-2 text-[20px] leading-tight">
                {step.title}
              </h2>
              <p id="tour-body" className="mt-1.5 text-[14px] leading-relaxed">
                {step.body}
              </p>
              {last && onInstall && (
                <button type="button" onClick={onInstall} className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-[14px] font-semibold text-brand transition hover:bg-panel-2">
                  Put it on your home screen
                </button>
              )}
            </div>
            <div className="mt-4 flex">
              <div className={`grid transition-[grid-template-columns,opacity] duration-300 ${at > 0 ? 'grid-cols-[1fr]' : 'grid-cols-[0fr] opacity-0'}`}>
                <div className="min-w-0 overflow-hidden">
                  <button type="button" onClick={() => go(at - 1)} disabled={at === 0} className="mr-2 rounded-xl bg-panel px-5 py-3 text-[14px] font-semibold transition hover:bg-panel-2">
                    Back
                  </button>
                </div>
              </div>
              <button ref={next} type="button" onClick={() => (last ? onClose() : go(at + 1))} className="min-w-0 flex-1 rounded-xl bg-brand px-5 py-3 text-[14px] font-semibold text-bg transition hover:brightness-110">
                {last ? 'Done' : at === 0 ? 'Show me around' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
