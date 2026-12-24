import { useEffect, useRef, useState } from 'react'
import { useDialog } from '../lib/dialog'
import { tourSteps, type TourLeague, type TourView } from '../lib/tour'

interface Props {
  league: TourLeague
  onView: (v: TourView) => void
  /** Shown at the end when it isn't on the home screen yet. */
  onInstall?: () => void
  onClose: () => void
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

const PAD = 6

/** The part of the page a step points at, by its data-tour name, if it's on screen. */
const find = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((el) => el.getClientRects().length > 0) ?? null

/**
 * A walk through the reader's own league: each step opens a tab, lights up one thing on it and says what it's for.
 * The page behind is the real one, so it may still be loading; the light goes on when the part turns up.
 */
export function Tour({ league, onView, onInstall, onClose }: Props) {
  const steps = tourSteps(league)
  const [at, setAt] = useState(0)
  const [holes, setHoles] = useState<Box[]>([])
  const dialog = useDialog(onClose)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1

  const show = useRef(onView)
  useEffect(() => {
    show.current = onView
  })
  useEffect(() => {
    if (step.view) show.current(step.view)
    next.current?.focus({ preventScroll: true })
  }, [step.view, at])

  // Looked for again and again: the page loads and moves under the tour.
  useEffect(() => {
    const look = () => {
      const top = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
      const floor = (card.current?.getBoundingClientRect().top ?? innerHeight) - 14
      const boxes: Box[] = []
      const el = step.target ? find(step.target) : null
      if (el) {
        const inHeader = !!el.closest('header')
        const r = el.getBoundingClientRect()
        if (!inHeader && Math.abs(r.top - (top + 14)) > 2) window.scrollBy(0, r.top - (top + 14))
        const now = el.getBoundingClientRect()
        const y = Math.max(inHeader ? 2 : top + 2, now.top - PAD)
        const x = Math.max(4, now.left - PAD)
        const h = Math.min(now.bottom + PAD, floor) - y
        if (h > 20) boxes.push({ x, y, w: Math.min(innerWidth - 4, now.right + PAD) - x, h })
      }
      const tab = step.view && step.target !== 'league' ? document.querySelector('nav [aria-current="page"]')?.getBoundingClientRect() : null
      if (tab && tab.top >= top) boxes.push({ x: tab.left, y: tab.top, w: tab.width, h: tab.height })
      setHoles((cur) => (JSON.stringify(cur) === JSON.stringify(boxes) ? cur : boxes))
    }
    look()
    const timer = window.setInterval(look, 120)
    window.addEventListener('resize', look)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', look)
    }
  }, [step])

  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" className="fixed inset-0 z-50 touch-none outline-none">
      <svg className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <mask id="tour-light">
            <rect width="100%" height="100%" fill="white" />
            {holes.map((b, i) => (
              <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="14" fill="black" />
            ))}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="var(--color-bg)" fillOpacity="0.82" mask="url(#tour-light)" />
        {holes.slice(0, 1).map((b, i) => (
          <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="14" fill="none" stroke="var(--color-brand)" strokeWidth="2" />
        ))}
      </svg>

      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] flex justify-center px-3 sm:bottom-6">
        <div ref={card} key={at} className="pop-in pointer-events-auto max-h-[60dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-panel-3 p-4 shadow-2xl ring-1 ring-faint/40">
          <div className="flex items-center justify-between gap-3">
            <span className="tabular text-[12px] font-semibold text-muted">
              {at + 1} of {steps.length}
            </span>
            {!last && (
              <button type="button" onClick={onClose} className="-my-2 -mr-2 rounded-full px-3 py-2.5 text-[12.5px] font-semibold text-muted hover:text-ink">
                Skip the tour
              </button>
            )}
          </div>
          <h2 id="tour-title" className="mt-1 text-[20px] leading-tight">
            {step.title}
          </h2>
          <p id="tour-body" className="mt-1.5 text-[14px] leading-relaxed">
            {step.body}
          </p>
          {last && onInstall && (
            <button type="button" onClick={onInstall} className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-[14px] font-semibold text-brand hover:bg-panel-2">
              Put it on your home screen
            </button>
          )}
          <div className="mt-4 flex gap-2">
            {at > 0 && (
              <button type="button" onClick={() => setAt(at - 1)} className="rounded-xl bg-panel px-5 py-3 text-[14px] font-semibold hover:bg-panel-2">
                Back
              </button>
            )}
            <button ref={next} type="button" onClick={() => (last ? onClose() : setAt(at + 1))} className="flex-1 rounded-xl bg-brand px-5 py-3 text-[14px] font-semibold text-bg transition hover:brightness-110">
              {last ? 'Done' : at === 0 ? 'Show me around' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
