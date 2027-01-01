// Value trends: what every player was worth going into each week of the season, and who had him.
//
// The value is the one Trade history grades deals with (`worthOn` in history.ts): points above
// replacement over the rest of the season. Sleeper doesn't keep what it projected for later weeks on
// a past day, so a past week's value is the projection he carried into it, over the games he had left.

import { replacementByPosition, worthOn, type HistoryCtx } from './history'
import { starterSlots } from './lineup'
import { leagueStarters } from './playerRanks'
import { makeScorer, scoreStats } from './scoring'
import { getLineupWeeks, getWeekProjections, getWeekStats, startsDefenders } from './sleeper'
import type { League, Player, PlayerProjections, Team } from './types'
import { availabilityOn, getAbsences } from './useProjections'

export interface TrendPoint {
  week: number
  /** Points above replacement from this week to the end of the season. */
  value: number
  /** The same per game he's expected to play. */
  perGame: number
  /** His place at his position that week by `value`, and by `perGame`; null when he was worth nothing. */
  rank: number | null
  rankGame: number | null
  /** What he scored that week; null if he didn't play, or hasn't yet. */
  scored: number | null
  /** He was projected for something. */
  projected: boolean
  bye: boolean
  /** His team played without him, or (this week) is about to. */
  missed: boolean
}

export type Measure = 'value' | 'perGame'
export const rankBy = (p: TrendPoint, m: Measure) => (m === 'value' ? p.rank : p.rankGame)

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
  /** Everyone who was worth something at any point, or was on a roster. */
  players: Map<string, PlayerTrend>
  /** The positions the league starts. */
  positions: Set<string>
  weeks: number[]
  /** The last point is today's, not a finished season's. */
  live: boolean
  /** Who had and who started each player, by finished week. A week Sleeper has nothing for is missing. */
  held: Map<number, { by: Map<string, number>; started: Set<string> }>
  replacement: (pos: string) => number
}

/** Who had a player in a week: Sleeper's record for finished weeks, today's rosters for the one in progress. */
export const holderOf = (t: Trends, now: Map<string, number>) => (id: string, week: number): Holder => {
  if (t.live && week === t.weeks[t.weeks.length - 1]) return now.get(id) ?? null
  const wk = t.held.get(week)
  return wk ? (wk.by.get(id) ?? null) : undefined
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
    const points = weeks.map((week): TrendPoint => {
      const proj = ctx.projected(id, week)
      const past = week < ctx.currentWeek
      const scored = past ? ctx.actual(id, week) : null
      const bye = proj === null && scored === null
      return { week, ...worthOn(id, week, ctx), rank: null, rankGame: null, scored, projected: (proj ?? 0) > 0, bye, missed: !bye && (past ? scored === null : !((proj ?? 0) > 0)) }
    })
    if (keep(id) || points.some((p) => p.value > 0)) out.set(id, { id, pos: ctx.posOf(id), points })
  }
  for (const [by, as] of [['value', 'rank'], ['perGame', 'rankGame']] as const)
    weeks.forEach((_, i) => {
      const seen = new Map<string, number>()
      for (const t of [...out.values()].sort((a, b) => b.points[i][by] - a.points[i][by])) {
        if (t.points[i][by] <= 0) break
        const rank = (seen.get(t.pos) ?? 0) + 1
        seen.set(t.pos, rank)
        t.points[i][as] = rank
      }
    })
  return out
}

/** A move this big over three games, in points a game, is a trend... */
const MOVE = 2
/** ...and stays one until less than this is left of it. */
const HOLD = 1
const GAMES = 3

export type Read =
  | { kind: 'rising' | 'falling'; now: number; from: number; week: number }
  | { kind: 'steady'; now: number }
  /** `games` missed so far; `before`: what he was worth a game. */
  | { kind: 'out'; games: number; before: number }
  | { kind: 'back'; games: number; week: number; now: number; before: number }
  | { kind: 'waivers' | 'never' }

/**
 * A season in one line. Each weekly value is an average of up to three projections already, so it's
 * compared with three games earlier. Measured on 1,061 player-seasons, 2022-26: holding on to a trend
 * until under a point of it is left cuts the one-game ones from 44% to 14%. A rise says nothing about
 * the points to come beyond the value itself (-0.11 a game over the next three weeks for each point of
 * it), so nothing here may sound like advice. Null with too few games to say.
 */
export function readOf({ points }: PlayerTrend, live: boolean): Read | null {
  const v = (i: number) => points[i].perGame
  const games = points.flatMap((p, i) => (p.projected ? [i] : []))
  const now = games.length ? v(games[games.length - 1]) : 0
  if (Math.max(0, ...games.map(v)) < 1) return { kind: 'never' }
  let out = 0
  for (let i = points.length - 1; i >= 0 && (points[i].missed || points[i].bye); i--) if (points[i].missed) out++
  const before = (i: number) => {
    const g = games.filter((x) => x < i)
    return g.length ? v(g[g.length - 1]) : 0
  }
  // A finished season's last game can be a rest: one missed isn't an injury.
  if (out && points[points.length - 1].missed && (live || out >= 2)) return { kind: 'out', games: live ? out - 1 : out, before: now }
  const played = points.flatMap((p, i) => (p.missed || p.bye ? [] : [i]))
  for (let q = played.length - 1; q >= Math.max(1, played.length - 3); q--) {
    const gap = points.slice(played[q - 1] + 1, played[q]).filter((p) => p.missed).length
    if (gap >= 2) return { kind: 'back', games: gap, week: points[played[q]].week, now, before: before(played[q - 1] + 1) }
  }
  if (games.length <= GAMES) return null
  let way = 0
  let start = 0
  for (let k = GAMES; k < games.length; k++) {
    const moved = v(games[k]) - v(games[k - GAMES])
    const next = Math.abs(moved) >= MOVE || (way && Math.sign(moved) === way && Math.abs(moved) >= HOLD) ? Math.sign(moved) : 0
    if (next && next !== way) start = games[k - GAMES]
    way = next
  }
  // The same way still, and far enough from where it began to be worth saying.
  if (way && (now - v(start)) * way >= HOLD) return { kind: way > 0 ? 'rising' : 'falling', now, from: v(start), week: points[start].week }
  return now < 1 ? { kind: 'waivers' } : { kind: 'steady', now }
}

/** His best and worst week per game, once he'd settled in; null when there's little between them. */
export function highLow({ points }: PlayerTrend): { high: TrendPoint; low: TrendPoint } | null {
  const games = points.filter((p) => p.projected).slice(1)
  if (games.length < 4) return null
  const high = games.reduce((a, b) => (b.perGame > a.perGame ? b : a))
  const low = games.reduce((a, b) => (b.perGame < a.perGame ? b : a))
  return high.perGame >= 3 && high.perGame - low.perGame >= 2 ? { high, low } : null
}

export interface WaiverMove {
  id: string
  rosterId: number
  week: number
  /** Games started and points scored in them: by the team that added him, or by others after the drop. */
  starts: number
  points: number
  /** Those points over what a waiver pickup would have scored. */
  above: number
}

/**
 * The pickups that paid off most and the drops that cost most. Only games a manager started him in
 * count: a quarter of what rostered players score is on the bench. `cuts` is off in a chopped
 * league, where a team that's out releases everyone.
 */
export function waiverMoves(t: Trends, holder: (id: string, week: number) => Holder, cuts = true): { pickups: WaiverMove[]; drops: WaiverMove[] } {
  const pickups: WaiverMove[] = []
  const drops: WaiverMove[] = []
  for (const p of t.players.values()) {
    const runs = stretches(t.weeks, (w) => holder(p.id, w))
    if (runs.length < 2) continue
    const repl = t.replacement(p.pos)
    const started = (list: Stretch[]) => {
      const pts = p.points.filter((x) => x.scored !== null && t.held.get(x.week)?.started.has(p.id) && list.some((r) => x.week >= r.from && x.week <= r.to)).map((x) => x.scored!)
      const points = pts.reduce((a, b) => a + b, 0)
      return { starts: pts.length, points, above: points - repl * pts.length }
    }
    runs.forEach((r, k) => {
      const prev = runs[k - 1]?.holder
      if (typeof r.holder === 'number' && prev === null) pickups.push({ id: p.id, rosterId: r.holder, week: r.from, ...started([r]) })
      if (!cuts || r.holder !== null || typeof prev !== 'number') return
      const later = runs.slice(k + 1).filter((x) => typeof x.holder === 'number')
      // Got him back before anyone else did: no harm done.
      if (later[0]?.holder === prev) return
      drops.push({ id: p.id, rosterId: prev, week: r.from, ...started(later.filter((x) => x.holder !== prev)) })
    })
  }
  const best = (list: WaiverMove[]) => {
    const seen = new Set<string>()
    return list.filter((m) => m.above >= 10).sort((a, b) => b.above - a.above).filter((m) => !seen.has(m.id) && !!seen.add(m.id)).slice(0, 3)
  }
  return { pickups: best(pickups), drops: best(drops) }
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
  const [before, ahead, stats, lineups, absences] = await Promise.all([
    getWeekProjections(league.season, past, defenders, false, true),
    // What's known now about who's back when, as the rankings have it.
    live ? getWeekProjections(league.season, range(currentWeek, endWeek), defenders, true) : new Map<string, PlayerProjections>(),
    getWeekStats(league.season, past, defenders),
    // Without them the lines still stand; who had him just isn't known.
    getLineupWeeks(league.league_id, past).catch(() => null),
    live ? getAbsences(league.season, currentWeek).catch(() => null) : null,
  ])
  const field = new Map(before)
  for (const [id, row] of ahead) field.set(id, { ...field.get(id), ...row })
  const posOf = (id: string) => players.get(id)?.pos ?? '?'
  // Each line is read many times over, so scored once.
  const scored = new Map<string, (number | null)[]>()
  for (const [id, row] of field) scored.set(id, season.map((w) => (row[w] ? scoreStats(row[w]!.stats, scoring) : row[w] === null ? null : 0)))
  const played = new Map<string, Record<number, number>>()
  for (const [id, row] of stats) played.set(id, Object.fromEntries(Object.entries(row).map(([w, line]) => [w, scoreStats(line, scoring)])))
  const odds = live ? availabilityOn(makeScorer(field, scoring), players, currentWeek, absences, null) : null
  const replacement = seasonReplacement(field, league, teams.length, season, posOf)
  const ctx: HistoryCtx = {
    currentWeek,
    endWeek,
    projected: (id, w) => scored.get(id)?.[w - 1] ?? null,
    actual: (id, w) => played.get(id)?.[w] ?? null,
    outlook: odds?.availability && ((id, w) => ({ plays: odds.availability!(id, w).plays, points: odds.proj(id, w) })),
    replacement,
    posOf,
    seasonStart: null,
  }
  const held: Trends['held'] = new Map()
  const had = new Set(teams.flatMap((t) => [...t.active, ...t.reserve, ...t.taxi]))
  for (const [w, rows] of lineups ?? []) {
    const by = new Map<string, number>()
    for (const row of rows) for (const id of row.players) by.set(id, row.roster)
    if (by.size) held.set(w, { by, started: new Set(rows.flatMap((row) => row.starters)) })
    for (const id of by.keys()) had.add(id)
  }
  // A position the league doesn't start has no replacement level, and nothing to be worth.
  const ids = [...field.keys()].filter((id) => players.has(id) && replacement(posOf(id)) > 0)
  return { players: buildTrends(ids, weeks, ctx, (id) => had.has(id)), positions: new Set(ids.map(posOf)), weeks, live, held, replacement }
}
