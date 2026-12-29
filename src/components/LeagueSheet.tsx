import { useState } from 'react'
import type { Account } from '../lib/account'
import { arranged, type Arrangement, type Standings } from '../lib/arrange'
import { leagueAvatar, leagueLabel } from '../lib/sleeper'
import type { League } from '../lib/types'
import { ArrangeButton, ArrangeLeagues, Pin } from './ArrangeLeagues'
import { useFlip } from '../lib/useFlip'
import { Sheet } from './Sheet'
import { Dots, Spinner, TeamAvatar } from './ui'

interface Props {
  account: Account | null
  current: League
  leagues: League[] | null
  arrangement: Arrangement
  onArrange: (a: Arrangement) => void
  standings: Standings
  error: string | null
  onRetry: () => void
  onPick: (leagueId: string) => void
  /** The page with every league and what to do in each. */
  onHome: () => void
  onSettings: () => void
  onClose: () => void
}

/** Behind the league's name: your other leagues. */
export function LeagueSheet({ account, current, leagues, arrangement, onArrange, standings, error, onRetry, onPick, onHome, onSettings, onClose }: Props) {
  // A league that isn't yours (a link, or the demo) is still the one you're in.
  const all = leagues?.some((l) => l.league_id === current.league_id) ? arranged(leagues, arrangement, standings) : [current, ...arranged(leagues ?? [], arrangement, standings)]
  const newest = all.reduce((s, l) => (l.season > s ? l.season : s), '')
  const list = useFlip<HTMLUListElement>(all.map((l) => l.league_id).join())
  const [arranging, setArranging] = useState(false)
  if (arranging && leagues)
    return (
      <Sheet title={arrangement.smart ? 'Pin leagues' : 'Pin or reorder'} onClose={onClose}>
        <div className="p-4">
          <ArrangeLeagues leagues={leagues} arrangement={arrangement} standings={standings} onArrange={onArrange} onDone={() => setArranging(false)} />
        </div>
      </Sheet>
    )
  return (
    <Sheet title={account ? 'Your leagues' : 'Leagues'} onClose={onClose}>
      {leagues && leagues.length > 1 && (
        <div className="px-4 pt-3 pb-1">
          <ArrangeButton smart={!!arrangement.smart} onClick={() => setArranging(true)} />
        </div>
      )}
      <ul ref={list} className="p-2">
        {all.map((l) => {
          const on = l.league_id === current.league_id
          return (
            <li key={l.league_id} data-flip={l.league_id}>
              <button
                type="button"
                onClick={() => (on ? onClose() : onPick(l.league_id))}
                aria-current={on ? 'true' : undefined}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${on ? 'bg-panel-3' : 'hover:bg-panel-2'}`}
              >
                <TeamAvatar url={leagueAvatar(l.avatar)} name={l.name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[14.5px] font-semibold">{l.name}</span>
                  <Dots className="text-[12px] text-muted">
                    {`${l.total_rosters}\u00a0teams`}
                    {leagueLabel(l)}
                    {l.season !== newest && l.season}
                  </Dots>
                </span>
                {arrangement.pins.includes(l.league_id) && (
                  <span role="img" aria-label="Pinned" className="text-muted">
                    <Pin />
                  </span>
                )}
                {on && (
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--color-brand)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Open now" className="shrink-0">
                    <path d="M3.5 9.5l3.8 3.8L14.5 5" />
                  </svg>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      {account && !leagues && !error && (
        <div className="flex justify-center pb-4">
          <Spinner label="Loading your leagues…" />
        </div>
      )}
      {account && error && !leagues && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-4 text-[13px] text-down">
          <span className="mr-auto">{error}</span>
          <button type="button" onClick={onRetry} className="rounded-full bg-panel-3 px-4 py-2 font-semibold text-ink hover:bg-line">
            Try again
          </button>
        </div>
      )}
      {account && (
        <div className="px-4 pb-2.5">
          <button type="button" onClick={onHome} className="w-full rounded-xl bg-panel-3 px-4 py-3 text-[14px] font-semibold transition hover:bg-line">
            See what to do in every league
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
        {account ? (
          <>
            <TeamAvatar key={account.avatar} url={leagueAvatar(account.avatar)} name={account.name} size={36} />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] text-muted">Signed in as</div>
              <div className="break-words text-[14px] font-semibold">{account.name}</div>
            </div>
            <button type="button" onClick={onSettings} className="rounded-full bg-panel-3 px-4 py-2.5 text-[13px] font-semibold hover:bg-line">
              Settings
            </button>
          </>
        ) : (
          <>
            <p className="min-w-40 flex-1 text-[13px] text-muted">Sign in with your Sleeper username to see your own leagues here.</p>
            <button type="button" onClick={onHome} className="rounded-full bg-brand px-5 py-2.5 text-[13px] font-semibold text-bg hover:brightness-110">
              Sign in
            </button>
          </>
        )}
      </div>
    </Sheet>
  )
}
