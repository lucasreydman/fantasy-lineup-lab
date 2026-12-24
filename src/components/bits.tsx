import type { KeyboardEvent, ReactNode } from 'react'
import type { Player } from '../lib/types'
import { nameWrap, shortName } from './PlayerRow'
import { PlayerAvatar } from './ui'

/** Why a best ball total here is lower than the simulated one in Power rankings. */
export const BEST_BALL_LOW =
  'The projected total adds up the likeliest lineup. Best ball counts whoever scores most, so teams usually finish higher; Power rankings allow for that.'

/** A player named in a sentence: small headshot, then the name. */
export function Who({ id, players, tone = 'text-ink', onOpen }: { id: string; players: Map<string, Player>; tone?: string; onOpen?: (id: string) => void }) {
  const p = players.get(id)
  // Plain inline text, not a button element or a flex box: a comma after one of those can start the next line.
  const tap = onOpen && {
    role: 'button',
    tabIndex: 0,
    onClick: () => onOpen(id),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      onOpen(id)
    },
  }
  return (
    <span {...tap} className={`${nameWrap(shortName(p, id))} ${onOpen ? 'relative cursor-pointer after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-[""]' : ''}`}>
      <span className="mr-1 inline-block align-middle">
        <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={onOpen ? 20 : 18} />
      </span>
      <span className={`font-semibold ${tone}`}>{shortName(p, id)}</span>
    </span>
  )
}

/** What a cut costs a dynasty or keeper team out of the title race. */
export function LostForGood({ game, children = 'him' }: { game: string; children?: ReactNode }) {
  return (
    <span className="block text-[11.5px] leading-relaxed text-warn">
      Only for this {game} game; you lose {children} for good
    </span>
  )
}

/** ‹ Week N › : step through the season; the label goes back to this week. */
export function WeekNav({ week, now, first, last, onWeek }: { week: number; now: number; first: number; last: number; onWeek: (w: number) => void }) {
  const arrow = 'relative grid size-6 after:absolute after:-inset-2 after:content-[""] place-items-center rounded-full text-[14px] text-muted ring-1 ring-line transition hover:bg-panel-2 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <button type="button" aria-label="Previous week" disabled={week <= first} onClick={() => onWeek(week - 1)} className={arrow}>
        ‹
      </button>
      <button
        type="button"
        onClick={() => onWeek(now)}
        title={week === now ? undefined : `Back to Week ${now}`}
        className={`tabular py-0.5 whitespace-nowrap ${week === now ? 'text-muted' : 'text-brand'}`}
      >
        Week {week}
      </button>
      <button type="button" aria-label="Next week" disabled={week >= last} onClick={() => onWeek(week + 1)} className={arrow}>
        ›
      </button>
    </span>
  )
}

export function Card({ title, aside, children, tour }: { title: ReactNode; aside?: ReactNode; children: ReactNode; /** The tour's name for it. */ tour?: string }) {
  return (
    <section data-tour={tour} className="overflow-hidden rounded-2xl bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
        <h3 className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[16px]">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-5 text-[12.5px] text-muted">{children}</p>
