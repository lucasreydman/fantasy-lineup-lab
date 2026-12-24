// Rest-of-season power rankings: every team's season is played out thousands of times, week
// by week, on Lineup Lab's projections.
//
// This week's projections already carry each player's odds of playing. In every later week
// each player is available or not (injuries happen, and persist),
// the manager starts the best projected lineup from who's available (with a waiver
// streamer on hand at each position), and each starter's score is drawn around his
// projection. The average weekly score is the team's power; the simulated standings and
// bracket give playoff and title odds.
//
// The constants below were measured on Sleeper projections vs. actuals, 2025 Weeks 1-18
// and 2026 Weeks 1-11 (PPR, ~7,800 player-weeks projected for 4+ points):
//   - projection vs. result for players who suited up: a few percent hot at every skill
//     position, so each is scaled down by its measured ratio
//   - blending a player's own season average into the projection was tested and added
//     nothing out of sample (weight ~0), so it isn't done
//   - a starter who played this week plays next week 91-95% of the time and six weeks out
//     79-87%: that's the availability chain
//   - the spread of results around a projection grows with it (WR: sd 5 at 5 pts, 9 at 16)

import { IR_WEEKLY, stepAvailability, type Availability } from './availability'
import { titleGames } from './bracket'
import { optimizeLineup, SLOT_ELIGIBILITY } from './lineup'
import type { PointsFn } from './scoring'
import type { BracketMatch, Team } from './types'

/** Actual points per projected point, by position. QB swung 0.85 -> 1.00 between seasons, so it's shrunk toward 1. */
export const CALIBRATION: Record<string, number> = { QB: 0.95, RB: 0.96, WR: 0.94, TE: 0.97, K: 1, DEF: 1 }
/** Chance a healthy player misses next week. */
const MISS: Record<string, number> = { QB: 0.09, RB: 0.06, WR: 0.08, TE: 0.05, K: 0.02, DEF: 0 }
/** Standard deviation of the result around a projection of x points: a + b * x. */
const SPREAD: Record<string, [number, number]> = {
  QB: [5.5, 0.1], RB: [2.8, 0.36], WR: [3.4, 0.35], TE: [3.3, 0.37], K: [4.7, 0], DEF: [3.9, 0.27],
}
const DEFAULT_SPREAD: [number, number] = [3, 0.35]

export const calibrated = (points: number, pos: string) => points * (CALIBRATION[pos] ?? 1)

/** How far a result typically lands from a projection of `mean` points (one standard deviation). */
export function scoreSd(mean: number, pos: string): number {
  if (mean <= 0) return 0
  const [a, b] = SPREAD[pos] ?? DEFAULT_SPREAD
  return a + b * mean
}

// ── random draws ────────────────────────────────────────────────────────────

/** Small seeded generator, so a league's rankings don't shuffle on every render. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function normal(rng: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng())
}

/** Gamma(shape k, scale 1), Marsaglia-Tsang. */
function gammaK(rng: () => number, k: number): number {
  if (k < 1) return gammaK(rng, k + 1) * Math.pow(1 - rng(), 1 / k)
  const d = k - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    const x = normal(rng)
    const v = (1 + c * x) ** 3
    if (v <= 0) continue
    if (Math.log(1 - rng()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v
  }
}

/** A fantasy score around `mean`: never negative, long right tail, spread from SPREAD. */
function drawScore(rng: () => number, mean: number, pos: string): number {
  if (mean <= 0) return 0
  const [a, b] = SPREAD[pos] ?? DEFAULT_SPREAD
  const sd = a + b * mean
  return gammaK(rng, (mean * mean) / (sd * sd)) * ((sd * sd) / mean)
}

/** A score with a given mean and spread (the rest of a game in progress): never negative, long right tail. */
function drawAround(rng: () => number, mean: number, sd: number): number {
  if (mean <= 0) return 0
  if (sd <= 0) return mean
  return gammaK(rng, (mean * mean) / (sd * sd)) * ((sd * sd) / mean)
}

// ── inputs and outputs ──────────────────────────────────────────────────────

export interface PowerInput {
  teams: Team[]
  slots: string[]
  /** Current week through the last playoff week. */
  weeks: number[]
  points: PointsFn
  posOf: (id: string) => string
  positionsOf: (id: string) => string[]
  /** Projected points of the streamer anyone could pick up at this position that week (0 = none). */
  replacement: (week: number, pos: string) => number
  /** Regular-season pairings still to play, by week. */
  schedule: Map<number, [number, number][]>
  playoffStart: number
  playoffTeams: number
  /** The weeks each playoff round is played over, first round first. */
  playoffRounds: number[][]
  /** Extra win each week for outscoring the league median. */
  medianGame: boolean
  /** Lineups are set by the results, not the projections, and there are no pickups. */
  bestBall: boolean
  /**
   * Once the playoffs have started: Sleeper's winners bracket (results so far included) and
   * the round being played in `weeks[0]`. The rest of it is played out instead of a bracket
   * seeded from the standings.
   */
  liveBracket?: { matches: BracketMatch[]; round: number; seeds?: Record<number, number> } | null
  /** Points each roster already scored in the earlier week of a two-week round under way. */
  roundBanked?: Record<number, number> | null
  /**
   * The week in progress, by roster id. `banked` is what locked starters have on the board,
   * taken as it stands. `inPlay` is each locked starter still on the field: what he's
   * expected to add and how wide that still is, drawn like any other score. Only the slots
   * still `open` are played out from scratch, by players who haven't `started`. In best
   * ball nobody is locked; `fixed` instead pins each kicked-off player to where he stands,
   * so a finished game isn't played again.
   */
  live?: {
    week: number
    banked: Record<number, number>
    open: Record<number, string[]>
    started: string[]
    inPlay?: Record<number, { mean: number; sd: number }[]>
    fixed?: Record<string, number>
  } | null
  /**
   * Who's hurt now (see `injuryStart` and `outlook` in availability.ts): his chance of playing
   * the next game, the straight games missed by the end of this week (0: hurt during it, so he
   * played it), whether he's on IR, and his outlook for each week after this one. Anyone left
   * out is healthy.
   */
  injured?: Record<string, { first: number; missed: number; ir: boolean; ahead: Availability[] }>
  /** Sleeper has scored this week already, so `weeks` starts with the next one. */
  scored?: boolean
  sims?: number
  seed?: number
}

export interface PositionStrength {
  /** Projected points a week from the players this position starts. */
  value: number
  rank: number
}

export interface TeamPower {
  rosterId: number
  rank: number
  /** Simulated points per week, rest of season. */
  power: number
  /** Power minus the league average. */
  vsAvg: number
  /** Simulated points for each week in `weeks`. */
  weekly: number[]
  positions: Record<string, PositionStrength>
  /** Best players by projected points per game over the stretch. */
  core: { id: string; avg: number }[]
  /** How far the week's score typically lands from `weekly` (one standard deviation), per week. */
  weeklySd: number[]
  /** Final regular-season record (median games included) and points for; null once the playoffs are underway. */
  projected: { wins: number; losses: number; pf: number } | null
  /** Chance of finishing the regular season in each place: index 0 = the 1 seed. */
  seedPct: number[] | null
  /** Average finishing place. */
  avgSeed: number | null
  /** Chance of a first-round bye (0 when the bracket has none). */
  byePct: number | null
  /** Chance of still being alive after each playoff round; the last is the title. */
  advance: number[] | null
  playoffPct: number | null
  titlePct: number | null
  /** In the playoffs: still in the title chase. Null before them. */
  alive: boolean | null
  tier: Tier
}

export type Tier = 'Favorite' | 'Contender' | 'Bubble' | 'Longshot' | 'Eliminated'

/** A live bracket game on the title path, with the simulated chance its first side wins (null until both sides are known). */
export interface LiveBracketGame {
  m: number
  r: number
  t1: number | null
  t2: number | null
  t1From: number | null
  t2From: number | null
  winner: number | null
  t1WinPct: number | null
  /** Simulated meetings in this game: "a-b" (a the first side) -> [times played, times a won]. */
  pairs: Record<string, [number, number]>
}

export interface ProjectedLiveGame {
  m: number
  r: number
  /** The two sides: Sleeper's where known, otherwise the projected winner of the game feeding it. */
  sides: [number | null, number | null]
  /** Which sides are projections rather than set. */
  projected: [boolean, boolean]
  /** Chance the first side wins this meeting; null once decided or without a meeting to judge. */
  firstWinPct: number | null
  /** The real winner, or the projected one. */
  winner: number | null
  decided: boolean
}

/**
 * The most likely run of the rest of the real bracket: every game not yet set is filled
 * by the projected winner of the game feeding it, and each meeting's chance is from the
 * simulated seasons where those two actually met. Favourites advance.
 */
export function projectLiveBracket(games: LiveBracketGame[]): { games: ProjectedLiveGame[]; champion: number | null } {
  const byM = new Map<number, ProjectedLiveGame>()
  const out: ProjectedLiveGame[] = []
  for (const g of [...games].sort((a, b) => a.r - b.r || a.m - b.m)) {
    const side = (t: number | null, from: number | null): [number | null, boolean] =>
      t != null ? [t, false] : from != null ? [byM.get(from)?.winner ?? null, true] : [null, false]
    const [a, pa] = side(g.t1, g.t1From)
    const [b, pb] = side(g.t2, g.t2From)
    let firstWinPct: number | null = null
    let winner = g.winner
    if (g.winner == null && a != null && b != null) {
      const [games1, wins1] = g.pairs[`${a}-${b}`] ?? [0, 0]
      firstWinPct = games1 > 0 ? wins1 / games1 : 0.5
      winner = firstWinPct >= 0.5 ? a : b
    } else if (g.winner == null) winner = a ?? b
    const pg: ProjectedLiveGame = { m: g.m, r: g.r, sides: [a, b], projected: [pa, pb], firstWinPct, winner, decided: g.winner != null }
    byM.set(g.m, pg)
    out.push(pg)
  }
  const last = Math.max(0, ...out.map((g) => g.r))
  const final = out.find((g) => g.r === last)
  return { games: out, champion: final?.winner ?? null }
}

export interface PowerResult {
  teams: TeamPower[]
  weeks: number[]
  sims: number
  /** Positions that got a strength grade, in display order. */
  positions: string[]
  /** The playoff field: teams in it, bracket size (the next power of two; the gap is byes), and each round's weeks. Null once it has started. */
  bracket: { field: number; size: number; rounds: number[][] } | null
  /** Once the playoffs have started: the real bracket's title-path games and the round being played. */
  live: { round: number; rounds: number[][]; games: LiveBracketGame[] } | null
}

/** How many players at each position a lineup leans on: its own slots, one flex, every superflex for QB. */
export function positionDepth(slots: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const pos of ['QB', 'RB', 'WR', 'TE']) {
    const own = slots.filter((s) => s === pos).length
    const flex = slots.filter((s) => s !== pos && (SLOT_ELIGIBILITY[s] ?? []).includes(pos))
    const n = own + (pos === 'QB' ? flex.length : flex.length ? 1 : 0)
    if (n > 0) out[pos] = n
  }
  return out
}

/** Standard bracket order for a field of `size` seeds (a power of two): 1v8, 4v5, 2v7, 3v6. */
export function bracketOrder(size: number): number[] {
  let order = [1, 2]
  while (order.length < size) {
    const n = order.length * 2
    order = order.flatMap((s) => [s, n + 1 - s])
  }
  return order
}

/**
 * The streamer available at each position each week: the k-th best unrostered player,
 * since the best one is rarely still there when you need him.
 */
export function replacementLevels(
  weeks: number[],
  freeAgents: string[],
  points: PointsFn,
  posOf: (id: string) => string,
  k = 2,
): (week: number, pos: string) => number {
  const table = new Map<string, number>()
  for (const w of weeks) {
    const byPos = new Map<string, number[]>()
    for (const id of freeAgents) {
      const pts = points(id, w)
      if (pts > 0) byPos.set(posOf(id), [...(byPos.get(posOf(id)) ?? []), pts])
    }
    for (const [pos, list] of byPos) table.set(`${w}:${pos}`, list.sort((a, b) => b - a)[k - 1] ?? 0)
  }
  return (week, pos) => table.get(`${week}:${pos}`) ?? 0
}

// ── the simulation ──────────────────────────────────────────────────────────

interface SimPlayer {
  pos: string
  positions: string[]
  /** Calibrated projection per week index: what he can still score, so 0 for a week he's already locked into. */
  mean: number[]
  /** The same times his odds of playing, with the locked week left in: what he's worth to the team, whoever has already played. */
  shown: number[]
  streamer: boolean
  /** Best ball, the week in progress: his score as it stands, not to be drawn again. */
  fixed?: number
  /** Hurt now (see PowerInput.injured), or null. */
  hurt: { first: number; missed: number; ir: boolean } | null
}

export function powerRankings(input: PowerInput): PowerResult {
  const { teams, slots, weeks } = input
  const sims = input.sims ?? 2000
  const rng = mulberry32(input.seed ?? 1)
  const T = teams.length
  const W = weeks.length
  // The first week after this one: where the injury odds start.
  const from = input.scored ? 0 : 1
  const startable = new Set(slots.flatMap((s) => SLOT_ELIGIBILITY[s] ?? []))

  const liveAt = input.live ? weeks.indexOf(input.live.week) : -1
  const kickedOff = new Set(liveAt >= 0 ? input.live!.started : [])
  const slotsAt = teams.map((t) => weeks.map((_, wi) => (wi === liveAt ? (input.live!.open[t.rosterId] ?? slots) : slots)))
  const bankedAt = teams.map((t) => (liveAt >= 0 ? (input.live!.banked[t.rosterId] ?? 0) : 0))
  const inPlayAt = teams.map((t) => (liveAt >= 0 ? (input.live!.inPlay?.[t.rosterId] ?? []) : []))

  const rosters: SimPlayer[][] = teams.map((t) => {
    const own: SimPlayer[] = [...new Set([...t.active, ...t.reserve])].map((id) => {
      const pos = input.posOf(id)
      const hurt = input.injured?.[id] ?? null
      // Back from an injury, he scores less for a game or few (what share, by week, is worked out with the odds).
      const full = weeks.map((w, wi) => calibrated(input.points(id, w), pos) * (hurt?.ahead[wi - from]?.kept ?? 1))
      const plays = (wi: number) => (wi < from ? (hurt?.missed ? 0 : 1) : (hurt?.ahead[wi - from]?.plays ?? 1))
      return {
        pos, positions: input.positionsOf(id), mean: full.map((x, wi) => (wi === liveAt && kickedOff.has(id) ? 0 : x)),
        shown: full.map((x, wi) => x * plays(wi)), streamer: false,
        fixed: liveAt >= 0 ? input.live!.fixed?.[id] : undefined,
        hurt,
      }
    })
    const streamers: SimPlayer[] = input.bestBall
      ? []
      : ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
          .filter((pos) => startable.has(pos))
          .map((pos) => {
            const mean = weeks.map((w) => calibrated(input.replacement(w, pos), pos))
            return { pos, positions: [pos], mean, shown: mean, streamer: true, hurt: null }
          })
    return [...own, ...streamers]
  })

  // Who starts depends only on who's available, so each availability pattern is solved once.
  const lineupMemo: Map<string, number[]>[][] = teams.map(() => weeks.map(() => new Map()))
  const starters = (t: number, wi: number, avail: boolean[]): number[] => {
    const roster = rosters[t]
    let key = ''
    const idx: number[] = []
    for (let i = 0; i < roster.length; i++) {
      const on = avail[i] && roster[i].mean[wi] > 0
      key += on ? '1' : '0'
      if (on) idx.push(i)
    }
    let hit = lineupMemo[t][wi].get(key)
    if (!hit) {
      const lu = optimizeLineup(slotsAt[t][wi], idx.map((i) => ({ id: String(i), positions: roster[i].positions, points: roster[i].mean[wi] })))
      hit = lu.slots.filter((s) => s.playerId !== null).map((s) => Number(s.playerId))
      lineupMemo[t][wi].set(key, hit)
    }
    return hit
  }

  const regular = weeks.map((w) => w < input.playoffStart)
  const liveB = input.liveBracket && input.liveBracket.matches.length ? input.liveBracket : null
  // In the first playoff week without a bracket from Sleeper, seed one from the final standings.
  const inSeason = !liveB && weeks[0] <= input.playoffStart
  const field = Math.min(input.playoffTeams, T)
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, field)))
  const order = bracketOrder(size)
  const rounds = input.playoffRounds.map((r) => r.map((w) => weeks.indexOf(w)).filter((i) => i >= 0)).filter((r) => r.length)
  const indexOf = new Map(teams.map((t, i) => [t.rosterId, i]))

  const weeklySum = teams.map(() => new Array<number>(W).fill(0))
  const winsSum = new Array<number>(T).fill(0)
  const madeIt = new Array<number>(T).fill(0)
  const titles = new Array<number>(T).fill(0)
  const weeklySq = teams.map(() => new Array<number>(W).fill(0))
  const pfSum = new Array<number>(T).fill(0)
  const placeCount = teams.map(() => new Array<number>(T).fill(0))
  const titlePath = liveB ? titleGames(liveB.matches).sort((a, b) => a.r - b.r || a.m - b.m) : []
  const roundCount = liveB ? Math.max(1, ...titlePath.map((m) => m.r)) : Math.round(Math.log2(size))
  const roundWeekIdx = (r: number) => (input.playoffRounds[r - 1] ?? []).map((w) => weeks.indexOf(w)).filter((i) => i >= 0)
  const pairCounts = new Map<number, Record<string, [number, number]>>()
  const decided = new Map<number, { w: number | null; l: number | null }>()
  for (const m of titlePath) if (m.w != null) decided.set(m.m, { w: m.w, l: m.l })
  const inBracket = new Set(titlePath.flatMap((m) => [m.t1, m.t2]).filter((t): t is number => t != null))
  const beaten = new Set(titlePath.map((m) => m.l).filter((t): t is number => t != null))
  const aliveAfter = teams.map(() => new Array<number>(roundCount).fill(0))
  const score: number[][] = teams.map(() => new Array<number>(W).fill(0))
  let gamesLeft = 0
  weeks.forEach((w, wi) => {
    if (!regular[wi]) return
    if (input.schedule.get(w)?.length) gamesLeft += 1
    if (input.medianGame) gamesLeft += 1
  })

  for (let s = 0; s < sims; s++) {
    for (let t = 0; t < T; t++) {
      const roster = rosters[t]
      const avail = roster.map(() => true)
      // Straight games missed (0 = played last week).
      const state = roster.map((p) => p.hurt?.missed ?? 0)
      // Still on the injury he has now: the first game back and IR have their own odds.
      const injured = roster.map((p) => !!p.hurt)
      for (let wi = 0; wi < W; wi++) {
        for (let i = 0; i < roster.length; i++) {
          const p = roster[i]
          if (p.streamer) continue
          if (wi < from) {
            // This week is known: out means out (Doubtful players sit 98% of the time), a player
            // hurt during it has played it, and a Questionable tag is already in the projection,
            // so drawing for it again would count it twice. The chain starts from there.
            avail[i] = state[i] === 0
            continue
          }
          const chance = injured[i] && p.hurt ? (wi === from ? p.hurt.first : p.hurt.ir ? IR_WEEKLY : undefined) : undefined
          const next = stepAvailability(state[i], p.pos, rng(), MISS[p.pos] ?? 0.07, chance)
          avail[i] = next.plays
          state[i] = next.state
          if (next.plays) injured[i] = false
        }
        let total = wi === liveAt ? bankedAt[t] : 0
        if (wi === liveAt) for (const p of inPlayAt[t]) total += drawAround(rng, p.mean, p.sd)
        if (input.bestBall) {
          const cands = []
          for (let i = 0; i < roster.length; i++)
            if (wi === liveAt && roster[i].fixed !== undefined) {
              if (roster[i].fixed! > 0) cands.push({ id: String(i), positions: roster[i].positions, points: roster[i].fixed! })
            } else if (avail[i] && roster[i].mean[wi] > 0)
              cands.push({ id: String(i), positions: roster[i].positions, points: drawScore(rng, roster[i].mean[wi], roster[i].pos) })
          total += optimizeLineup(slotsAt[t][wi], cands).total
        } else {
          for (const i of starters(t, wi, avail)) total += drawScore(rng, roster[i].mean[wi], roster[i].pos)
        }
        score[t][wi] = total
        weeklySum[t][wi] += total
        weeklySq[t][wi] += total * total
      }
    }
    if (liveB) {
      // The real bracket: decided games stand, the rest are played on the simulated scores.
      const result = new Map(decided)
      for (const m of titlePath) {
        if (result.has(m.m)) continue
        const side = (t: number | null, from: BracketMatch['t1_from']) =>
          t ?? (from?.w != null ? (result.get(from.w)?.w ?? null) : from?.l != null ? (result.get(from.l)?.l ?? null) : null)
        const a = side(m.t1, m.t1_from)
        const b = side(m.t2, m.t2_from)
        if (a == null || b == null) {
          result.set(m.m, { w: a ?? b, l: null })
          continue
        }
        const ia = indexOf.get(a)
        const ib = indexOf.get(b)
        const idx = roundWeekIdx(m.r)
        let aWins: boolean
        if (ia === undefined || ib === undefined || idx.length === 0) aWins = rng() < 0.5
        else {
          const banked = m.r === liveB.round ? (input.roundBanked ?? {}) : {}
          const ta = idx.reduce((sum, wi) => sum + score[ia][wi], banked[a] ?? 0)
          const tb = idx.reduce((sum, wi) => sum + score[ib][wi], banked[b] ?? 0)
          // A tie goes to the better seed.
          const seed = (t: number) => liveB.seeds?.[t] ?? 99
          aWins = ta > tb || (ta === tb && seed(a) <= seed(b))
        }
        let pairs = pairCounts.get(m.m)
        if (!pairs) pairCounts.set(m.m, (pairs = {}))
        const tally = (pairs[`${a}-${b}`] ??= [0, 0])
        tally[0] += 1
        if (aWins) tally[1] += 1
        result.set(m.m, aWins ? { w: a, l: b } : { w: b, l: a })
      }
      for (let r = 1; r <= roundCount; r++) {
        // Alive after round r: its winners, plus anyone placed straight into a later round (a bye).
        const alive = new Set<number>()
        for (const m of titlePath) {
          if (m.r === r) {
            const w = result.get(m.m)?.w
            if (w != null) alive.add(w)
          } else if (m.r > r) for (const t of [m.t1, m.t2]) if (t != null) alive.add(t)
        }
        for (const t of alive) {
          const i = indexOf.get(t)
          if (i !== undefined) aliveAfter[i][r - 1] += 1
        }
      }
      const final = titlePath.filter((m) => m.r === roundCount).find((m) => m.p === 1) ?? titlePath.find((m) => m.r === roundCount)
      const champ = final ? result.get(final.m)?.w : undefined
      if (champ != null && indexOf.has(champ)) titles[indexOf.get(champ)!] += 1
      continue
    }
    if (!inSeason) continue

    // Standings at the end of the regular season: wins, then points for.
    const wins = teams.map((t) => t.record.wins + t.record.ties / 2)
    const pf = teams.map((t) => t.record.pf)
    for (let wi = 0; wi < W; wi++) {
      if (!regular[wi]) continue
      for (let t = 0; t < T; t++) pf[t] += score[t][wi]
      for (const [a, b] of input.schedule.get(weeks[wi]) ?? []) {
        const ia = indexOf.get(a)
        const ib = indexOf.get(b)
        if (ia === undefined || ib === undefined) continue
        if (score[ia][wi] > score[ib][wi]) wins[ia] += 1
        else if (score[ib][wi] > score[ia][wi]) wins[ib] += 1
        else {
          wins[ia] += 0.5
          wins[ib] += 0.5
        }
      }
      if (input.medianGame) {
        const ranked = [...score.keys()].sort((x, y) => score[y][wi] - score[x][wi])
        for (let k = 0; k < Math.floor(T / 2); k++) wins[ranked[k]] += 1
      }
    }
    for (let t = 0; t < T; t++) winsSum[t] += wins[t]
    const standing = [...wins.keys()].sort((x, y) => wins[y] - wins[x] || pf[y] - pf[x])
    standing.forEach((t, place) => {
      placeCount[t][place] += 1
      pfSum[t] += pf[t]
    })
    const seeds = standing.slice(0, field)
    for (const t of seeds) madeIt[t] += 1

    // Bracket: seeds past the field are byes; a tie goes to the better seed.
    let alive: (number | null)[] = order.map((seed) => (seed <= field ? seed - 1 : null))
    for (let r = 0; alive.length > 1; r++) {
      const wks = rounds[Math.min(r, rounds.length - 1)] ?? []
      const next: (number | null)[] = []
      for (let i = 0; i < alive.length; i += 2) {
        const a = alive[i]
        const b = alive[i + 1]
        if (a === null || b === null) {
          next.push(a ?? b)
          continue
        }
        const total = (seed: number) => wks.reduce((sum, wi) => sum + score[seeds[seed]][wi], 0)
        const ta = total(a)
        const tb = total(b)
        next.push(ta > tb || (ta === tb && a < b) ? a : b)
      }
      alive = next
      for (const a of alive) if (a !== null && r < roundCount) aliveAfter[seeds[a]][r] += 1
    }
    if (alive[0] != null) titles[seeds[alive[0]]] += 1
  }

  // Positional strength: what the position's starters project for, averaged over the weeks.
  const depth = positionDepth(slots)
  const posNames = Object.keys(depth)
  const posValue = teams.map((_, t) =>
    Object.fromEntries(
      posNames.map((pos) => {
        const group = rosters[t].filter((p) => !p.streamer && p.pos === pos)
        const perWeek = weeks.map((_, wi) =>
          group
            .map((p) => p.shown[wi])
            .sort((a, b) => b - a)
            .slice(0, depth[pos])
            .reduce((sum, x) => sum + x, 0),
        )
        return [pos, perWeek.reduce((sum, x) => sum + x, 0) / Math.max(1, W)]
      }),
    ),
  )

  const power = weeklySum.map((wk) => wk.reduce((sum, x) => sum + x, 0) / sims / Math.max(1, W))
  const avg = power.reduce((sum, x) => sum + x, 0) / Math.max(1, T)
  const sd = Math.sqrt(power.reduce((sum, x) => sum + (x - avg) ** 2, 0) / Math.max(1, T)) || 1
  const aliveCount = liveB ? [...inBracket].filter((t) => !beaten.has(t)).length : 0
  const byPower = [...power.keys()].sort((a, b) => power[b] - power[a])
  const round1 = (x: number) => Math.round(x * 10) / 10

  const out: TeamPower[] = teams.map((team, t) => {
    // The roster's own players come first in `rosters`, in this order.
    const all = [...new Set([...team.active, ...team.reserve])]
    const core = all
      .map((id, i) => {
        const played = rosters[t][i].shown.filter((x) => x > 0)
        return { id, avg: played.length ? played.reduce((sum, x) => sum + x, 0) / played.length : 0, games: played.length }
      })
      // A star back for one playoff week isn't the core of the team.
      .filter((p) => p.games >= Math.min(2, W))
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 5)
      .map(({ id, avg: a }) => ({ id, avg: round1(a) }))
    const wins = winsSum[t] / sims
    const played = team.record.wins + team.record.losses + team.record.ties
    return {
      rosterId: team.rosterId,
      rank: byPower.indexOf(t) + 1,
      power: round1(power[t]),
      vsAvg: round1(power[t] - avg),
      weekly: weeklySum[t].map((x) => round1(x / sims)),
      positions: Object.fromEntries(
        posNames.map((pos) => [
          pos,
          {
            value: round1(posValue[t][pos]),
            rank: 1 + posValue.filter((v) => v[pos] > posValue[t][pos] + 1e-9).length,
          },
        ]),
      ),
      core,
      weeklySd: weeklySum[t].map((sum, wi) => round1(Math.sqrt(Math.max(0, weeklySq[t][wi] / sims - (sum / sims) ** 2)))),
      projected: inSeason ? { wins: round1(wins), losses: round1(played + gamesLeft - wins), pf: round1(pfSum[t] / sims) } : null,
      seedPct: inSeason ? placeCount[t].map((c) => c / sims) : null,
      avgSeed: inSeason ? placeCount[t].reduce((sum, c, place) => sum + c * (place + 1), 0) / sims : null,
      byePct: inSeason ? placeCount[t].slice(0, size - field).reduce((sum, c) => sum + c, 0) / sims : null,
      advance: inSeason || liveB ? aliveAfter[t].map((c) => c / sims) : null,
      playoffPct: inSeason ? madeIt[t] / sims : liveB ? (inBracket.has(team.rosterId) ? 1 : 0) : null,
      titlePct: inSeason || liveB ? titles[t] / sims : null,
      alive: liveB ? inBracket.has(team.rosterId) && !beaten.has(team.rosterId) : null,
      tier: 'Contender',
    }
  })
  for (const t of out) t.tier = tierFor(t, (power[indexOf.get(t.rosterId)!] - avg) / sd, aliveCount)
  return {
    teams: out.sort((a, b) => a.rank - b.rank),
    weeks,
    sims,
    positions: posNames,
    bracket: inSeason ? { field, size, rounds: input.playoffRounds } : null,
    live: liveB
      ? {
          round: liveB.round,
          rounds: input.playoffRounds,
          games: titlePath.map((m) => ({
            m: m.m,
            r: m.r,
            t1: m.t1,
            t2: m.t2,
            t1From: m.t1_from?.w ?? null,
            t2From: m.t2_from?.w ?? null,
            winner: m.w,
            t1WinPct: m.w == null && m.t1 != null && m.t2 != null ? ((pairCounts.get(m.m)?.[`${m.t1}-${m.t2}`]?.[1] ?? 0) / sims) : null,
            pairs: pairCounts.get(m.m) ?? {},
          })),
        }
      : null,
  }
}

/** Chance a normal draw lands below x standard deviations. */
export function phi(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}

export interface BracketSlot {
  seed: number
  rosterId: number
  /** Chance of winning this matchup; 1 for a bye. */
  winPct: number
}

export interface BracketGame {
  /** The better seed first. One slot = a bye. */
  slots: BracketSlot[]
  /** Roster projected to advance. */
  winner: number
}

export interface ProjectedBracket {
  /** Teams in projected finishing order (by average finishing place). */
  standings: TeamPower[]
  rounds: { weeks: number[]; games: BracketGame[] }[]
  champion: number | null
}

/**
 * The single most likely shape of the season: teams seeded in their projected finishing
 * order, then each matchup played on the simulated score of its week(s), favourite
 * advancing. The chance beside each team is for that matchup alone (the two teams' weekly
 * score distributions against each other); title odds across every way the season can go
 * are the simulation's own, on `TeamPower`.
 */
export function projectedBracket(result: PowerResult): ProjectedBracket | null {
  if (!result.bracket) return null
  const { field, size, rounds } = result.bracket
  const standings = [...result.teams].sort((a, b) => (a.avgSeed ?? 0) - (b.avgSeed ?? 0) || b.power - a.power)
  const seedOf = new Map(standings.map((t, i) => [t.rosterId, i + 1]))
  const byId = new Map(result.teams.map((t) => [t.rosterId, t]))
  const over = (id: number, weeks: number[]) => {
    const t = byId.get(id)!
    let mean = 0
    let variance = 0
    for (const w of weeks) {
      const i = result.weeks.indexOf(w)
      if (i < 0) continue
      mean += t.weekly[i]
      variance += t.weeklySd[i] ** 2
    }
    return { mean, variance }
  }
  let alive: (number | null)[] = bracketOrder(size).map((seed) => (seed <= field ? (standings[seed - 1]?.rosterId ?? null) : null))
  const out: ProjectedBracket['rounds'] = []
  for (let r = 0; alive.length > 1; r++) {
    const weeks = rounds[Math.min(r, rounds.length - 1)] ?? []
    const games: BracketGame[] = []
    const next: (number | null)[] = []
    for (let i = 0; i < alive.length; i += 2) {
      const pair = [alive[i], alive[i + 1]].filter((x): x is number => x !== null).sort((a, b) => seedOf.get(a)! - seedOf.get(b)!)
      if (pair.length === 0) {
        next.push(null)
        continue
      }
      if (pair.length === 1) {
        games.push({ slots: [{ seed: seedOf.get(pair[0])!, rosterId: pair[0], winPct: 1 }], winner: pair[0] })
        next.push(pair[0])
        continue
      }
      const a = over(pair[0], weeks)
      const b = over(pair[1], weeks)
      const p = phi((a.mean - b.mean) / Math.sqrt(a.variance + b.variance || 1))
      // A dead heat goes to the better seed, as it does in the simulation.
      const winner = p >= 0.5 ? pair[0] : pair[1]
      games.push({
        slots: [
          { seed: seedOf.get(pair[0])!, rosterId: pair[0], winPct: p },
          { seed: seedOf.get(pair[1])!, rosterId: pair[1], winPct: 1 - p },
        ],
        winner,
      })
      next.push(winner)
    }
    out.push({ weeks, games })
    alive = next
  }
  return { standings, rounds: out, champion: alive[0] ?? null }
}

const tierOf = (z: number): Tier => (z >= 0.9 ? 'Favorite' : z >= 0 ? 'Contender' : z >= -0.9 ? 'Bubble' : 'Longshot')

/**
 * A team's tier. In the playoffs it's about the title: a team that's out is Eliminated,
 * and the rest are graded on their title odds against an even share. Before them it's
 * the team's strength, except that a team with no simulated path into the playoffs is
 * Eliminated, and "Bubble" never goes to a team whose playoff spot is all but settled
 * either way.
 */
export function tierFor(t: Pick<TeamPower, 'alive' | 'titlePct' | 'playoffPct'>, z: number, aliveCount: number): Tier {
  if (t.alive === false) return 'Eliminated'
  if (t.alive === true) {
    const share = (t.titlePct ?? 0) * Math.max(1, aliveCount)
    return share >= 1.5 ? 'Favorite' : share >= 0.5 ? 'Contender' : 'Longshot'
  }
  if (t.playoffPct === 0) return 'Eliminated'
  const tier = tierOf(z)
  if (tier === 'Bubble' && t.playoffPct != null && t.playoffPct >= 0.995) return 'Contender'
  if ((tier === 'Bubble' || tier === 'Contender' || tier === 'Favorite') && t.playoffPct != null && t.playoffPct < 0.02) return 'Longshot'
  return tier
}

/**
 * Several runs of the same league (different seeds) as one: every simulated number is the
 * average over all their seasons, and the ranks and tiers are redone from that. This is
 * how the rankings sharpen in the background: 2,000 seasons put a playoff chance within
 * about two points, 100,000 within about a third of one.
 */
export function mergePower(runs: PowerResult[]): PowerResult {
  if (runs.length === 1) return runs[0]
  const sims = runs.reduce((sum, r) => sum + r.sims, 0)
  const round1 = (x: number) => Math.round(x * 10) / 10
  const first = runs[0]
  const of = runs.map((r) => new Map(r.teams.map((t) => [t.rosterId, t])))
  const mean = (id: number, f: (t: TeamPower) => number) => runs.reduce((sum, r, i) => sum + f(of[i].get(id)!) * r.sims, 0) / sims
  const teams = first.teams.map((t): TeamPower => {
    // Power is rebuilt from the weekly scores, which keeps more precision than averaging rounded powers.
    const weekly = t.weekly.map((_, w) => mean(t.rosterId, (x) => x.weekly[w]))
    const games = t.projected ? t.projected.wins + t.projected.losses : 0
    const wins = t.projected ? mean(t.rosterId, (x) => x.projected!.wins) : 0
    return {
      ...t,
      power: weekly.reduce((sum, x) => sum + x, 0) / Math.max(1, weekly.length),
      weekly: weekly.map(round1),
      // Spread around each run's own mean; the runs' means are close enough that pooling the variances is exact to a rounding.
      weeklySd: t.weeklySd.map((_, w) => round1(Math.sqrt(mean(t.rosterId, (x) => x.weeklySd[w] ** 2)))),
      projected: t.projected ? { wins: round1(wins), losses: round1(games - wins), pf: round1(mean(t.rosterId, (x) => x.projected!.pf)) } : null,
      seedPct: t.seedPct ? t.seedPct.map((_, i) => mean(t.rosterId, (x) => x.seedPct![i])) : null,
      avgSeed: t.avgSeed == null ? null : mean(t.rosterId, (x) => x.avgSeed!),
      byePct: t.byePct == null ? null : mean(t.rosterId, (x) => x.byePct!),
      advance: t.advance ? t.advance.map((_, i) => mean(t.rosterId, (x) => x.advance![i])) : null,
      playoffPct: t.playoffPct == null ? null : mean(t.rosterId, (x) => x.playoffPct!),
      titlePct: t.titlePct == null ? null : mean(t.rosterId, (x) => x.titlePct!),
    }
  })
  const aliveCount = teams.filter((t) => t.alive).length
  const avg = teams.reduce((sum, t) => sum + t.power, 0) / Math.max(1, teams.length)
  const sd = Math.sqrt(teams.reduce((sum, t) => sum + (t.power - avg) ** 2, 0) / Math.max(1, teams.length)) || 1
  teams.sort((a, b) => b.power - a.power)
  teams.forEach((t, i) => {
    t.rank = i + 1
    t.tier = tierFor(t, (t.power - avg) / sd, aliveCount)
    t.vsAvg = round1(t.power - avg)
    t.power = round1(t.power)
  })
  // A live game's odds: each run's share of t1 wins, weighted by its seasons.
  const live = first.live
    ? {
        ...first.live,
        games: first.live.games.map((g, i) => {
          // Meetings are raw counts, so the runs just add up.
          const pairs: Record<string, [number, number]> = {}
          for (const r of runs)
            for (const [k, [n, w]] of Object.entries(r.live?.games[i]?.pairs ?? {})) {
              const t = (pairs[k] ??= [0, 0])
              t[0] += n
              t[1] += w
            }
          return {
            ...g,
            pairs,
            t1WinPct: g.t1WinPct == null ? null : runs.reduce((sum, r) => sum + (r.live?.games[i]?.t1WinPct ?? 0) * r.sims, 0) / sims,
          }
        }),
      }
    : null
  return { ...first, teams, sims, live }
}

/** A `PowerInput` with its lookups flattened to tables, so it can be handed to a background worker. */
export interface PowerTables extends Omit<PowerInput, 'points' | 'posOf' | 'positionsOf' | 'replacement' | 'schedule' | 'sims' | 'seed'> {
  /** player id -> projected points for each of `weeks`. */
  pts: Record<string, number[]>
  pos: Record<string, string>
  positions: Record<string, string[]>
  /** position -> streamer points for each of `weeks`. */
  repl: Record<string, number[]>
  schedule: [number, [number, number][]][]
}

const STREAM_POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']

export function toTables(input: PowerInput): PowerTables {
  const { points, posOf, positionsOf, replacement, schedule, sims: _sims, seed: _seed, ...rest } = input
  void _sims
  void _seed
  const ids = [...new Set(input.teams.flatMap((t) => [...t.active, ...t.reserve]))]
  return {
    ...rest,
    pts: Object.fromEntries(ids.map((id) => [id, input.weeks.map((w) => points(id, w))])),
    pos: Object.fromEntries(ids.map((id) => [id, posOf(id)])),
    positions: Object.fromEntries(ids.map((id) => [id, positionsOf(id)])),
    repl: Object.fromEntries(STREAM_POS.map((pos) => [pos, input.weeks.map((w) => replacement(w, pos))])),
    schedule: [...schedule.entries()],
  }
}

export function fromTables(tables: PowerTables, sims: number, seed: number): PowerInput {
  const { pts, pos, positions, repl, schedule, ...rest } = tables
  const at = new Map(tables.weeks.map((w, i) => [w, i]))
  return {
    ...rest,
    points: (id, week) => pts[id]?.[at.get(week) ?? -1] ?? 0,
    posOf: (id) => pos[id] ?? '?',
    positionsOf: (id) => positions[id] ?? [],
    replacement: (week, p) => repl[p]?.[at.get(week) ?? -1] ?? 0,
    schedule: new Map(schedule),
    sims,
    seed,
  }
}

/** The weeks of each playoff round, from the league's settings (see `playoffWeeks`). */
export function playoffRounds(settings: Record<string, unknown>, lastWeek = 18): number[][] {
  const start = Number(settings.playoff_week_start) || 15
  const teams = Number(settings.playoff_teams) || 6
  const rounds = Math.max(1, Math.ceil(Math.log2(teams)))
  const type = Number(settings.playoff_round_type) || 0
  const out: number[][] = []
  let w = start
  for (let r = 0; r < rounds; r++) {
    const len = type === 2 || (type === 1 && r === rounds - 1) ? 2 : 1
    out.push(Array.from({ length: len }, (_, i) => w + i).filter((x) => x <= lastWeek))
    w += len
  }
  return out
}
