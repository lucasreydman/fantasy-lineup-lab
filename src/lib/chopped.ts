// Who goes this week in a chopped league, where the lowest score is out: each surviving team's
// chance of finishing lowest, from the same live totals as a head-to-head game (`sideFor`).

import { allPlayed, sideFor, winLabel, type LiveTotal, type Side, type WeekCtx } from './liveMatchup'
import { phi } from './power'
import type { Team } from './types'

/** Width of a step across a team's possible scores, in standard deviations, out to five either way. */
const STEP = 0.02

/**
 * Each team's chance of finishing lowest, given its projected final and spread: for every score it
 * could end on, how likely that is and that everyone else ends higher. Worked out, not drawn at
 * random, so the same week always gives the same answer; with two teams it's one minus
 * `liveWinChance`. The chances add to 1, and finished teams level at the bottom share theirs.
 */
export function lowestChances(totals: Pick<LiveTotal, 'live' | 'variance'>[]): number[] {
  const sds = totals.map((t) => (t.variance > 1e-9 ? Math.sqrt(t.variance) : 0))
  /** The chance everyone but `i` ends above `x`. */
  const restAbove = (i: number, x: number) => {
    let p = 1
    let level = 1
    for (let j = 0; j < totals.length && p > 1e-12; j++) {
      if (j === i) continue
      const gap = totals[j].live - x
      if (sds[j]) p *= phi(gap / sds[j])
      else if (Math.abs(gap) < 0.005) level++
      else if (gap < 0) p = 0
    }
    return p / level
  }
  const raw = totals.map((t, i) => {
    if (!sds[i]) return restAbove(i, t.live)
    let sum = 0
    for (let z = -5; z <= 5; z += STEP) sum += Math.exp(-(z * z) / 2) * restAbove(i, t.live + z * sds[i])
    return (sum * STEP) / Math.sqrt(2 * Math.PI)
  })
  const all = raw.reduce((s, p) => s + p, 0)
  return raw.map((p) => p / all)
}

/** A team's chance in words; once everyone has played, what became of it. Outlasting the only other team left wins the league. */
export const chopLabel = (chance: number, over: boolean, of: number) => (!over ? winLabel(chance) : chance === 1 ? 'Out' : chance ? 'Tied' : of === 2 ? 'Won' : 'Safe')

/** Its color, against an equal chance for each of `of` teams. */
export const chopTone = (chance: number, of: number) => (chance * of >= 1.25 ? 'text-warn' : chance * of <= 0.75 ? 'text-up' : 'text-ink')

export interface Chop {
  /** The teams still in at the start of the week, lowest projected finish first. */
  teams: { side: Side; chance: number }[]
  /** Everyone has played, or Sleeper has already put a team out. */
  over: boolean
}

/**
 * The week's chop, the one answer My team and Matchup both show. `teams` is the whole league: a
 * team Sleeper has just put out this week is still in it. Null without a line for everyone. News of
 * a player hurt mid-game is left out, for every team alike: only your own would be read otherwise.
 */
export function chopFor(teams: Team[], ctx: WeekCtx): Chop | null {
  const field = teams.filter((t) => !t.eliminated || t.eliminated >= ctx.week)
  if (field.length < 2 || field.some((t) => !ctx.rows.some((r) => r.roster_id === t.rosterId))) return null
  const alone = { ...ctx, roundWeeks: [ctx.week], earlier: new Map(), factorOf: () => 1 }
  const sides = field.map((t) => sideFor(t, alone).side)
  // Once Sleeper has put a team out that settles it, a tie included.
  const settled = field.some((t) => t.eliminated)
  const chances = settled ? field.map((t) => (t.eliminated ? 1 : 0)) : lowestChances(sides.map((s) => s.total))
  return {
    teams: sides.map((side, i) => ({ side, chance: chances[i] })).sort((a, b) => a.side.total.live - b.side.total.live || b.chance - a.chance),
    over: settled || allPlayed(sides),
  }
}
