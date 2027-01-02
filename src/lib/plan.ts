// Doubtful players the choice can wait on: start him, and if he's ruled out before his game, someone
// on the bench who plays later takes the spot. The projections price him as if it had to be settled
// now, at his odds times his points; a plan adds what the backup brings on the days he's out.

import { startSit, tossUp, type StartSitCtx, type Swap } from './moves'
import type { Lineup } from './lineup'

export interface Plan {
  /** The doubtful player to start. */
  id: string
  slot: string
  /** Who takes his place if he's out: he plays later and fits as it stands. */
  backup: string
  /** Starters, all playing later too, who change slots to let the backup in. */
  shifts: Swap['shifts']
  /** His chance to play, which the whole gain rests on. */
  odds: number
  /** Expected points over settling it now. */
  gain: number
  /** Settled now, he'd sit: the plan is the only reason to start him. */
  sitsNow: boolean
  /** His kickoff (ms): the choice has to be made by then. */
  by: number
}

/** A lineup this close to the best one is left alone: the projections can't call it. Playcaller's MEANINGFUL is the same. */
const MEANINGFUL = 1
/** At this chance of playing or less, a starter counts as out. */
const AS_GOOD_AS_OUT = 0.05

/**
 * The swaps that are toss-ups, left off the list: all but the pickup's and the plans' own, when everyone set can play
 * and the best lineup is under a point better in all. Ones that share a player with those stay, as they need each other.
 * `on`: the roster the set lineup is read against.
 */
export function closeCalls({ swaps, plans, settled }: ReturnType<typeof kickoffPlans>, set: string[], on: string[], week: number, ctx: Pick<StartSitCtx, 'slots' | 'points' | 'started'> & { full: (id: string) => number }, add?: string): Swap[] {
  const plays = (id: string) => on.includes(id) && (ctx.started(id) || ctx.points(id, week) > AS_GOOD_AS_OUT * ctx.full(id))
  if (set.length < ctx.slots.length || !set.every(plays)) return []
  if (Math.round((settled.total - set.reduce((sum, id) => sum + ctx.points(id, week), 0)) * 100) >= MEANINGFUL * 100) return []
  const namedIn = (x: Swap) => [x.in, x.out, ...x.shifts.map((s) => s.id)]
  const firm = (x: Swap) => x.in === add || plans.some((p) => p.id === x.in)
  const tied = new Set([...plans.flatMap((p) => [p.id, p.backup, ...p.shifts.map((s) => s.id)]), ...swaps.filter(firm).flatMap(namedIn)])
  const loose = swaps.filter((x) => !firm(x))
  return loose.some((x) => namedIn(x).some((id) => id && tied.has(id))) ? [] : loose
}

/** A plan worth less than this isn't worth coming back for. */
const WORTH_IT = 1

/**
 * The plans worth making, best first, and the swaps to make now with them in: the list never
 * benches a player a plan starts. A swap's gain is on the projections alone; a plan's is apart.
 * `settled` is the best lineup if everything had to be settled now, `full` a player's points if he
 * plays. No two plans use the same player, nor anyone in `skip`.
 */
export function kickoffPlans(set: string[], roster: string[], week: number, ctx: StartSitCtx & { full: (id: string) => number }, skip: string[] = []): { plans: Plan[]; swaps: Swap[]; lineup: Lineup; settled: Lineup } {
  const settled = startSit(set, roster, week, ctx)
  const starts = (lu: Lineup, id: string) => lu.slots.some((s) => s.playerId === id)
  /** What a planned starter's spot is worth, his backup included. */
  const worth = new Map<string, number>()
  const plans: Plan[] = []
  const usedBy = (p: Plan) => [p.id, p.backup, ...p.shifts.map((s) => s.id)]
  const solve = (from: string[], ids: string[], points: Map<string, number>, over?: Partial<StartSitCtx>) =>
    startSit(from, ids, week, { ...ctx, ...over, points: (id, w) => points.get(id) ?? ctx.points(id, w) })

  /** The swaps and lineup with the plans so far in, and what they're worth with every backup counted. */
  let now = { swaps: settled.swaps, lineup: settled.lineup, total: settled.lineup.total }
  const planFor = (id: string): { plan: Plan; now: typeof now } | null => {
    const kick = ctx.kickoff(id)
    const full = ctx.full(id)
    const odds = full > 0 ? ctx.points(id, week) / full : 1
    const used = new Set([...skip, ...plans.flatMap(usedBy)])
    if (!kick || ctx.started(id) || odds <= 0 || odds >= 1 || used.has(id)) return null
    const { swaps, lineup: plays } = solve(set, roster, new Map([...worth, [id, full]]))
    const at = plays.slots.find((s) => s.playerId === id)
    // The plans already made have to stand: same slots, backups still on the bench.
    if (!at || plans.some((p) => starts(plays, p.backup) || [p.id, ...p.shifts.map((s) => s.id)].some((x) => plays.slots.findIndex((s) => s.playerId === x) !== now.lineup.slots.findIndex((s) => s.playerId === x)))) return null
    // He's out: everyone who has kicked off by his game is where he was left.
    const from = plays.slots.map((s) => s.playerId ?? '0')
    const started = (x: string) => x !== id && (ctx.started(x) || (ctx.kickoff(x) ?? 0) <= kick)
    const out = solve(from, roster.filter((x) => x !== id && (!used.has(x) || starts(plays, x))), worth, { started, lock: { week, set: from, started } })
    const [sub, ...more] = out.swaps
    if (!sub || more.length || sub.out !== id || ctx.points(sub.in, week) <= 0 || sub.shifts.some((s) => used.has(s.id))) return null
    const total = odds * plays.total + (1 - odds) * out.lineup.total
    return {
      plan: { id, slot: at.slot, backup: sub.in, shifts: sub.shifts, odds, gain: Math.round((total - now.total) * 100) / 100, sitsNow: !starts(settled.lineup, id), by: kick },
      now: { swaps, lineup: plays, total },
    }
  }

  for (;;) {
    const best = roster.flatMap((id) => planFor(id) ?? []).sort((a, b) => b.plan.gain - a.plan.gain)[0]
    if (!best || best.plan.gain < WORTH_IT) break
    plans.push(best.plan)
    now = best.now
    worth.set(best.plan.id, now.total - (now.lineup.total - ctx.full(best.plan.id)))
  }
  if (!plans.length) return { plans, ...settled, settled: settled.lineup }
  // Back on the projections alone, for what's shown.
  const pts = (id: string | null) => (id ? ctx.points(id, week) : 0)
  const slots = now.lineup.slots.map((s) => ({ ...s, points: pts(s.playerId) }))
  return {
    plans,
    settled: settled.lineup,
    swaps: now.swaps.map((x) => {
      if (!worth.has(x.in)) return x
      const gain = Math.round((pts(x.in) - pts(x.out)) * 100) / 100
      return { ...x, gain, tossUp: gain >= 0 && pts(x.out) > 0 && tossUp(gain, ctx.posOf(x.in)) }
    }),
    lineup: { ...now.lineup, slots, total: Math.round(slots.reduce((s, x) => s + x.points, 0) * 100) / 100 },
  }
}
