import { irEligible, rosterLimit, starterSlots, type Lineup } from './lineup'
import { weekFinal } from './myTeam'
import { weekLock } from './scoring'
import { emptyPlan, evaluateTeam, type EvalContext } from './trade'
import type { LiveWeek } from './live'
import type { League, Player, Team } from './types'
import type { LeagueBoard } from './useProjections'
import { positionLimit } from './waivers'

/** A team's best lineup in a week to come, and how its roster gets there. */
export interface WeekAhead {
  week: number
  lineup: Lineup
  /** Back from the IR slot by then. */
  back: string[]
  /** Cut or stashed by then to make room. */
  out: string[]
}

/**
 * A team's best projected lineups in `weeks`, all still to come, from the roster it has now: players
 * in the IR slot come back when they're worth the cut it takes, as My team has it. No pickups.
 */
export function lineupsAhead(
  team: Team,
  weeks: number[],
  { league, players, currentWeek, lastWeek, board, live }: {
    league: League
    players: Map<string, Player>
    currentWeek: number
    /** The league's last week: what a cut is judged on. */
    lastWeek: number
    board: LeagueBoard
    live?: LiveWeek | null
  },
): WeekAhead[] {
  const from = weekFinal(live, currentWeek, board.projections) ? currentWeek + 1 : currentWeek
  const decide: EvalContext = {
    slots: starterSlots(league.roster_positions),
    limit: rosterLimit(league.roster_positions),
    weeks: Array.from({ length: Math.max(0, lastWeek - from + 1) }, (_, i) => from + i),
    points: board.scorer.points,
    positionsOf: (id) => players.get(id)?.positions ?? [],
    noTeam: (id) => players.get(id)?.team === null,
    lock: from === currentWeek ? weekLock(board.scorer, team, league.settings.best_ball === 1) : null,
  }
  const ev = evaluateTeam(team, emptyPlan(), {
    view: { ...decide, weeks },
    decide,
    irSlots: Number(league.settings.reserve_slots) || 0,
    irEligible: (id) => irEligible(players.get(id)?.injury, league.settings),
    pool: [],
    positionLimit: positionLimit(league.settings),
    posOf: (id) => players.get(id)?.pos ?? '?',
  })
  return ev.weeks.map(({ week, after }) => {
    const there = new Set([...after.slots.flatMap((s) => (s.playerId ? [s.playerId] : [])), ...after.bench])
    return { week, lineup: after, back: team.reserve.filter((id) => there.has(id)), out: team.active.filter((id) => !there.has(id)) }
  })
}
