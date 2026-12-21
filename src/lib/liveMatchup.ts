// A fantasy matchup live, from Sleeper's matchup rows: each starter's points so far (Sleeper's
// own live scoring) plus his projection for the part of his game still to play, and what that
// makes the win chance. Game clocks come from the app's live week (`./live`, ESPN via /api/live).

import type { LiveGame, LiveSnapshot } from '../../shared/live'
import { gameLabel, type LiveWeek } from './live'
import { optimizeLineup } from './lineup'
import { phi, scoreSd } from './power'

/** One NFL game as a matchup sees it. */
export interface GameClock {
  state: 'pre' | 'in' | 'post'
  /** Share of the game still to play, 0 to 1. */
  remaining: number
  /** "Final", "Q3 5:12", "Half", or the kickoff in local time. */
  label: string
  kickoff: number
}

export function clockOf(g: LiveGame): GameClock {
  const state = g.state === 'live' ? 'in' : g.state === 'final' ? 'post' : 'pre'
  const label = g.state === 'final' ? (g.period > 4 ? 'Final/OT' : 'Final') : gameLabel(g) || (g.state === 'pre' ? 'Not started' : 'Live')
  return { state, remaining: state === 'post' ? 0 : state === 'pre' ? 1 : g.left, label, kickoff: g.kickoff }
}

/** Every team's game from the app's live week, by team. */
export function clocksFrom(live: LiveWeek): Map<string, GameClock> {
  const out = new Map<string, GameClock>()
  for (const [team, g] of live.games) out.set(team, clockOf(g))
  return out
}

const cache = new Map<string, { at: number; p: Promise<Map<string, GameClock>> }>()

/**
 * Every NFL team's game in a week, by Sleeper abbreviation: ESPN's scoreboard through
 * /api/live, or Sleeper's schedule if that's down (which knows only started and finished,
 * so a game on counts as half played). A copy is kept 30 seconds.
 */
export function getGameClocks(season: string, week: number): Promise<Map<string, GameClock>> {
  const key = `${season}:${week}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 30_000) return hit.p
  const p = fromScoreboard(season, week)
    .catch(() => fromSleeper(season, week))
    .catch((e) => {
      cache.delete(key)
      throw e
    })
  cache.set(key, { at: Date.now(), p })
  return p
}

async function fromScoreboard(season: string, week: number): Promise<Map<string, GameClock>> {
  const res = await fetch(`/api/live?season=${season}&week=${week}`)
  if (!res.ok) throw new Error(`Scores failed (${res.status})`)
  const data = (await res.json()) as LiveSnapshot
  const out = new Map<string, GameClock>()
  for (const g of data.games ?? []) {
    const c = clockOf(g)
    out.set(g.home, c)
    out.set(g.away, c)
  }
  if (!out.size) throw new Error('No games')
  return out
}

async function fromSleeper(season: string, week: number): Promise<Map<string, GameClock>> {
  const res = await fetch(`https://api.sleeper.app/schedule/nfl/regular/${season}`)
  if (!res.ok) throw new Error(`Sleeper schedule failed (${res.status})`)
  const games = (await res.json()) as { week: number; status: string; date: string; home: string; away: string }[]
  const out = new Map<string, GameClock>()
  for (const g of games ?? []) {
    if (g.week !== week) continue
    const state = g.status === 'complete' ? 'post' : g.status === 'in_game' || g.status === 'in_progress' ? 'in' : 'pre'
    const game: GameClock = {
      state,
      remaining: state === 'post' ? 0 : state === 'in' ? 0.5 : 1,
      // The schedule has the day but no kickoff time, so a game to come just says so.
      label: state === 'post' ? 'Final' : state === 'in' ? 'Live' : 'Not started',
      kickoff: Date.parse(g.date) || 0,
    }
    out.set(g.home, game)
    out.set(g.away, game)
  }
  return out
}

export interface LiveLine {
  id: string
  /** What's left of his projection counts at this share: 0 once he's out of the game, less when he's questionable to return. */
  factor: number
  /** Points scored so far (Sleeper's live number, the league's scoring). */
  actual: number
  /** Projection for the whole game. */
  proj: number
  /** Scored so far plus the projection for what's left of the game. */
  live: number
  remaining: number
  game: GameClock | null
  bye: boolean
}

/**
 * One player's live line. A player whose team has no game this week is on a bye and is
 * done at what he has. `factor` scales what's left of his game (an in-game injury).
 */
export function liveLine(
  id: string,
  actual: number,
  proj: number,
  team: string | null | undefined,
  games: Map<string, GameClock>,
  byeWeek: boolean,
  factor = 1,
): LiveLine {
  const game = team ? (games.get(team) ?? null) : null
  const bye = byeWeek || (!game && games.size > 0)
  const remaining = bye ? 0 : (game?.remaining ?? 1)
  const f = game?.state === 'in' ? factor : 1
  return { id, actual, proj, live: actual + proj * remaining * f, remaining: remaining * f, game, bye, factor: f }
}

/** What the news says about a player mid-game: 0 if he's out for the rest of it, a share if he might come back, 1 if nothing. */
export function inGameFactor(news: readonly { title: string; description: string | null; published: number }[], kickoff: number): number {
  for (const n of news) {
    if (n.published < kickoff) break
    const text = `${n.title} ${n.description ?? ''}`
    if (/(ruled out|won'?t return|will not return|not return to|out for the (rest of the )?(game|day|night)|carted off|done for the day)/i.test(text)) return 0
    if (/doubtful to return/i.test(text)) return 0.2
    if (/questionable to return/i.test(text)) return 0.5
  }
  return 1
}

/** The rest of a two-week playoff round: points from its earlier week, and the projection for its later one. */
export interface RoundExtra {
  banked: number
  projected: number
  variance: number
}

/** A team's live total with the other week of a two-week round folded in. */
export function withRound(t: LiveTotal, x: RoundExtra | undefined): LiveTotal {
  if (!x) return t
  return { ...t, actual: t.actual + x.banked, live: t.live + x.banked + x.projected, variance: t.variance + x.variance }
}

export interface LiveTotal {
  actual: number
  live: number
  /** Variance of the projected final: only the part of each game still to play can move. */
  variance: number
  /** Starters still to play or mid-game. */
  yetToPlay: number
  /** Share of the lineup's projection still to be played. */
  share: number
}

/**
 * Scale on the spread of what's left to play. Backtested on 2,503 real matchups (31
 * leagues, 2025 and 2026 Weeks 1-14) at five points in the week, from before kickoff to
 * Monday night with the real kickoff times: the win chance is calibrated as is (a 75%
 * favourite won 71-77% of the time at every snapshot), and the best-fitting scale, 1.05,
 * beat 1 by a rounding error, so it stays 1. Scaling the projections by position made
 * no difference either.
 */
export const varianceScale = 1

export function liveTotal(lines: LiveLine[], posOf: (id: string) => string): LiveTotal {
  let actual = 0
  let live = 0
  let variance = 0
  let yetToPlay = 0
  let projected = 0
  let left = 0
  for (const l of lines) {
    actual += l.actual
    live += l.live
    variance += scoreSd(l.proj, posOf(l.id)) ** 2 * l.remaining * varianceScale
    if (l.remaining > 0 && l.proj > 0) yetToPlay += 1
    projected += l.proj
    left += l.proj * l.remaining
  }
  return { actual, live, variance, yetToPlay, share: projected > 0 ? left / projected : 0 }
}

/** Chance `a` finishes ahead of `b`. Once both are final it's 1, 0 or a coin flip on a tie. */
export function liveWinChance(a: LiveTotal, b: LiveTotal): number {
  const v = a.variance + b.variance
  if (v <= 1e-9) return a.live > b.live ? 1 : a.live < b.live ? 0 : 0.5
  return phi((a.live - b.live) / Math.sqrt(v))
}

/** A roster's starters this week as live lines, from Sleeper's matchup row. */
export function rowLines(
  row: { starters: string[] | null; players_points: Record<string, number> | null },
  points: (id: string, week: number) => number,
  teamOf: (id: string) => string | null | undefined,
  isBye: (id: string) => boolean,
  week: number,
  games: Map<string, GameClock>,
  factorOf: (id: string) => number = () => 1,
): LiveLine[] {
  return (row.starters ?? [])
    .filter((id) => id && id !== '0')
    .map((id) => liveLine(id, row.players_points?.[id] ?? 0, points(id, week), teamOf(id), games, isBye(id), factorOf(id)))
}

/**
 * The other week of a two-week round for one team: the points from its earlier week, and
 * the projection (best lineup) and spread for its later week.
 */
export function roundExtra(
  banked: number,
  laterWeeks: number[],
  slots: string[],
  active: string[],
  points: (id: string, week: number) => number,
  positionsOf: (id: string) => string[],
  posOf: (id: string) => string,
): RoundExtra | undefined {
  if (!banked && !laterWeeks.length) return undefined
  let projected = 0
  let variance = 0
  for (const w of laterWeeks) {
    const lu = optimizeLineup(slots, active.map((id) => ({ id, positions: positionsOf(id), points: points(id, w) })))
    projected += lu.total
    for (const s of lu.slots) if (s.playerId) variance += scoreSd(s.points, posOf(s.playerId)) ** 2 * varianceScale
  }
  return { banked, projected, variance }
}
