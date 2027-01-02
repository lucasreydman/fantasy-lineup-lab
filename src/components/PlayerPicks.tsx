// Choosing who's in the player comparison: the button on his card, the bar that follows you between tabs, the search with
// its quick picks, and the question a fifth player raises.
import { useDeferredValue, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { plainName } from '../lib/names'
import { addPick, clearPicks, MOST, removePick, stopWaiting, swapPick, usePicked } from '../lib/picked'
import { useTool } from '../lib/tool'
import type { Player } from '../lib/types'
import { nameWrap, shortName } from './PlayerRow'
import { Sheet } from './Sheet'
import { Dots, PlayerAvatar, PosText } from './ui'

const fullName = (p: Player | undefined, id: string) => (p ? `${p.first} ${p.last}`.trim() : id)

/** On every player's card: start a comparison with him, or put him in the one you have. */
export function CompareButton({ id, className, onDone }: { id: string; className: string; onDone: () => void }) {
  const open = useTool()
  const { ids } = usePicked()
  if (!open) return null
  const inIt = ids.includes(id)
  const act = () => {
    if (inIt) removePick(id)
    else addPick(id)
    onDone()
    // The first one starts it. After that you stay where you are, to add the next.
    if (!ids.length) open()
  }
  return (
    <button type="button" onClick={act} className={className}>
      {inIt ? 'Remove from compare' : ids.length ? 'Add to compare' : 'Compare'}
    </button>
  )
}

/** Beside something My team recommends: the comparison with those players filled in. */
export function WhyButton({ ids, className = '' }: { ids: (string | null | undefined)[]; className?: string }) {
  const open = useTool()
  const who = [...new Set(ids.filter((x): x is string => !!x))].slice(0, MOST)
  if (!open || !who.length) return null
  return (
    <button
      type="button"
      onClick={() => open(who)}
      className={`relative rounded-full px-2.5 py-0.5 text-[11.5px] leading-5 font-semibold whitespace-nowrap text-brand ring-1 ring-line transition after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[""] hover:bg-panel-2 ${className}`}
    >
      Why?
    </button>
  )
}

/** Who's picked, above the tab bar, on every page but the comparison itself. */
export function PickedBar({ players }: { players: Map<string, Player> }) {
  const { ids } = usePicked()
  const open = useTool()
  const on = !!open && ids.length > 0
  // Whatever else floats here moves up for it, and the page gets room under its last row.
  useLayoutEffect(() => {
    if (!on) return
    document.documentElement.style.setProperty('--picked-h', '64px')
    return () => void document.documentElement.style.removeProperty('--picked-h')
  }, [on])
  if (!on) return null
  return (
    <div className="picked-bar pointer-events-none fixed inset-x-0 bottom-[calc(var(--bar-h)+0.5rem)] z-20 flex justify-center px-3 sm:bottom-4">
      <div role="region" aria-label="Players to compare" className="pop-in pointer-events-auto flex min-h-[52px] items-center gap-2 rounded-full bg-panel-3 py-1 pr-1 pl-3 shadow-lg ring-1 ring-line">
        <span className="flex -space-x-2">
          {ids.map((id) => (
            <span key={id} className="rounded-full ring-2 ring-panel-3">
              <PlayerAvatar id={id} pos={players.get(id)?.pos ?? '?'} size={34} />
              <span className="sr-only">{fullName(players.get(id), id)}</span>
            </span>
          ))}
        </span>
        <button type="button" onClick={() => open()} className="ml-1 min-h-11 rounded-full bg-brand/15 px-4 text-[13.5px] font-semibold text-brand transition hover:bg-brand/25 active:scale-[0.98]">
          Compare
        </button>
        <button type="button" onClick={clearPicks} aria-label="Clear the players picked" className="flex size-11 items-center justify-center rounded-full text-muted transition hover:text-ink">
          <Cross />
        </button>
      </div>
    </div>
  )
}

export const Cross = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
    <path d="M3 3l10 10M13 3L3 13" />
  </svg>
)

/** A fifth player: who makes way? */
export function FifthSheet({ players }: { players: Map<string, Player> }) {
  const { ids, waiting } = usePicked()
  const open = useTool()
  if (!waiting || !open) return null
  const him = players.get(waiting)
  return (
    <Sheet title="Four is the most" onClose={stopWaiting}>
      <div className="px-5 pt-3 pb-5">
        <p className="text-[13.5px] leading-relaxed text-muted">
          Who makes way for <span className="font-semibold text-ink">{fullName(him, waiting)}</span>?
        </p>
        <div className="mt-3 overflow-hidden rounded-2xl bg-panel-2">
          {ids.map((id) => (
            <PlayerLine key={id} id={id} player={players.get(id)} onPick={() => swapPick(id, waiting)} end={<span className="text-[12.5px] font-semibold text-brand">Swap out</span>} />
          ))}
        </div>
        <button type="button" onClick={stopWaiting} className="mt-3 w-full rounded-2xl bg-panel-3 px-4 py-3 text-[14px] font-semibold transition hover:bg-line">
          Keep these four
        </button>
      </div>
    </Sheet>
  )
}

function PlayerLine({ id, player, end, sub, onPick }: { id: string; player: Player | undefined; end?: ReactNode; sub?: ReactNode; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} className="flex w-full items-center gap-3 border-b border-line/60 px-3 py-2.5 text-left transition last:border-b-0 hover:bg-panel-3">
      <PlayerAvatar id={id} pos={player?.pos ?? '?'} size={32} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold break-words">{fullName(player, id)}</span>
        <Dots className="text-[11.5px] text-muted">
          <span>
            <PosText pos={player?.pos ?? '?'} /> {player?.team ?? 'FA'}
          </span>
          {sub}
        </Dots>
      </span>
      {end}
    </button>
  )
}

export interface QuickPicks { title: string; ids: string[] }

/** Anyone by name, or one tap on the players you're most likely deciding between. */
export function PlayerFinder({ players, positions, quick, except, order, whose, onPick }: {
  players: Map<string, Player>
  /** The ones this league starts. */
  positions: Set<string>
  quick: QuickPicks[]
  except: string[]
  /** Who comes first among names that match. */
  order: (id: string) => number
  whose: (id: string) => ReactNode
  onPick: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const typed = useDeferredValue(plainName(query))
  const found = useMemo(
    () =>
      !typed ? [] : [...players.values()]
        .filter((p) => positions.has(p.pos) && p.team && !except.includes(p.id) && plainName(`${p.first} ${p.last}`).includes(typed))
        .sort((a, b) => order(b.id) - order(a.id))
        .slice(0, 6),
    [players, positions, except, typed, order],
  )
  const pick = (id: string) => {
    setQuery('')
    onPick(id)
  }
  return (
    <div>
      <div className="relative">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find any player"
          aria-label="Find a player to compare"
          className="h-11 w-full rounded-full bg-panel-2 pr-10 pl-4 text-[16px] ring-1 ring-line outline-none placeholder:text-faint focus:ring-brand sm:text-[14px]"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Clear" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-full text-muted transition hover:text-ink">
            <Cross />
          </button>
        )}
      </div>
      {typed ? (
        <div className="mt-2 overflow-hidden rounded-2xl bg-panel-2">
          {found.map((p) => (
            <PlayerLine key={p.id} id={p.id} player={p} sub={whose(p.id)} onPick={() => pick(p.id)} />
          ))}
          {!found.length && <p className="px-4 py-3 text-[13px] text-muted">No other players match. Check the spelling.</p>}
        </div>
      ) : (
        quick.map((q) => {
          const ids = q.ids.filter((id) => !except.includes(id))
          return ids.length > 0 && (
            <div key={q.title} className="mt-3">
              <h4 className="mb-1.5 font-sans text-[12px] font-semibold text-muted">{q.title}</h4>
              <div className="flex flex-wrap gap-1.5">
                {ids.map((id) => {
                  const name = shortName(players.get(id), id)
                  return (
                    <button key={id} type="button" onClick={() => pick(id)} className={`flex min-h-10 items-center gap-1.5 rounded-full bg-panel-2 py-1 pr-3 pl-1.5 text-left text-[12.5px] font-semibold ring-1 ring-line transition hover:bg-panel-3 ${nameWrap(name)}`}>
                      <PlayerAvatar id={id} pos={players.get(id)?.pos ?? '?'} size={26} />
                      {name}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
