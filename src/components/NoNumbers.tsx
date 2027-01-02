import { useState } from 'react'
import { gameFor as gameOf, type LiveWeek } from '../lib/live'
import { starterSlots } from '../lib/lineup'
import { clockOf } from '../lib/liveMatchup'
import { useModeSwitch } from '../lib/modeSwitch'
import { scoreStats } from '../lib/scoring'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { shortName } from './PlayerRow'
import { Dots, fmt, fmt1, InjuryTag, PlayerAvatar, PosText, SlotBadge, solid, TeamAvatar } from './ui'

/** Lineup Lab's projections are out: why, what that stops, and the two ways on. Sleeper's numbers are only ever used when asked for here or in Settings. */
export function NoNumbers({ gap, without, retry, sleeper = true }: {
  gap: string
  /** What this page can't say without them. */
  without: string
  retry: () => Promise<unknown>
  /** This page can run on Sleeper's. */
  sleeper?: boolean
}) {
  const [trying, setTrying] = useState(false)
  const setMode = useModeSwitch()
  return (
    <div className="rounded-2xl bg-panel px-5 py-5 text-center" role="status">
      <p className="text-[14px] font-semibold text-pretty">{gap}</p>
      <p className="mt-1 text-[12.5px] text-pretty text-muted">{without}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          disabled={trying}
          onClick={() => {
            setTrying(true)
            void retry().finally(() => setTrying(false))
          }}
          className="rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line disabled:opacity-60"
        >
          {trying ? 'Trying…' : 'Try again'}
        </button>
        {sleeper && (
          <button type="button" onClick={() => setMode('sleeper')} className="rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
            Use Sleeper's projections
          </button>
        )}
      </div>
    </div>
  )
}

interface RosterProps {
  league: League
  team: Team
  players: Map<string, Player>
  live?: LiveWeek | null
  /** The week's row from Sleeper: the lineup as set, and its points. */
  row?: MatchupRow
  /** Points from the first week of a two-week round. */
  earlier?: number
  me?: boolean
}

/** A team as it stands with no projections: the lineup set in Sleeper, each game's clock and the points so far. */
export function PlainRoster({ league, team, players, live, row, earlier = 0, me }: RosterProps) {
  const slots = starterSlots(league.roster_positions)
  const set = row?.starters ?? team.starters ?? []
  const active = row?.players ?? team.active
  const away = [...team.reserve, ...team.taxi]
  const rest = active.filter((id) => !set.includes(id) && !away.includes(id))
  const games = live ?? null
  const gameFor = (id: string) => (games ? gameOf(games, id, players.get(id)?.team) : null)
  const pointsOf = (id: string) => row?.players_points?.[id] ?? scoreStats(games?.stats.get(id) ?? {}, league.scoring_settings)
  const total = (row ? (row.points ?? 0) : set.reduce((s, id) => s + (id === '0' ? 0 : pointsOf(id)), 0)) + earlier

  const line = (id: string, slot: string, key: string) => {
    const p = players.get(id)
    const g = gameFor(id)
    const on = g && g.state !== 'pre'
    const clock = g ? clockOf(g) : null
    return (
      <div key={key} className="flex items-center gap-2.5 border-t border-line/60 px-4 py-2">
        <SlotBadge slot={slot} />
        {id === '0' ? (
          <span className="text-[12.5px] text-down">Empty slot</span>
        ) : (
          <>
            <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13.5px] font-semibold">
                {shortName(p, id)}
                <InjuryTag player={p} />
              </span>
              <Dots className="text-[11px] text-muted">
                <span><PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}</span>
                {g && <span>{solid(g.home === p?.team ? `vs ${g.away}` : `@ ${g.home}`)}</span>}
                {clock ? <span className={clock.state === 'in' ? 'text-up' : ''}>{clock.label}</span> : games && p?.team && <span>Bye</span>}
              </Dots>
            </span>
            <span className={`tabular shrink-0 text-[14px] font-semibold ${on ? '' : 'text-faint'}`} aria-label={on ? undefined : 'Not played yet'}>{on ? fmt(pointsOf(id)) : '–'}</span>
          </>
        )}
      </div>
    )
  }

  return (
    <section className="overflow-hidden rounded-2xl bg-panel">
      <header className="flex items-center gap-3 px-4 py-3">
        <TeamAvatar url={team.avatarUrl} name={team.name} size={32} />
        <span className={`min-w-0 flex-1 break-words text-[14px] font-bold ${me ? 'text-brand' : ''}`}>{team.name}</span>
        <span className="shrink-0 text-right">
          <span className="tabular display block text-[26px] leading-none">{fmt1(total)}</span>
          <span className="text-[11px] text-muted">{earlier ? `${fmt1(earlier)} from last week` : 'points so far'}</span>
        </span>
      </header>
      {slots.map((slot, i) => line(set[i] || '0', slot, `s${i}`))}
      {rest.map((id) => line(id, 'BN', id))}
      {team.reserve.map((id) => line(id, 'IR', id))}
      {team.taxi.map((id) => line(id, 'TAXI', id))}
    </section>
  )
}
