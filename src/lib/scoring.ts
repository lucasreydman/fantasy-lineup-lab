import { gameFacts, lazerLines, propsFor, type Detail, type Lazer } from './lazer'
import { gameFor, type GameState, type LiveGame, type LiveWeek } from './live'
import type { WeekLock } from './lineup'
import type { OddsCtx } from './odds'
import type { Player, PlayerProjections, Team } from './types'

/**
 * Score a stat line with a league's scoring settings. Sleeper projection stat
 * keys share names with scoring_settings keys (rec, rec_yd, pts_allow_14_20, ...),
 * so a league's points are the dot product of the two.
 */
export function scoreStats(
  stats: Record<string, number>,
  scoring: Record<string, number>,
): number {
  let pts = 0
  for (const key in scoring) {
    const v = stats[key]
    if (v) pts += v * scoring[key]
  }
  return Math.round(pts * 100) / 100
}

export type PointsFn = (playerId: string, week: number) => number

export type ProjectionMode = 'sleeper' | 'lab'

/** Where a player's current week stands. */
export interface PlayerLive {
  state: GameState
  game: LiveGame
  /** Points scored so far. */
  actual: number
  /** The whole game's projection as it counts now: zero once he's ruled out. */
  proj: number
  /** What he was projected for before kickoff, whatever has happened to him since. */
  before: number
  /** `before` was only worked out after kickoff, so once he's done there's nothing to hold his score against. */
  late?: true
  /** Points still expected from the part of the game left to play. */
  ahead: number
  /** Where the week is expected to end: scored so far plus what's still to come. */
  total: number
  /** Before kickoff, a player last known to be out: his chance of being back for it. */
  plays?: number
}

export interface Scorer {
  /**
   * A player's points for a week. For the week in progress that's live: the projection
   * until kickoff, points so far plus the projection for the time left during the game,
   * and the actual score once it's final.
   */
  points: PointsFn
  /** The pre-game projection, whatever has happened since. */
  proj: PointsFn
  /** The pre-game projection for a player who's on the field: no discount for the chance he sits. */
  ifPlays: PointsFn
  /** Points still to come: the same as `points`, minus whatever is already on the board this week. */
  ahead: PointsFn
  /** Chance he plays a later week and the share he keeps if he does: LAZER's own, or on Sleeper's numbers the availability layer's. */
  availability?: (playerId: string, week: number) => { plays: number; kept: number }
  /** The points a later week adds for covering a hurt starter, when the availability layer is on; already in its `points`. */
  covers?: (playerId: string, week: number) => number
  /** How one player-week came about; null in Sleeper mode. */
  detail: (playerId: string, week: number) => Detail | null
  /** In Sleeper mode, what `detail` leaves out: his stat line and the betting lines on it, for his card. */
  card?: (playerId: string, week: number) => Detail | null
  /** The current week for a player whose team plays in it; null without live data or on a bye. */
  live: (playerId: string) => PlayerLive | null
  /** Share of a player's game still to be played in a week: 1 unless it's the live week and he's kicked off. */
  left: (playerId: string, week: number) => number
  /** The books have his lines up for that week, beyond a touchdown price, which nearly everyone gets. */
  priced?: (playerId: string, week: number) => boolean
  /** The week `live` describes, if there is one. */
  liveWeek: number | null
}

const plain = (x: number): Detail => ({ points: x, sleeper: x, ifPlays: x, healthy: x, steps: [] })

/** LAZER, and what goes beside it. */
export interface Source {
  lazer: Lazer | null
  players: Map<string, Player>
  /** The books' lines on players, for show: no number here depends on them. */
  odds?: OddsCtx | null
  /** The numbers are LAZER's. Without it they're Sleeper's, and LAZER only says what the books and the forecast have on his game. */
  lab: boolean
}

export function makeScorer(projections: Map<string, PlayerProjections>, scoring: Record<string, number>, source?: Source): Scorer {
  const propsOf = (id: string, week: number) => (source?.odds?.week === week ? (source.odds.propsById.get(id) ?? {}) : null)
  const flat = { live: () => null, left: () => 1, liveWeek: null }
  if (source?.lab) {
    if (!source.lazer) throw new Error("LAZER's projections aren't in")
    const { detail, availability, priced } = lazerLines(source.lazer, source.players, projections, scoring, propsOf)
    const points: PointsFn = (id, week) => detail(id, week).points
    return { points, proj: points, ahead: points, ifPlays: (id, week) => detail(id, week).ifPlays, detail, availability, priced, ...flat }
  }
  const cache = new Map<string, number>()
  const points: PointsFn = (id, week) => {
    const key = `${id}:${week}`
    let x = cache.get(key)
    if (x === undefined) {
      const wk = projections.get(id)?.[week]
      cache.set(key, (x = wk ? scoreStats(wk.stats, scoring) : 0))
    }
    return x
  }
  return {
    points, proj: points, ifPlays: points, ahead: points, ...flat,
    detail: () => null,
    card: (id, week) => {
      const wk = projections.get(id)?.[week]
      if (!wk) return null
      const market = source && gameFacts(source.lazer, source.players.get(id), week, propsFor(source.lazer, id, week, propsOf))
      return { ...plain(points(id, week)), stats: wk.stats, ...(market && { market }) }
    },
  }
}

/**
 * A team's lock for the week in progress: who's already kicked off, and the lineup they
 * were set in. None in best ball, where the best lineup is picked after the fact.
 */
export function weekLock(scorer: Scorer, team: Team, bestBall = false): WeekLock | null {
  // No lineup on file (Sleeper has none until one is set): there's nothing to lock anyone into.
  if (scorer.liveWeek === null || bestBall || !team.starters?.some((id) => id && id !== '0')) return null
  return { week: scorer.liveWeek, set: team.starters ?? [], started: (id) => (scorer.live(id)?.state ?? 'pre') !== 'pre' }
}

const r2 = (x: number) => Math.round(x * 100) / 100

/**
 * A player's finish on pace: his points plus his projection for the share of the game left.
 * A defense starts with its shutout points and gives them back, so its number leans from
 * the projection to the scoreboard as the clock runs instead of adding the two.
 */
export const onPace = (actual: number, proj: number, left: number, pos: string | undefined) =>
  pos === 'DEF' ? actual * (1 - left) + proj * left : actual + proj * left

/** A live line once news from the game is counted: `factor` is the share of what's left he's still good for (`inGameFactor`). */
export const withNews = (lv: PlayerLive, factor: number): PlayerLive =>
  lv.state !== 'live' || factor >= 1 ? lv : { ...lv, ahead: r2(lv.ahead * factor), total: r2(lv.actual + (lv.total - lv.actual) * factor) }

/**
 * The two numbers a player's week shows, by where his game stands. Before: his projection.
 * During: his points, and where he's headed. After: his points, and what he'd been projected for.
 */
export function weekNumbers(state: GameState, x: { actual: number; before: number; total: number; late?: true }): { main: number; note: string } {
  if (state === 'pre') return { main: x.total, note: 'proj' }
  return { main: x.actual, note: state === 'live' ? `pace\u00a0${x.total.toFixed(1)}` : x.late ? '' : `proj\u00a0${x.before.toFixed(1)}` }
}

/**
 * Lay the week in progress over a scorer. Before kickoff nothing changes. During a game a
 * player has what he's scored plus his projection for the share of the game left; at the
 * final whistle he has what he scored, and a player who never got on the field has zero.
 */
export function withLive(
  base: Scorer,
  live: LiveWeek | null | undefined,
  players: Map<string, Player>,
  scoring: Record<string, number>,
): Scorer {
  if (!live) return base
  const cache = new Map<string, PlayerLive | null>()
  const at = (id: string): PlayerLive | null => {
    let hit = cache.get(id)
    if (hit !== undefined) return hit
    const p = players.get(id)
    const game = gameFor(live, id, p?.team ?? (p?.pos === 'DEF' ? id : null))
    if (!game) hit = null
    else {
      const line = live.stats.get(id)
      // Someone on the field is playing, whatever his tag said.
      const onField = game.state !== 'pre' && (line?.gp ?? 0) > 0
      const proj = onField ? base.ifPlays(id, live.week) : base.proj(id, live.week)
      // The number shown going in, his chance of sitting out included. Ruled out since, that's gone: what he'd have scored healthy.
      const before = base.proj(id, live.week) || (onField ? (base.detail(id, live.week)?.healthy ?? 0) : 0)
      const actual = game.state === 'pre' || !line ? 0 : scoreStats(line, scoring)
      const left = game.state === 'pre' ? 1 : game.state === 'final' ? 0 : game.left
      const ahead = r2(proj * left)
      const total = game.state === 'pre' ? proj : r2(onPace(actual, proj, left, p?.pos))
      // His tag is about his last game: the odds he's back for this one are in the number.
      const plays = game.state === 'pre' ? (base.availability?.(id, live.week).plays ?? 1) : 1
      hit = { state: game.state, game, actual, proj, before, ahead, total, ...(plays < 1 && { plays }), ...(base.detail(id, live.week)?.late && { late: true }) }
    }
    cache.set(id, hit)
    return hit
  }
  return {
    ...base,
    points: (id, week) => (week === live.week ? (at(id)?.total ?? base.points(id, week)) : base.points(id, week)),
    ahead: (id, week) => (week === live.week ? (at(id)?.ahead ?? base.points(id, week)) : base.points(id, week)),
    live: at,
    left: (id, week) => {
      if (week !== live.week) return 1
      const now = at(id)
      return !now || now.state === 'pre' ? 1 : now.state === 'final' ? 0 : now.game.left
    },
    liveWeek: live.week,
  }
}
