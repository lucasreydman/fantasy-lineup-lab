// Value trends: what every player was worth going into each week of the season, and who had him.
//
// The value is the one Trade history grades deals with (`worthOn` in history.ts): points above
// replacement over the rest of the season. Sleeper doesn't keep what it projected for later weeks on
// a past day, so a past week's value is the projection he carried into it, over the games he had left.

import { replacementByPosition, worthOn, type HistoryCtx } from './history'
import { starterSlots } from './lineup'
import { leagueStarters } from './playerRanks'
import { makeScorer, scoreStats } from './scoring'
import { getRosterWeeks, getWeekProjections, getWeekStats, startsDefenders } from './sleeper'
import type { League, Player, PlayerProjections, Team } from './types'
import { availabilityOn, getAbsences } from './useProjections'

export interface TrendPoint {
  week: number
  /** Points above replacement from this week to the end of the season. */
  value: number
  /** The same per game he's expected to play. */
  perGame: number
  /** His place at his position that week by `value`; null when he was worth nothing. */
  rank: number | null
  /** What he scored that week; null if he didn't play, or hasn't yet. */
  scored: number | null
}

export interface PlayerTrend {
  id: string
  pos: string
  points: TrendPoint[]
}

/** A roster id, null on waivers, undefined when it isn't known. */
export type Holder = number | null | undefined

/** A run of weeks with the same holder. */
export interface Stretch {
  from: number
  to: number
  holder: Holder
}

export interface Trends {
  /** Everyone who was worth something at any point, or is on a roster now. */
  players: Map<string, PlayerTrend>
  weeks: number[]
  /** The last point is today's, not a finished season's. */
  live: boolean
  holder: (id: string, week: number) => Holder
}

/** Who had him, as runs of weeks. */
export function stretches(weeks: number[], holder: (week: number) => Holder): Stretch[] {
  const out: Stretch[] = []
  for (const week of weeks) {
    const h = holder(week)
    const last = out[out.length - 1]
    if (last && last.holder === h) last.to = week
    else out.push({ from: week, to: week, holder: h })
  }
  return out
}

/** Every player's line, ranked at his position week by week. */
export function buildTrends(ids: string[], weeks: number[], ctx: HistoryCtx, keep: (id: string) => boolean): Map<string, PlayerTrend> {
  const out = new Map<string, PlayerTrend>()
  for (const id of ids) {
    const points = weeks.map((week): TrendPoint => ({ week, ...worthOn(id, week, ctx), rank: null, scored: week < ctx.currentWeek ? ctx.actual(id, week) : null }))
    if (keep(id) || points.some((p) => p.value > 0)) out.set(id, { id, pos: ctx.posOf(id), points })
  }
  weeks.forEach((_, i) => {
    const seen = new Map<string, number>()
    for (const t of [...out.values()].sort((a, b) => b.points[i].value - a.points[i].value)) {
      if (t.points[i].value <= 0) break
      const rank = (seen.get(t.pos) ?? 0) + 1
      seen.set(t.pos, rank)
      t.points[i].rank = rank
    }
  })
  return out
}

/**
 * Replacement level from how the whole player pool projects across the whole season: the
 * archived pre-game numbers for the weeks played, today's for the rest. One bar for every week,
 * and one that barely moves from visit to visit.
 */
export function seasonReplacement(
  field: Map<string, PlayerProjections>, league: Pick<League, 'scoring_settings' | 'roster_positions'>, teams: number, season: number[], posOf: (id: string) => string,
): (pos: string) => number {
  const points = (id: string, w: number) => {
    const wk = field.get(id)?.[w]
    return wk ? scoreStats(wk.stats, league.scoring_settings) : 0
  }
  const ids = [...field.keys()]
  const rates = ids.map((id) => {
    const games = season.map((w) => points(id, w)).filter((x) => x > 0)
    return { pos: posOf(id), rate: games.length ? games.reduce((s, x) => s + x, 0) / games.length : 0 }
  })
  const slots = starterSlots(league.roster_positions)
  // How many of each position the league really starts (flexes go to whoever is best), not an even split of each flex.
  const starters = new Map(leagueStarters({ teams, slots, weeks: season, ids, points, posOf }).map((m) => [m.pos, m.starters]))
  return replacementByPosition(rates, slots, teams, starters)
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)

/** `currentWeek` is the first week not played: past `endWeek` once the season is over. */
export async function loadTrends(league: League, teams: Team[], players: Map<string, Player>, currentWeek: number, endWeek: number): Promise<Trends> {
  const season = range(1, endWeek)
  const past = range(1, Math.min(currentWeek - 1, endWeek))
  const weeks = range(1, Math.min(currentWeek, endWeek))
  const live = currentWeek <= endWeek
  const defenders = startsDefenders(league)
  const scoring = league.scoring_settings
  const [field, stats, rosters, absences] = await Promise.all([
    getWeekProjections(league.season, season, defenders),
    getWeekStats(league.season, past, defenders),
    // Without them the lines still stand; who had him just isn't known.
    getRosterWeeks(league.league_id, past).catch(() => null),
    currentWeek < endWeek ? getAbsences(league.season, currentWeek).catch(() => null) : null,
  ])
  const posOf = (id: string) => players.get(id)?.pos ?? '?'
  // Each line is read many times over, so scored once.
  const scored = new Map<string, (number | null)[]>()
  for (const [id, row] of field) scored.set(id, season.map((w) => (row[w] ? scoreStats(row[w]!.stats, scoring) : row[w] === null ? null : 0)))
  const odds = currentWeek < endWeek ? availabilityOn(makeScorer(field, scoring), players, currentWeek, absences, null) : null
  const replacement = seasonReplacement(field, league, teams.length, season, posOf)
  const ctx: HistoryCtx = {
    currentWeek,
    endWeek,
    projected: (id, w) => scored.get(id)?.[w - 1] ?? null,
    actual: (id, w) => {
      const line = stats.get(id)?.[w]
      return line ? scoreStats(line, scoring) : null
    },
    outlook: odds?.availability && ((id, w) => ({ plays: odds.availability!(id, w).plays, points: odds.proj(id, w) })),
    replacement,
    posOf,
    seasonStart: null,
  }
  const now = new Map(teams.flatMap((t) => [...t.active, ...t.reserve, ...t.taxi].map((id) => [id, t.rosterId] as const)))
  const held = new Map<number, Map<string, number>>()
  for (const [w, byRoster] of rosters ?? []) {
    const m = new Map<string, number>()
    for (const [rosterId, ids] of byRoster) for (const id of ids) m.set(id, rosterId)
    if (m.size) held.set(w, m)
  }
  if (live) held.set(currentWeek, now)
  return {
    players: buildTrends(
      // A position the league doesn't start has no replacement level, and nothing to be worth.
      [...field.keys()].filter((id) => players.has(id) && replacement(posOf(id)) > 0),
      weeks,
      ctx,
      (id) => now.has(id),
    ),
    weeks,
    live,
    holder: (id, w) => {
      const m = held.get(w)
      return m ? (m.get(id) ?? null) : undefined
    },
  }
}
