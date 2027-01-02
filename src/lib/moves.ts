// What to do now, in the order to do it: the moves the roster needs, then who to start over
// whom. The choices are the engine's (evaluateTeam, lineupAt); this turns them into steps that
// can each be made in Sleeper as they stand, by players whose games haven't kicked off.

import { edge } from './compare'
import { irEligible, lineupAt, slotAccepts, type Lineup, type LineupCtx, type LineupSlot } from './lineup'
import type { Plan } from './plan'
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

/** Takes someone out of an IR slot he's too healthy for: until that's done Sleeper refuses every add and claim. */
const clearsIr = (s: RosterStep) => !!s.in || s.fromIr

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
 * Without the cuts straight from IR that nothing depends on: they only clear the way for an
 * add, so they stay in only when a stash needs the slot.
 */
export function withoutSpareIrCuts(team: Team, moves: TeamEval['anyway'], irSlots: number): TeamEval['anyway'] {
  const fromIr = moves.drops.filter((id) => team.reserve.includes(id))
  const need = moves.toIr.length ? Math.max(0, team.reserve.length - moves.activations.length + moves.toIr.length - irSlots) : 0
  const spare = new Set(fromIr.slice(need))
  return { ...moves, drops: moves.drops.filter((id) => !spare.has(id)) }
}

export interface MovesNow {
  moves: TeamEval['anyway']
  /** The roster played out with whatever is made now; null when nothing is. */
  ev: TeamEval | null
  /** The engine's own pick has to wait for games to finish. */
  held: boolean
  /** The roster from next week on, once what's left to do is done after this week's games (`anyway`). */
  then: TeamEval | null
}

/**
 * The moves the roster needs that can be made now. When the engine's own pick involves someone
 * whose game has kicked off, the best moves without him stand in, if they beat waiting for the
 * week to end; the rest is worked out again for after it. `raw` is the points without the odds
 * of still playing.
 */
export function movesNow(team: Team, baseline: TeamEval, env: TeamEnv, started: (id: string) => boolean, raw: PointsFn): MovesNow {
  const [week, next] = env.decide.weeks
  const idsOf = (m: TeamEval['anyway']) => [...m.activations, ...m.toIr, ...m.drops]
  /** Next week's roster problem from where `now` leaves it: this week no longer counts. */
  const later = (now: TeamEval | null, moves: TeamEval['anyway']): TeamEval | null => {
    if (next === undefined) return null
    const gone = new Set(idsOf(moves))
    const reserve = [...team.reserve.filter((id) => !gone.has(id)), ...moves.toIr]
    const points: PointsFn = (id, w) => (w > week ? raw(id, w) : raw(id, week) > 0 || raw(id, next) > 0 ? 1e-9 : 0)
    const ctx = { ...env.decide, points, lock: null }
    return evaluateTeam({ ...team, active: now?.rosterAfter ?? team.active, reserve }, emptyPlan(), { ...env, view: ctx, decide: ctx, pool: [] })
  }
  if (!idsOf(baseline.anyway).some(started)) {
    // Healthy and due off IR next week, but only because his game or his cut's is under way.
    const waits = baseline.returns.some((r) => r.week === next && !env.irEligible(r.id) && [r.id, r.drop].some((id) => id && started(id)))
    return { moves: baseline.anyway, ev: baseline, held: false, then: waits ? later(baseline, baseline.anyway) : null }
  }
  const ev = evaluateTeam(team, { ...emptyPlan(), keeps: team.active.filter(started), declined: team.reserve.filter(started) }, { ...env, pool: [] })
  const moves = withoutSpareIrCuts(team, ev.anyway, env.irSlots)
  const after = later(ev, moves)
  const wait = later(null, { activations: [], toIr: [], drops: [] })
  const worth = (roster: string[], rest: TeamEval | null) =>
    lineupAt(roster, week, env.decide).total +
    (rest?.weeks ?? []).filter((w) => w.week > week).reduce((s, w) => s + w.before.slots.reduce((t, x) => t + (x.playerId ? env.decide.points(x.playerId, w.week) : 0), 0), 0)
  return idsOf(moves).length && ev.rosterAfter.length <= ev.limit && worth(ev.rosterAfter, after) > worth(team.active, wait) + 0.05
    ? { moves, ev, held: true, then: after }
    : { moves: { activations: [], toIr: [], drops: [] }, ev: null, held: true, then: wait }
}

/** One start/sit change. */
/** A swap's gain as the two numbers on screen have it, when it's one straight for the other: 11.5 over 10.6 is 0.9, whatever the decimals behind them. */
export function shownGain({ in: a, out: b, gain }: Pick<Swap, 'in' | 'out' | 'gain'>, points: (id: string) => number): number {
  const shown = b ? edge(points(a), points(b)) : gain
  return Math.abs(shown - gain) < 0.11 ? shown : gain
}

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

/** A line of the list: a roster step, a start/sit swap, a plan for a doubtful starter (with the swap that brings him in, if it takes one), and when it has to be done by. */
export type Move = { by: number | null } & ({ step: RosterStep; swap?: undefined; plan?: undefined } | { swap: Swap; plan?: Plan; step?: undefined } | { plan: Plan; swap?: undefined; step?: undefined })

const due = (m: { by: number | null }) => m.by ?? Infinity
const soonest = (list: { by: number | null }[]) => Math.min(Infinity, ...list.map(due))
/** Everyone a line names. */
const named = ({ step, swap, plan }: Move) =>
  [step?.in, step?.out, swap?.in, swap?.out, ...(swap?.shifts ?? []).map((m) => m.id), plan?.id, plan?.backup, ...(plan?.shifts ?? []).map((m) => m.id)].filter((id): id is string => !!id)

/**
 * All of it in one list, soonest kickoff first as far as each still finds what it needs done before it.
 * `pickup`: a free agent every step has to make room for before a line can use him. `addBy`: when the
 * pickup is due, and with it the steps that clear IR for him.
 */
export function inOrder(steps: RosterStep[], swaps: Swap[], kickoff: (id: string) => number | null, plans: Plan[] = [], pickup?: string, addBy: number | null = null): Move[] {
  const rest: Move[] = swaps.map((swap) => ({ swap, plan: plans.find((p) => p.id === swap.in), by: swap.by }))
  // Already starting: his line is only the check to come back for. Swaps that move anyone in it go first, in time for it.
  for (const plan of plans.filter((p) => !swaps.some((x) => x.in === p.id))) {
    const line: Move = { plan, by: plan.by }
    const before = rest.filter((m) => named(m).some((id) => named(line).includes(id)))
    for (const m of before) m.by = Math.min(due(m), plan.by)
    const at = rest.findIndex((_, i) => soonest(rest.slice(i)) > plan.by)
    rest.splice(Math.max(at < 0 ? rest.length : at, rest.lastIndexOf(before[before.length - 1]) + 1), 0, line)
  }
  const needs = (x: Move, s: RosterStep) => named(x).some((id) => id === s.in || id === s.out || id === pickup)
  const timed = steps.map((step) => ({
    step,
    by: firstOf([clearsIr(step) ? addBy : null, ...[step.in, step.out].map((id) => (id ? kickoff(id) : null))].concat(rest.filter((x) => needs(x, step)).map((x) => x.by))),
  }))
  // Activations each bring their own room, so they can trade places; cuts before and after them can't.
  const comesIn = timed.filter((m) => m.step.in).sort((a, b) => (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0))
  const left: Move[] = timed.map((m) => (m.step.in ? comesIn.shift()! : m))
  const out: Move[] = []
  while (left.length || rest.length) {
    const swapFirst = !left.length || (rest.length > 0 && !left.some((m) => needs(rest[0], m.step!)) && soonest(rest) < soonest(left))
    out.push((swapFirst ? rest : left).shift()!)
  }
  return out
}

/** A pickup as the list needs to see it. */
export interface Add {
  id: string
  drops: string[]
  toIr: string[]
  /** Who he starts over this week, if anyone, when the list has no line that starts him. */
  over: string | null
  by: number | null
  /** When whoever goes to IR for him kicks off. That needs no waiver run, so where he's claimed it only has to be done by then. */
  room?: number | null
}

/**
 * How many lines go above the pickup: those that lock sooner, those about the players it cuts,
 * stashes or starts over, those that clear IR, and any that make the room it or a later step needs. Lines that use him go below it.
 */
export function addAt(list: Move[], add: Add, team: Team, limit: number, irSlots: number): number {
  const about = [...add.drops, ...add.toIr, ...(add.over ? [add.over] : [])]
  /** Every step stays within the roster and IR limits with the pickup made `at` this point. */
  const fits = (at: number) => {
    const active = new Set(team.active)
    const ir = new Set(team.reserve)
    let ok = true
    const move = (ins: string[], cuts: string[], stash: string[]) => {
      for (const id of [...ins, ...cuts, ...stash]) if (!active.delete(id)) ir.delete(id)
      for (const id of ins) active.add(id)
      for (const id of stash) ir.add(id)
      if ((ins.length && active.size > limit) || (stash.length && ir.size > irSlots)) ok = false
    }
    for (let i = 0; i <= list.length; i++) {
      if (i === at) move([add.id], add.drops, add.toIr)
      const s = list[i]?.step
      if (s) move(s.in ? [s.in] : [], s.out && s.to === 'cut' ? [s.out] : [], s.out && s.to === 'ir' ? [s.out] : [])
    }
    return ok
  }
  const sooner = list.findIndex((_, i) => soonest(list.slice(i)) > due(add))
  let at = Math.max(sooner < 0 ? list.length : sooner, list.findLastIndex((m) => (!!m.step && clearsIr(m.step)) || named(m).some((id) => about.includes(id))) + 1)
  const uses = list.findIndex((m) => named(m).includes(add.id))
  if (uses >= 0) at = Math.max(Math.min(at, uses), list.findLastIndex((m) => !!m.step && (clearsIr(m.step) || named(m).some((id) => about.includes(id)))) + 1)
  while (at < list.length && !fits(at)) at++
  return at
}

/**
 * The list with a pickup in it: made in time for the line that uses him, if one does, or by the last waiver run
 * before that (`claimBy`, null when there's none left) where he has to be claimed.
 */
export function inOrderWith(add: Add, steps: RosterStep[], swaps: Swap[], kickoff: (id: string) => number | null, plans: Plan[], team: Team, limit: number, irSlots: number, claimBy: (deadline: number | null) => number | null | undefined = () => undefined): { moves: Move[]; addBy: number | null; addAt: number; claim: number | null | undefined; roomBy: number | null } {
  const usesOf = (list: Move[]) => list.filter((m) => named(m).includes(add.id))
  const deadline = firstOf([add.by, ...usesOf(inOrder([], swaps, kickoff, plans)).map((m) => m.by)])
  const claim = claimBy(deadline)
  const addBy = claim ?? firstOf([deadline, add.room ?? null])
  const roomBy = claim && add.room && add.room < claim ? add.room : null
  const starts = roomBy ?? addBy
  const build = (pickup?: string) => {
    const moves = inOrder(steps, swaps, kickoff, plans, pickup, starts)
    const uses = usesOf(moves)
    const at = addAt(moves, { ...add, by: starts }, team, limit, irSlots)
    return { list: { moves, addBy, addAt: at, claim, roomBy }, early: moves.slice(0, at).some((m) => uses.includes(m)) }
  }
  const { list, early } = build()
  // A line that starts him can lock before the steps that make his room: then those go first.
  return early ? build(add.id).list : list
}
