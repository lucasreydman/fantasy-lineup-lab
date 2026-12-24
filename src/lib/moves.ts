// What to do now, in the order to do it: the moves the roster needs, then who to start over
// whom. The choices are the engine's (evaluateTeam, lineupAt); this turns them into steps that
// can each be made in Sleeper as they stand, by players whose games haven't kicked off.

import { irEligible, lineupAt, slotAccepts, type Lineup, type LineupCtx, type LineupSlot } from './lineup'
import type { PointsFn } from './scoring'
import { emptyPlan, evaluateTeam, type TeamEnv, type TeamEval } from './trade'
import type { Player, Team } from './types'

/**
 * A team's active players plus anyone in an IR slot who can come straight off it: no tag that
 * keeps him there, and projected to score this week.
 */
export function readyRoster(team: Team, week: number, points: PointsFn, players: Map<string, Player>, settings: Record<string, unknown>): string[] {
  return [...team.active, ...team.reserve.filter((id) => !irEligible(players.get(id)?.injury, settings) && points(id, week) > 0)]
}

/** One change to the roster: a player off IR, a player out to make room, or both at once. */
export interface RosterStep {
  /** Activated from IR. */
  in: string | null
  out: string | null
  /** Where `out` goes. */
  to: 'cut' | 'ir' | null
  /** `out` is cut straight from the IR slot. */
  fromIr: boolean
}

/** The roster's own moves as steps, each legal once the ones before it are done. */
export function rosterSteps(team: Team, moves: TeamEval['anyway'], limit: number): RosterStep[] {
  const fromIr = moves.drops.filter((id) => team.reserve.includes(id))
  const steps: RosterStep[] = fromIr.map((id) => ({ in: null, out: id, to: 'cut', fromIr: true }))
  const outs = [
    ...moves.toIr.map((id) => ({ out: id, to: 'ir' as const, fromIr: false })),
    ...moves.drops.filter((id) => !fromIr.includes(id)).map((id) => ({ out: id, to: 'cut' as const, fromIr: false })),
  ]
  let size = team.active.length
  // Over the limit already: cuts before anyone comes in.
  while (size > limit && outs.length) {
    steps.push({ in: null, ...outs.pop()! })
    size--
  }
  for (const id of moves.activations) {
    const room = size < limit ? null : outs.shift()
    if (!room) size++
    steps.push({ in: id, ...(room ?? { out: null, to: null, fromIr: false }) })
  }
  return [...steps, ...outs.map((o) => ({ in: null, ...o }))]
}

/**
 * The moves the roster needs that can be made now. When the engine's own pick involves someone
 * whose game has kicked off, the best moves without him stand in, if they beat waiting for the
 * week to end. `ev` is the roster played out with whatever is made now; `held` says the
 * engine's pick has to wait.
 */
export function movesNow(
  team: Team,
  baseline: TeamEval,
  env: TeamEnv,
  started: (id: string) => boolean,
): { moves: TeamEval['anyway']; ev: TeamEval | null; held: boolean } {
  const idsOf = (m: TeamEval['anyway']) => [...m.activations, ...m.toIr, ...m.drops]
  if (!idsOf(baseline.anyway).some(started)) return { moves: baseline.anyway, ev: baseline, held: false }
  const ev = evaluateTeam(team, { ...emptyPlan(), keeps: team.active.filter(started), declined: team.reserve.filter(started) }, { ...env, pool: [] })
  const total = (weeks: TeamEval['weeks']) => weeks.reduce((s, w) => s + w.before.total, 0)
  const wait = lineupAt(team.active, env.decide.weeks[0], env.decide).total + total(baseline.weeks.slice(1))
  const ok = ev.rosterAfter.length <= ev.limit && !ev.anyway.drops.some((id) => team.reserve.includes(id)) && total(ev.weeks) > wait + 0.05
  return ok && idsOf(ev.anyway).length
    ? { moves: ev.anyway, ev, held: true }
    : { moves: { activations: [], toIr: [], drops: [] }, ev: null, held: true }
}

/** One start/sit change. */
export interface Swap {
  /** The slot the new starter goes in. */
  slot: string
  in: string
  /** Who sits, or null when the slot was empty. */
  out: string | null
  /** Starters who change slots to make it fit. */
  shifts: { id: string; slot: string }[]
  /** Projected points it adds. */
  gain: number
  /** Too close for the projections to call. */
  tossUp: boolean
  /** The first kickoff among everyone it moves (ms): do it before then. Null when unknown. */
  by: number | null
}

/**
 * Gaps the projections can't call: the higher of two players came out ahead 51-54% of the time
 * under a point, and kickers no better than that up to three (measured on 2026).
 */
export const tossUp = (gain: number, pos: string) => gain < (pos === 'K' ? 3 : 1)

export const firstOf = (times: (number | null | undefined)[]): number | null => {
  const known = times.filter((t): t is number => !!t)
  return known.length ? Math.min(...known) : null
}

export interface StartSitCtx extends LineupCtx {
  posOf: (id: string) => string
  started: (id: string) => boolean
  /** When his game kicks off (ms); 0 or null when unknown. */
  kickoff: (id: string) => number | null
}

/**
 * From the lineup set in Sleeper to the best one `roster` can still field, one swap at a time,
 * soonest kickoff first. Starters who stay keep their slots unless a swap needs them to move,
 * and a tie keeps the one already starting. `lineup` is where it ends up.
 */
export function startSit(set: string[], roster: string[], week: number, ctx: StartSitCtx): { swaps: Swap[]; lineup: Lineup } {
  const { slots, posOf, started } = ctx
  const pts = (id: string | null) => (id ? ctx.points(id, week) : 0)
  const fits = (slot: number, id: string) => slotAccepts(slots[slot], ctx.positionsOf(id))
  const inSet = new Set(set)
  /** Cut before this: someone has to take his slot, whatever it costs. */
  const gone = (id: string | null) => !!id && !roster.includes(id)
  const best = lineupAt(roster, week, { ...ctx, points: (id, w) => ctx.points(id, w) + (inSet.has(id) ? 1e-4 : 0) })
  const starters = new Set(best.slots.flatMap((s) => (s.playerId ? [s.playerId] : [])))

  // Who's in each slot now, placed as lineupAt does when a league's slots don't line up.
  const now: (string | null)[] = slots.map(() => null)
  for (const [i, id] of set.entries()) {
    if (!id || id === '0') continue
    const at = set.length === slots.length ? i : slots.findIndex((_, k) => !now[k] && fits(k, id))
    if (at >= 0) now[at] = id
  }

  type Option = Swap & { path: number[] }
  /** Every open or freed slot a player can reach, by the fewest starters changing slots. */
  const options = (at: (string | null)[], id: string): Option[] => {
    const from = new Map<number, number>()
    const queue: number[] = []
    const reach = (who: string, via: number) => {
      for (let k = 0; k < slots.length; k++)
        if (!from.has(k) && fits(k, who) && !(at[k] && started(at[k]!))) {
          from.set(k, via)
          queue.push(k)
        }
    }
    reach(id, -1)
    const out: Option[] = []
    for (let q = 0; q < queue.length; q++) {
      const end = queue[q]
      const sits = at[end]
      if (sits && starters.has(sits)) {
        reach(sits, end)
        continue
      }
      const path = [end]
      while (from.get(path[0])! >= 0) path.unshift(from.get(path[0])!)
      const shifts = path.slice(1).map((k, i) => ({ id: at[path[i]]!, slot: slots[k] }))
      const gain = Math.round((pts(id) - pts(sits)) * 100) / 100
      out.push({
        slot: slots[path[0]], in: id, out: sits, shifts, gain, path,
        tossUp: gain >= 0 && pts(sits) > 0 && !gone(sits) && tossUp(gain, posOf(id)),
        by: firstOf([id, sits, ...shifts.map((s) => s.id)].map((x) => (x ? ctx.kickoff(x) : null))),
      })
    }
    return out
  }
  const apply = (at: (string | null)[], o: Option) => {
    const next = [...at]
    for (let i = o.path.length - 1; i > 0; i--) next[o.path[i]] = at[o.path[i - 1]]
    next[o.path[0]] = o.in
    return next
  }
  let tries = 0
  const solve = (at: (string | null)[], left: string[], losing: boolean): { swaps: Option[]; at: (string | null)[] } | null => {
    if (!left.length) return { swaps: [], at }
    if (!losing && tries++ > 500) return null
    const all = left
      .flatMap((id) => options(at, id))
      .filter((o) => losing || o.gain >= 0 || gone(o.out))
      .sort(
        (a, b) =>
          (a.by ?? Infinity) - (b.by ?? Infinity) || a.path.length - b.path.length ||
          Number(!!b.out && posOf(b.out) === posOf(b.in)) - Number(!!a.out && posOf(a.out) === posOf(a.in)) || a.gain - b.gain,
      )
    for (const o of all) {
      const rest = solve(apply(at, o), left.filter((id) => id !== o.in), losing)
      if (rest) return { swaps: [o, ...rest.swaps], at: rest.at }
    }
    return null
  }
  // Swaps that each gain exist in all but odd cases (a negative projection); then any order will do.
  const coming = [...starters].filter((id) => !now.includes(id))
  const done = solve(now, coming, false) ?? solve(now, coming, true) ?? { swaps: [], at: now }
  const lineupSlots: LineupSlot[] = slots.map((slot, i) => {
    const id = done.at[i] && starters.has(done.at[i]!) ? done.at[i] : null
    return { slot, playerId: id, points: pts(id) }
  })
  return {
    swaps: done.swaps.map(({ path, ...s }) => {
      void path
      return s
    }),
    lineup: { ...best, slots: lineupSlots, total: Math.round(lineupSlots.reduce((s, x) => s + x.points, 0) * 100) / 100 },
  }
}
