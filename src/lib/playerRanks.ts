// Player rankings by value over replacement, sized to the league.
//
// Raw points can't compare a quarterback to a receiver: every team starts one QB and
// there are thirty of them, so the 12th-best is nearly free. What a player is worth is
// what he scores above the best player at his position who doesn't start anywhere in the
// league. That line moves with the league: ten teams starting 2 RB + 2 flex start about
// 25 running backs; twelve teams start about 30, so the bar drops and depth gains value.
//
// For each week in the window:
//   1. fill every team's starting slots league-wide, best projections first: the fixed
//      slots (QB, RB, ...), then each flex from whoever is left that fits it
//   2. the count at each position is that week's starters; the next man up is replacement
// Averaged over the weeks, that gives each position its starter count and replacement
// points. A player's value is his points above replacement in the games he plays (on his
// bye you start the replacement, so a bye costs nothing extra).
//
// A projected edge is then discounted by how much of it has actually shown up (see
// EDGE_KEPT): a kicker projected two points over replacement next month is worth a
// fraction of a running back projected the same.
//
// Grades are the familiar ones: WR1 = the top `teams` receivers, WR2 the next `teams`.
// Tiers are natural breaks in value (Fisher-Jenks), with a cap on how wide a tier can be.

import { SLOT_ELIGIBILITY } from './lineup'
import type { PointsFn, Scorer } from './scoring'

/** Rank on the whole window's value, or on value per game played. */
export type Basis = 'total' | 'game'

export interface RankInput {
  /** Teams in the league. */
  teams: number
  /** One team's starting slots. */
  slots: string[]
  weeks: number[]
  /** Every player worth considering (rostered or not). */
  ids: string[]
  points: PointsFn
  posOf: (id: string) => string
  basis?: Basis
  /** Share of an edge over replacement that counts, by position, week and player (default: all of it). */
  reliability?: (pos: string, week: number, id: string) => number
  /**
   * Chance a player plays in a given week (default: certain). `points` already has it in, so
   * the per-game numbers divide by the games he's expected to play, not the games on his
   * schedule. The total (`vor`) doesn't use it.
   */
  plays?: (id: string, week: number) => number
  /** Weeks where nothing (or less) is a result, not a bye or an absence: it counts as a game (default: none). */
  scored?: (id: string, week: number) => boolean
  /**
   * Share of a player's game in a given week that's still to be played (default: all of
   * it): 1 before kickoff, 0 once it's final. `points` stays the full-game projection, so
   * who starts and what replacement scores are worked out on whole games. A player's rate
   * per game comes from what's still to be played (a finished game says nothing about the
   * games ahead, however big it was), and his total is that rate over every game he has from
   * the first week on, played yet or not: kickoff times don't give anyone an extra game.
   */
  left?: (id: string, week: number) => number
}


/**
 * How much of a projected edge over replacement has shown up in results: [the week being
 * played, later weeks]. Measured on Sleeper projections against actuals, 2025 Weeks 1-18
 * and 2026 Weeks 1-11, for the players a 10-team league starts or benches: the slope of
 * points over replacement scored on points over replacement projected, that week, and
 * averaged over the following five (a week missed counts as replacement level). Later
 * weeks use this week's projection as the stand-in for the forward one, which is hardest
 * on defenses, whose projection is mostly the matchup.
 *   same week:  QB 0.88  RB 0.99  WR 0.98  TE 1.07  K 0.63  DEF 1.07
 *   next five:  QB 0.48  RB 0.70  WR 0.79  TE 0.96  K 0.23  DEF 0.14
 */
export const EDGE_KEPT: Record<string, [now: number, later: number]> = {
  QB: [0.88, 0.48], RB: [0.99, 0.7], WR: [0.98, 0.79], TE: [1, 0.96], K: [0.63, 0.23], DEF: [1, 0.14],
}

/** The measured discount, for rankings made in `currentWeek`. */
export const edgeReliability = (currentWeek: number) => (pos: string, week: number) =>
  EDGE_KEPT[pos]?.[week <= currentWeek ? 0 : 1] ?? 1

/** The same for a live board: points already scored count in full, only the part of the game still to play is discounted. */
export const liveReliability = (currentWeek: number, left: NonNullable<RankInput['left']>) => {
  const kept = edgeReliability(currentWeek)
  return (pos: string, week: number, id: string) => 1 - left(id, week) * (1 - kept(pos, week))
}

/** Chance a player plays: this week his odds in the projection, later weeks how likely he is to be back. */
export const chanceToPlay = (scorer: Pick<Scorer, 'proj' | 'ifPlays' | 'availability'>, currentWeek: number) => (id: string, week: number) => {
  if (week > currentWeek) return scorer.availability?.(id, week).plays ?? 1
  const back = scorer.availability?.(id, week).plays ?? 1
  if (back < 1) return back
  const full = scorer.ifPlays(id, week)
  return full > 0 ? scorer.proj(id, week) / full : 1
}

export interface ReturnOdds {
  week: number
  /** Chance he plays that week. */
  plays: number
  /** More likely than not. */
  likely: boolean
}

/**
 * When a player who's out should be back: the first of `weeks` he's more likely than not to
 * play, else the last one he has a game in, with his odds. Null for a hurt player whose odds
 * aren't measured (a kicker, a tag Sleeper doesn't have yet), or with no game left.
 */
export function returnOdds(scorer: Pick<Scorer, 'proj' | 'availability'>, id: string, weeks: number[], hurt: boolean): ReturnOdds | null {
  let last: ReturnOdds | null = null
  for (const week of weeks) {
    const plays = scorer.availability?.(id, week).plays ?? 1
    if (scorer.proj(id, week) <= 0 || (hurt && plays === 1)) continue
    last = { week, plays, likely: plays >= 0.5 }
    if (last.likely) break
  }
  return last
}

export type Shade = 'High-end' | 'Mid' | 'Low-end'
const SHADES: Shade[] = ['High-end', 'Mid', 'Low-end']

/** Top, middle or bottom third of a band of `teams` players: in a 10-team league RB1-4 are high-end RB1s, RB5-7 mid, RB8-10 low-end. */
export const shadeOf = (posRank: number, teams: number): Shade =>
  SHADES[Math.min(2, Math.floor((((posRank - 1) % teams) * 3) / teams))]

export interface PositionMath {
  pos: string
  /** Players at this position starting league-wide in a typical week. */
  starters: number
  /** Of those, how many are in the position's own slots; the rest come through flexes. */
  fixed: number
  /** Projected points a week of the best player who starts nowhere. */
  replacement: number
}

export interface PlayerRank {
  id: string
  pos: string
  /** Projected points over the window. */
  total: number
  /** Games in the window he's expected to play: one he has a 10% chance of playing is 0.1. */
  games: number
  /** Projected points per game played. */
  ppg: number
  /** Points over replacement across the window, each week discounted by how reliable the edge is. */
  vor: number
  /** The same, per game played. */
  vorPerGame: number
  /** The number he's ranked on: `vor` or `vorPerGame`. */
  value: number
  rank: number
  posRank: number
  /** 1 = WR1 (top `teams` at the position), 2 = WR2, ... */
  grade: number
  /** Where in that band he sits: its top, middle or bottom third. */
  shade: Shade
  /** Inside the position's league-wide starter count. */
  starter: boolean
  /** Natural-break tier across all positions / within his own; null past the ranked pool. */
  tier: number | null
  posTier: number | null
}

export interface PlayerRankings {
  players: PlayerRank[]
  byId: Map<string, PlayerRank>
  positions: PositionMath[]
  teams: number
  weeks: number[]
  basis: Basis
}

const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
const orderOf = (pos: string) => (ORDER.indexOf(pos) < 0 ? ORDER.length : ORDER.indexOf(pos))
const r2 = (x: number) => Math.round(x * 100) / 100

/**
 * How many of each position start across the league, and what the next man up scores.
 * Slots are filled most-restrictive first, so a flex takes the best players left over.
 */
export function leagueStarters(input: Omit<RankInput, 'basis'>): PositionMath[] {
  const { teams, slots, weeks, ids, points, posOf } = input
  const slotCount = new Map<string, number>()
  for (const s of slots) if (SLOT_ELIGIBILITY[s]) slotCount.set(s, (slotCount.get(s) ?? 0) + 1)
  const slotTypes = [...slotCount.keys()].sort((a, b) => SLOT_ELIGIBILITY[a].length - SLOT_ELIGIBILITY[b].length)
  const startable = new Set(slotTypes.flatMap((s) => SLOT_ELIGIBILITY[s]))

  const startersSum = new Map<string, number>()
  const replSum = new Map<string, number>()
  for (const w of weeks) {
    const lists = new Map<string, number[]>()
    for (const id of ids) {
      const pos = posOf(id)
      if (!startable.has(pos)) continue
      const pts = points(id, w)
      if (pts <= 0) continue
      let list = lists.get(pos)
      if (!list) lists.set(pos, (list = []))
      list.push(pts)
    }
    for (const list of lists.values()) list.sort((a, b) => b - a)
    const taken = new Map<string, number>()
    for (const slot of slotTypes) {
      const fits = SLOT_ELIGIBILITY[slot]
      for (let n = slotCount.get(slot)! * teams; n > 0; n--) {
        let best: string | null = null
        let bestPts = 0
        for (const pos of fits) {
          const pts = lists.get(pos)?.[taken.get(pos) ?? 0] ?? 0
          if (pts > bestPts) {
            best = pos
            bestPts = pts
          }
        }
        if (!best) break
        taken.set(best, (taken.get(best) ?? 0) + 1)
      }
    }
    for (const [pos, list] of lists) {
      const n = taken.get(pos) ?? 0
      startersSum.set(pos, (startersSum.get(pos) ?? 0) + n)
      replSum.set(pos, (replSum.get(pos) ?? 0) + (list[n] ?? 0))
    }
  }

  const W = Math.max(1, weeks.length)
  return [...startersSum.keys()]
    .sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b))
    .map((pos) => ({
      pos,
      starters: Math.round(startersSum.get(pos)! / W),
      fixed: (slotCount.get(pos) ?? 0) * teams,
      replacement: r2((replSum.get(pos) ?? 0) / W),
    }))
    .filter((p) => p.starters > 0)
}

/**
 * Split values (sorted high to low) into tiers at their natural breaks: the fewest
 * groups, chosen to minimise the spread inside each, such that no tier is wider than
 * `band(its best value)`. Returns each value's tier, starting at 1.
 */
export function naturalTiers(values: number[], band: (top: number) => number, maxTiers = 24): number[] {
  const n = values.length
  if (n === 0) return []
  const s1 = [0]
  const s2 = [0]
  for (const v of values) {
    s1.push(s1[s1.length - 1] + v)
    s2.push(s2[s2.length - 1] + v * v)
  }
  // Squared spread of values[i..j] around their mean.
  const cost = (i: number, j: number) => {
    const sum = s1[j + 1] - s1[i]
    return s2[j + 1] - s2[i] - (sum * sum) / (j - i + 1)
  }
  const fits = (starts: number[]) =>
    starts.every((start, k) => values[start] - values[(starts[k + 1] ?? n) - 1] <= band(values[start]) + 1e-9)
  const label = (starts: number[]) => {
    const out = new Array<number>(n)
    starts.forEach((start, k) => {
      for (let i = start; i < (starts[k + 1] ?? n); i++) out[i] = k + 1
    })
    return out
  }

  let starts = [0]
  if (fits(starts)) return label(starts)
  let prev = values.map((_, j) => cost(0, j))
  const split: number[][] = [[], []]
  for (let k = 2; k <= Math.min(maxTiers, n); k++) {
    const cur = new Array<number>(n).fill(Infinity)
    const at = new Array<number>(n).fill(0)
    for (let j = k - 1; j < n; j++) {
      for (let i = k - 1; i <= j; i++) {
        const c = prev[i - 1] + cost(i, j)
        if (c < cur[j]) {
          cur[j] = c
          at[j] = i
        }
      }
    }
    split.push(at)
    starts = []
    for (let kk = k, j = n - 1; kk >= 2; kk--) {
      starts.unshift(split[kk][j])
      j = split[kk][j] - 1
    }
    starts.unshift(0)
    if (fits(starts)) break
    prev = cur
  }
  return label(starts)
}

/** How deep each position is ranked and tiered: comfortably past everyone who's rostered. */
const poolSize = (starters: number, teams: number) => Math.max(2 * starters, 3 * teams) + teams

export function rankPlayers(input: RankInput): PlayerRankings {
  const { teams, weeks, ids, points, posOf } = input
  const basis = input.basis ?? 'total'
  const positions = leagueStarters(input)
  const math = new Map(positions.map((p) => [p.pos, p]))

  const all: PlayerRank[] = []
  for (const id of ids) {
    const pos = posOf(id)
    const m = math.get(pos)
    if (!m) continue
    // `still`: the rate from what's left to play. `whole`: every game, as the fallback when
    // nothing is left (the last week, his game over) and for the count of games he has.
    // `played` and `edge` are the same games weighed by his chance of playing them.
    const still = { total: 0, games: 0, vor: 0, played: 0, edge: 0 }
    const whole = { total: 0, games: 0, vor: 0, played: 0, edge: 0 }
    for (const w of weeks) {
      const pts = points(id, w)
      if (pts <= 0 && !input.scored?.(id, w)) continue
      const left = input.left?.(id, w) ?? 1
      const plays = input.plays?.(id, w) ?? 1
      const kept = input.reliability?.(pos, w, id) ?? 1
      for (const [sum, share] of [[whole, 1], [still, left]] as const) {
        sum.total += pts * share
        sum.games += share
        sum.vor += (pts - m.replacement) * kept * share
        sum.played += plays * share
        sum.edge += (pts - plays * m.replacement) * kept * share
      }
    }
    if (whole.games <= 0) continue
    const rate = still.games > 0 ? still : whole
    const ppg = rate.total / rate.played
    const vorPerGame = rate.edge / rate.played
    const games = (rate.played / rate.games) * whole.games
    const total = ppg * games
    const vor = (rate.vor / rate.games) * whole.games
    all.push({
      id, pos, total: r2(total), games: r2(games), ppg: r2(ppg), vor: r2(vor), vorPerGame: r2(vorPerGame),
      value: r2(basis === 'total' ? vor : vorPerGame),
      rank: 0, posRank: 0, grade: 0, shade: 'Mid', starter: false, tier: null, posTier: null,
    })
  }
  all.sort((a, b) => b.value - a.value || b.total - a.total || a.id.localeCompare(b.id))

  // A tier is at most about a point a game wide at replacement level, wider at the top
  // where the gaps between players are bigger.
  const scale = basis === 'total' ? weeks.length : 1
  const band = (top: number) => scale + 0.12 * Math.max(0, top)

  const posCount = new Map<string, number>()
  const pooled: PlayerRank[] = []
  const byPos = new Map<string, PlayerRank[]>()
  all.forEach((p, i) => {
    p.rank = i + 1
    p.posRank = (posCount.get(p.pos) ?? 0) + 1
    posCount.set(p.pos, p.posRank)
    p.grade = Math.ceil(p.posRank / teams)
    p.shade = shadeOf(p.posRank, teams)
    const m = math.get(p.pos)!
    p.starter = p.posRank <= m.starters
    if (p.posRank <= poolSize(m.starters, teams)) {
      pooled.push(p)
      byPos.set(p.pos, [...(byPos.get(p.pos) ?? []), p])
    }
  })
  naturalTiers(pooled.map((p) => p.value), band).forEach((t, i) => (pooled[i].tier = t))
  for (const list of byPos.values()) naturalTiers(list.map((p) => p.value), band).forEach((t, i) => (list[i].posTier = t))

  return { players: all, byId: new Map(all.map((p) => [p.id, p])), positions, teams, weeks, basis }
}

/** "WR1", "RB3": the position plus which team-sized band of it the player falls in. */
export const gradeLabel = (p: Pick<PlayerRank, 'pos' | 'grade'>) => `${p.pos}${p.grade}`
