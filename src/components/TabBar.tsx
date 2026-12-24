import type { ReactNode } from 'react'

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

/** The app's sections: pinned to the bottom of a phone's screen, along the top of a wider one. */
export function TabBar<T extends string>({ tabs, current, onPick }: { tabs: Tab<T>[]; current: T; onPick: (id: T) => void }) {
  // The section you're in: back to its top.
  const pick = (id: T) => (id === current ? window.scrollTo({ top: 0, behavior: 'smooth' }) : onPick(id))
  return (
    <nav
      aria-label="Views"
      className="tab-bar fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-bg/95 px-1 backdrop-blur sm:static sm:mb-6 sm:gap-1 sm:border-t-0 sm:border-b sm:bg-transparent sm:px-0 sm:backdrop-blur-none"
    >
      {tabs.map((t) => {
        const on = t.id === current
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => pick(t.id)}
            aria-current={on ? 'page' : undefined}
            className={`relative flex min-w-0 flex-1 flex-col items-center gap-1 pt-2.5 pb-2 text-[11px] font-semibold whitespace-nowrap transition-colors sm:flex-none sm:flex-row sm:gap-2 sm:px-2.5 sm:py-3 lg:px-3 sm:text-[14px] ${
              on ? 'text-brand' : 'text-muted hover:text-ink'
            }`}
          >
            {on && <span className="absolute inset-x-3 top-[-1px] h-[3px] rounded-b-full bg-brand sm:inset-x-0 sm:top-auto sm:bottom-[-1px] sm:rounded-t-full sm:rounded-b-none" />}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-6 sm:size-[18px]">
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
