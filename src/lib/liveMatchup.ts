// A fantasy matchup live, from Sleeper's matchup rows: each starter's points so far (Sleeper's
// own live scoring) plus his projection for the part of his game still to play, and what that
// makes the win chance. Game clocks come from the app's live week (`./live`, ESPN via /api/live).

import type { LiveGame, LiveSnapshot } from '../../shared/live'
import { gameLabel, type LiveWeek } from './live'
import type { SubPicks } from './autoSubs'
import { lineupAt, optimizeLineup, slotAccepts, starterSlots } from './lineup'
import { readyRoster } from './moves'
import { phi, scoreSd } from './power'
import { onPace, weekLock, type Scorer } from './scoring'
import type { League, MatchupRow, Player, PlayerProjections, Team } from './types'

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
      kickoff: 0,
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
  /** Projection for the whole game, as it counts now. */
  proj: number
  /** What he was projected for before kickoff. */
  before: number
  /** Where he finishes on pace (`onPace`): scored so far plus the projection for what's left of the game. */
  live: number
  remaining: number
  game: GameClock | null
  bye: boolean
  /** See `PlayerLive.plays`. */
  plays?: number
  /** See `PlayerLive.late`. */
  late?: true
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
  pos?: string,
  before = proj,
): LiveLine {
  const game = team ? (games.get(team) ?? null) : null
  const bye = byeWeek || (!game && games.size > 0)
  const remaining = bye ? 0 : (game?.remaining ?? 1)
  const f = game?.state === 'in' ? factor : 1
  return { id, actual, proj, before, live: onPace(actual, proj, remaining * f, pos), remaining: remaining * f, game, bye, factor: f }
}

/** A game that's on kicked off no longer ago than this: how far back to read when the kickoff isn't known. */
const GAME_MS = 4 * 3600_000

/**
 * What the news, newest first, says about a player mid-game: 0 if he's out for the rest of
 * it, a share if he might come back, 1 if nothing, or if he's back in. `kickoff` is 0 when
 * the source doesn't say.
 */
export function inGameFactor(news: readonly { title: string; description: string | null; published: number }[], kickoff: number, now = Date.now()): number {
  const since = kickoff || now - GAME_MS
  for (const n of news) {
    if (n.published < since) break
    const text = `${n.title} ${n.description ?? ''}`
    if (/(ruled out|won'?t return|will not return|not return to|out for the (rest of the )?(game|day|night)|carted off|done for the day)/i.test(text)) return 0
    if (/(?<!\b(not|never|yet)\s|n['’]t\s)(returned to|back in|re-?entered) (the |this |\w+day['’]s )?(game|contest|matchup|action)\b/i.test(text)) return 1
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
  return { ...t, actual: t.actual + x.banked, live: t.live + x.banked + x.projected, before: t.before + x.banked + x.projected, variance: t.variance + x.variance }
}

export interface LiveTotal {
  actual: number
  live: number
  /** What the lineup was projected for before its games. */
  before: number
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
  let before = 0
  let variance = 0
  let yetToPlay = 0
  let projected = 0
  let left = 0
  for (const l of lines) {
    actual += l.actual
    live += l.live
    before += l.before
    variance += scoreSd(l.proj, posOf(l.id)) ** 2 * l.remaining * varianceScale
    if (l.remaining > 0 && l.proj > 0) yetToPlay += 1
    projected += l.proj
    left += l.proj * l.remaining
  }
  return { actual, live, before, variance, yetToPlay, share: projected > 0 ? left / projected : 0 }
}

/** Chance `a` finishes ahead of `b`. Once both are final it's 1, 0 or a coin flip on a tie. */
export function liveWinChance(a: LiveTotal, b: LiveTotal): number {
  const v = a.variance + b.variance
  if (v <= 1e-9) return a.live > b.live ? 1 : a.live < b.live ? 0 : 0.5
  return phi((a.live - b.live) / Math.sqrt(v))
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

/** A starter who might sit, and who comes in for him if he does. */
export interface AutoSub {
  /** Chance the starter sits that his own number already leaves out: the sub counts at this share. */
  miss: number
  /** Null when nobody is counted on. */
  line: LiveLine | null
  /** Picked by hand, not assumed. */
  picked: boolean
  /** Everyone on the bench who could be it, best first. */
  options: LiveLine[]
}

export interface Starter {
  slot: string
  line: LiveLine | null
  /** Set in a league with auto-subs, before the game of a starter who might sit. */
  sub?: AutoSub
}

export interface Side {
  team: Team
  starters: Starter[]
  bench: LiveLine[]
  /** The matchup: this week, plus the other week of a two-week round. */
  total: LiveTotal
  extra: RoundExtra | undefined
}

export interface WeekGame {
  sides: [Side, Side]
  /** Chance the first side wins with both lineups as they're set in Sleeper. */
  win: number
  /** Each side's own chance if it sets its best lineup and the other stays as it is; null when that's under a point better. */
  ifBest: [number | null, number | null]
  /** Everyone has played: the result is in. */
  over: boolean
}

/** What a week's game is worked out from. */
export interface WeekCtx {
  league: League
  players: Map<string, Player>
  week: number
  board: { scorer: Scorer; projections: Map<string, PlayerProjections> }
  rows: MatchupRow[]
  games: Map<string, GameClock>
  roundWeeks: number[]
  earlier: Map<number, number>
  factorOf: (id: string) => number
  /** Auto-subs picked by hand. */
  subs?: SubPicks
}

/** Game statuses come out the day before or earlier, so a sub who kicked off longer ago than this before the starter wasn't named for it. */
const SUB_LEAD_MS = 36 * 3600_000

/**
 * The lineup with its auto-subs: in leagues that allow them (`max_subs`), Sleeper moves a chosen
 * bench player in when a starter is inactive, his own game already played or not. Its public API
 * doesn't say who is chosen. So a starter likelier to sit than play is taken to have the best bench
 * player who fits, unless `picks` says otherwise; anyone else has one only if it's picked.
 */
export function subsFor(
  starters: Starter[],
  bench: LiveLine[],
  settings: League['settings'],
  missOf: (line: LiveLine) => number,
  positionsOf: (id: string) => string[],
  picks: SubPicks = {},
): Starter[] {
  const max = Number(settings.max_subs) || 0
  if (!max || settings.best_ball === 1) return starters
  const subs = new Map<string, AutoSub>()
  for (const { slot, line } of starters) {
    if (!line || line.bye || line.game?.state !== 'pre') continue
    const miss = missOf(line)
    if (miss < 0.05) continue
    const at = line.game.kickoff
    const options = bench
      .filter((b) => {
        if (b.bye || !b.game || b.before <= 0 || !slotAccepts(slot, positionsOf(b.id))) return false
        // "Require AutoSub to not play before starter", where the league has it on.
        return settings.sub_start_time_eligibility !== 1 || b.game.kickoff >= at
      })
      .sort((a, b) => b.before - a.before)
    subs.set(line.id, { miss, line: null, picked: picks[line.id] !== undefined, options })
  }
  const used = new Set<string>()
  const give = (s: AutoSub, line: LiveLine | undefined) => {
    if (!line || used.size >= max) return
    s.line = line
    used.add(line.id)
  }
  for (const [id, s] of subs) {
    if (!picks[id]) continue
    const line = s.options.find((o) => o.id === picks[id] && !used.has(o.id))
    // No longer on that bench: back to the assumption.
    if (line) give(s, line)
    else s.picked = false
  }
  const kickoffs = new Map(starters.flatMap((s) => (s.line?.game ? [[s.line.id, s.line.game.kickoff] as const] : [])))
  for (const [id, s] of [...subs].sort((a, b) => b[1].miss - a[1].miss)) {
    if (s.picked || s.miss <= 0.5) continue
    give(s, s.options.find((o) => !used.has(o.id) && o.game!.kickoff >= kickoffs.get(id)! - SUB_LEAD_MS))
  }
  return starters.map((s) => (s.line && subs.has(s.line.id) ? { ...s, sub: subs.get(s.line.id) } : s))
}

/** A lineup's total with each auto-sub's points in it, at the chance he's needed. Points so far stay Sleeper's own. */
function withSubs(t: LiveTotal, starters: Starter[], posOf: (id: string) => string): LiveTotal {
  const out = { ...t }
  for (const { line, sub } of starters) {
    if (!line || !sub?.line) continue
    const { miss, line: s } = sub
    out.live += miss * s.live
    out.before += miss * s.before
    out.variance += miss * scoreSd(s.proj, posOf(s.id)) ** 2 * s.remaining * varianceScale
    // Until he's needed it's still the starter's place, counted once.
    if (line.proj <= 0 && s.remaining > 0 && s.proj > 0) out.yetToPlay += 1
  }
  return out
}

const isSet = (starters: string[] | null | undefined) => !!starters?.some((id) => id && id !== '0')

/**
 * The lineup each team has set this week: its matchup row's. Sleeper's roster can still have last
 * week's, so it only stands in while the row has none.
 */
export function withLineups(teams: Team[], rows: MatchupRow[] | null | undefined): Team[] {
  if (!rows?.length) return teams
  const byId = new Map(rows.map((r) => [r.roster_id, r.starters]))
  return teams.map((t) => {
    const starters = byId.get(t.rosterId)
    return isSet(starters) ? { ...t, starters: starters! } : t
  })
}

/** One team's week, and its total had it set its best lineup. */
export function sideFor(team: Team, ctx: WeekCtx): { side: Side; best: LiveTotal } {
  const { league, players, week, board, games } = ctx
  const { scorer } = board
  const slots = starterSlots(league.roster_positions)
  const posOf = (id: string) => players.get(id)?.pos ?? '?'
  const positionsOf = (id: string) => players.get(id)?.positions ?? []
  const bestBall = league.settings.best_ball === 1
  const later = ctx.roundWeeks.filter((w) => w > week)

  const row = ctx.rows.find((r) => r.roster_id === team.rosterId)
  const [asSet] = withLineups([team], ctx.rows)
  // A best lineup can use a player who only has to be moved off IR. In best ball he scores nothing until he is.
  const roster = bestBall ? team.active : readyRoster(team, week, scorer.points, players, league.settings)
  const ideal = lineupAt(roster, week, {
    slots, points: scorer.points, positionsOf, lock: weekLock(scorer, asSet, bestBall),
  })
  const bestIds = ideal.slots.map((s) => s.playerId)
  const set = bestBall ? bestIds : (asSet.starters ?? [])
  const lineOf = (id: string): LiveLine => ({
    ...liveLine(
      id,
      row?.players_points?.[id] ?? 0,
      // The whole game's projection; on the field, he's playing, whatever his tag said.
      scorer.live(id)?.proj ?? scorer.proj(id, week),
      players.get(id)?.team,
      games,
      board.projections.get(id)?.[week] === null,
      ctx.factorOf(id),
      posOf(id),
      scorer.live(id)?.before,
    ),
    plays: scorer.live(id)?.plays,
    late: scorer.live(id)?.late,
  })
  const asPicked = slots.map((slot, i): Starter => {
    const id = set[i]
    return { slot, line: id && id !== '0' ? lineOf(id) : null }
  })
  const sidelined = new Set([...team.reserve, ...team.taxi, ...set])
  const bench = (row?.players ?? []).filter((id) => !sidelined.has(id)).map(lineOf)
  bench.sort((a, b) => b.actual - a.actual || b.proj - a.proj)
  // Lineup Lab's number for a man who may sit is already at his odds of playing; Sleeper's isn't, until he's at zero.
  const missOf = (l: LiveLine) => {
    const atOdds = l.proj <= 0 || l.plays !== undefined || !!scorer.detail(l.id, week)
    return atOdds ? 1 - (l.plays ?? players.get(l.id)?.week?.plays ?? 1) : 0
  }
  const starters = subsFor(asPicked, bench, league.settings, missOf, positionsOf, ctx.subs)
  // A two-week round: the earlier week's points and the later week's projection count too.
  const extra = roundExtra(ctx.earlier.get(team.rosterId) ?? 0, later, slots, roster, scorer.points, positionsOf, posOf)
  const totalOf = (lines: (LiveLine | null)[]) => withRound(liveTotal(lines.filter((l) => l !== null), posOf), extra)
  const total = withSubs(totalOf(starters.map((s) => s.line)), starters, posOf)
  if (bestBall) {
    // Sleeper's score is the best lineup so far, and anyone still to play can break into it.
    total.actual = (row?.points ?? 0) + (extra?.banked ?? 0)
    total.yetToPlay += bench.filter((l) => l.remaining > 0 && l.proj > 0).length
  }
  const best = bestBall ? total : totalOf(bestIds.map((id) => (id ? lineOf(id) : null)))
  // With a sub behind a doubtful starter, the lineup as set can be the best there is.
  return { side: { team, starters, bench, extra, total }, best: total.live > best.live ? total : best }
}

/** Everyone in these lineups has played: their scores are in. */
export const allPlayed = (sides: Side[]) =>
  sides.every((s) => s.total.yetToPlay === 0 && s.total.variance <= 1e-9) &&
  sides.some((x) => x.starters.some((s) => s.line?.game && s.line.game.state !== 'pre'))

/**
 * This week's game between two teams, the one answer My team and Matchup both show. The
 * lineups are the ones set in Sleeper, the points so far Sleeper's own. In best ball nobody
 * sets one: it's the best lineup on pace, which ends up the best one after the fact.
 */
export function gameFor(pair: [Team, Team], ctx: WeekCtx): WeekGame {
  const [a, b] = pair.map((t) => sideFor(t, ctx))
  const ifBest = (me: typeof a, them: typeof a) => (me.best.live - me.side.total.live < 0.995 ? null : liveWinChance(me.best, them.side.total))
  return {
    sides: [a.side, b.side],
    win: liveWinChance(a.side.total, b.side.total),
    ifBest: [ifBest(a, b), ifBest(b, a)],
    over: allPlayed([a.side, b.side]),
  }
}

/** A win chance in words: never 0% or 100% while there's football left to play. */
export const winLabel = (x: number, over = false) => (!over && x >= 0.995 ? '>99%' : !over && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)

/** The end of a game: each side's last player still to finish (null: nobody), and the first side's lead. */
export interface LastPlayers {
  left: [string | null, string | null]
  lead: number
}

/** Set once at most one player is left on either side, so the game comes down to him. Not in best ball, nor with a week of the round to come. */
export function lastPlayers(g: WeekGame, bestBall: boolean): LastPlayers | null {
  if (bestBall || g.over || g.sides.some((s) => s.extra?.projected)) return null
  const left = g.sides.map((s) => s.starters.flatMap(({ line, sub }) => [line, sub?.line].flatMap((l) => (l && l.remaining > 0 && l.proj > 0 ? [l.id] : []))))
  if (left.some((ids) => ids.length > 1) || !left.flat().length) return null
  return { left: [left[0][0] ?? null, left[1][0] ?? null], lead: Math.round((g.sides[0].total.actual - g.sides[1].total.actual) * 100) / 100 }
}
