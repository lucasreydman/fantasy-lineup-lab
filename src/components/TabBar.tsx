import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { page } from '../lib/scroller'

export interface Tab<T extends string> {
  id: T
  label: string
  short?: string
  icon: keyof typeof ICONS
}

/** Drawn on a 24px grid, one line weight. */
const ICONS = {
  // Three lineup rows, the first one set.
  lineup: <path d="M4 6.5l1.8 1.8L9 5M13 6.5h7M4.5 12.5H20M4.5 18.5H20" />,
  // Two sides meeting at the line.
  matchup: <path d="M12 4v16M8.5 8L4 12l4.5 4M15.5 8L20 12l-4.5 4" />,
  trade: <path d="M4 8.5h14.5M15 5l3.5 3.5L15 12M20 15.5H5.5M9 12l-3.5 3.5L9 19" />,
  player: <path d="M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5zM4.5 20c.6-3.4 3.6-5.2 7.5-5.2s6.9 1.8 7.5 5.2" />,
  power: <path d="M5 20v-6M12 20V4.5M19 20V10" />,
  history: <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7M4.5 4.5v4.2h4.2M12 8v4.3l2.8 1.7" />,
} satisfies Record<string, ReactNode>

/**
 * The app's sections: pinned to the bottom of a phone's screen, along the top of a wider one. One marker slides between them: on a phone
 * behind the icon alone, so no label can run into its edge.
 */
export function TabBar<T extends string>({ tabs, current, onPick }: { tabs: Tab<T>[]; current: T; onPick: (id: T) => void }) {
  // The tab you've just pressed: the bar answers at once, while its page is still being drawn.
  const [pressed, setPressed] = useState<{ id: T; from: T } | null>(null)
  if (pressed && pressed.from !== current) setPressed(null)
  const lit = pressed?.from === current ? pressed.id : current
  const pick = (id: T) => {
    // The section you're in: back to its top.
    if (id === current) return page().scrollTo({ top: 0, behavior: 'smooth' })
    setPressed({ id, from: current })
    onPick(id)
  }

  const bar = useRef<HTMLElement>(null)
  const [spot, setSpot] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const nav = bar.current
    if (!nav) return
    const measure = () => {
      const tab = nav.querySelector<HTMLElement>('[data-lit]')
      if (tab?.offsetWidth) setSpot((cur) => (cur && cur.x === tab.offsetLeft && cur.w === tab.offsetWidth ? cur : { x: tab.offsetLeft, w: tab.offsetWidth }))
    }
    measure()
    // The screen turned, or the font arrived and changed the labels.
    const seen = new ResizeObserver(measure)
    seen.observe(nav)
    for (const tab of nav.querySelectorAll('button')) seen.observe(tab)
    return () => seen.disconnect()
  }, [lit])

  return (
    <nav
      ref={bar}
      aria-label="Views"
      className="tab-bar fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-bg px-2 sm:relative sm:inset-auto sm:z-10 sm:mb-6 sm:gap-1 sm:border-t-0 sm:border-b sm:px-0"
    >
      {spot && (
        <span
          aria-hidden
          className="absolute top-[5px] left-0 h-[30px] transition-[transform,width] duration-[380ms] ease-spring sm:top-auto sm:bottom-[-1px] sm:h-[3px] sm:ease-glide"
          style={{ width: spot.w, transform: `translate3d(${spot.x}px, 0, 0)` }}
        >
          <span className="mx-auto block h-full w-full max-w-[52px] rounded-full bg-brand/20 sm:max-w-none sm:rounded-t-full sm:rounded-b-none sm:bg-brand" />
        </span>
      )}
      {tabs.map((t) => {
        const on = t.id === lit
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => pick(t.id)}
            aria-current={t.id === current ? 'page' : undefined}
            data-lit={on || undefined}
            className={`relative flex min-w-0 flex-1 flex-col items-center gap-[7px] pt-[9px] text-[11px] leading-[13px] font-semibold whitespace-nowrap transition sm:flex-none sm:flex-row sm:gap-2 sm:px-2.5 sm:py-3 sm:text-[14px] sm:leading-normal lg:px-3 ${
              on ? 'text-brand' : 'text-muted hover:text-ink'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-[22px] sm:size-[18px]">
              {ICONS[t.icon]}
            </svg>
            <span className="lg:hidden">{t.short ?? t.label}</span>
            <span className="hidden lg:inline">{t.label}</span>
          </button>
        )
      })}
    </nav>
  )
}
