import { DEMO_ID } from './demoId'
import { starterSlots } from './lineup'
import type { StatRow } from './sleeper'
import type { League, NflState, Team } from './types'

/** The NFL regular season has 18 weeks; fantasy leagues finish inside it. */
export const LAST_NFL_WEEK = 18

/**
 * A league's playoff weeks from its Sleeper settings: playoffs start at
 * `playoff_week_start`, run one round per bracket level (4 teams = 2 rounds,
 * 6 or 8 = 3), and `playoff_round_type` stretches them: 1 = two-week
 * championship, 2 = every round two weeks. Leagues without playoffs (or settings
 * Sleeper didn't send) fall back to the usual Weeks 15–17.
 */
export function playoffWeeks(settings: Record<string, unknown>): { start: number; end: number } {
  const start = Number(settings.playoff_week_start) || 15
  const teams = Number(settings.playoff_teams) || 6
  const rounds = Math.max(1, Math.ceil(Math.log2(teams)))
  const type = Number(settings.playoff_round_type) || 0
  const weeks = type === 2 ? rounds * 2 : type === 1 ? rounds + 1 : rounds
  return { start, end: Math.min(LAST_NFL_WEEK, start + weeks - 1) }
}

/**
 * The weeks Power rankings plays out. Once Sleeper has posted this week's results it's in the standings, and they start
 * at the next one. `ask`: the weeks to get projections for, never past the NFL's last. `played`: none of the league's are left.
 */
export function weeksAhead(settings: Record<string, unknown>, week: number): { first: number; last: number; ask: number[]; played: boolean } {
  const { end } = playoffWeeks(settings)
  const first = (Number(settings.last_scored_leg) || 0) >= week ? week + 1 : week
  const last = Math.max(first, end)
  return { first, last, ask: Array.from({ length: Math.min(LAST_NFL_WEEK, last) - week + 1 }, (_, i) => week + i), played: first > end }
}

/**
 * Can this league still trade in `week`? Sleeper's `trade_deadline` is the last week trades
 * go through (99 means no deadline); a commissioner can also switch trades off, and a
 * finished league trades no more.
 */
export function tradesOpen(league: { status?: string; settings: Record<string, unknown> }, week: number): boolean {
  if (league.status === 'complete' || league.settings.disable_trades === 1) return false
  const deadline = Number(league.settings.trade_deadline)
  return !deadline || deadline >= 99 || week <= deadline
}

/** The NFL week as `season`'s leagues see it: 1 for a season that isn't on. */
export function weekFor(state: NflState, season: string): number {
  if (season !== state.season) return 1
  if (state.season_type === 'pre') return 1
  if (state.season_type === 'post') return LAST_NFL_WEEK
  return Math.min(LAST_NFL_WEEK, Math.max(1, state.week || 1))
}

type SeasonOf = Pick<League, 'league_id' | 'season' | 'status' | 'settings'>

/** Chopped (guillotine) leagues have no head-to-head games: each week's lowest score is out for good. */
export const isChopped = (league: Pick<League, 'settings'>) => Number(league.settings.type) === 3

/** The week a team was chopped, or null while it's still in (or the league isn't that kind). */
export const choppedWeek = (league: Pick<League, 'settings'>, team: Team) => (isChopped(league) && team.eliminated) || null

/**
 * Has this league played its last game? Sleeper says so once the final is scored; an earlier
 * season's league and one past its last playoff week are over whatever it says. The demo never is.
 */
export function seasonOver(league: SeasonOf, state: NflState): boolean {
  if (league.league_id === DEMO_ID) return false
  if (league.status === 'complete' || Number(league.season) < Number(state.season)) return true
  if (league.season !== state.season) return false
  if (state.season_type === 'post') return true
  return state.season_type === 'regular' && Number(league.settings.playoff_week_start) > 0 && state.week > playoffWeeks(league.settings).end
}

/** This league's season is still to kick off: next year's, or this year's in the offseason and preseason. */
export function beforeSeason(league: Pick<League, 'season' | 'status'>, state: NflState): boolean {
  if (league.status === 'complete') return false
  return Number(league.season) > Number(state.season) || (league.season === state.season && ['off', 'pre'].includes(state.season_type))
}

/** The draft is still to come and nobody can field a lineup. A dynasty league before its rookie draft can. */
export const undrafted = (league: Pick<League, 'status' | 'roster_positions'>, teams: Team[]) =>
  ['pre_draft', 'drafting'].includes(league.status ?? '') &&
  teams.every((t) => t.active.length + t.reserve.length + t.taxi.length < Math.max(1, starterSlots(league.roster_positions).length))

/**
 * Does a week's projection feed (the offense's) have projections in it? Before Sleeper posts a season it
 * lists every player with no opponent and no stats. A real week has 26 to 32 teams playing and 280 or more
 * players with yards. Older seasons aren't judged: Sleeper has none for 2017, and there was no Week 18 before 2021.
 */
export function feedReady(rows: Pick<StatRow, 'team' | 'opponent' | 'stats'>[], season: string): boolean {
  if (Number(season) < 2021) return true
  const playing = rows.filter((r) => r.opponent && r.team)
  const yards = playing.filter(({ stats }) => ['pass_yd', 'rush_yd', 'rec_yd'].some((k) => (stats?.[k] ?? 0) > 0))
  return new Set(playing.map((r) => r.team)).size >= 20 && yards.length >= 100
}

/** The last week a finished league played: its final, or the last one Sleeper scored where there are no playoffs. */
export function finalWeek(league: Pick<League, 'settings'>): number {
  const { settings } = league
  if (isChopped(league) && Number(settings.last_chopped_leg)) return Number(settings.last_chopped_leg)
  const { end } = playoffWeeks(settings)
  return Number(settings.playoff_week_start) > 0 ? end : Number(settings.last_scored_leg) || end
}

/** Everyone plays everyone in turn: the demo's schedule, and a stand-in when Sleeper has no pairings. */
export function roundRobin(ids: number[], round: number): [number, number][] {
  const list = ids.length % 2 ? [...ids, -1] : [...ids]
  const n = list.length
  const rest = list.slice(1)
  const turn = round % (n - 1)
  const rotated = [list[0], ...rest.slice(turn), ...rest.slice(0, turn)]
  const out: [number, number][] = []
  for (let i = 0; i < n / 2; i++) if (rotated[i] !== -1 && rotated[n - 1 - i] !== -1) out.push([rotated[i], rotated[n - 1 - i]])
  return out
}
