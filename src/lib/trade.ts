import { lineupAt, type Lineup, type LineupSlot, type WeekLock } from './lineup'
import type { PointsFn } from './scoring'
import type { Team } from './types'
import { rankPickups, weekGain, type Pickup } from './waivers'

export interface EvalContext {
  slots: string[]
  limit: number
  weeks: number[]
  points: PointsFn
  positionsOf: (id: string) => string[]
  /** Not on an NFL team: he can't play, so he's the first cut. */
  noTeam?: (id: string) => boolean
  /** Dynasty: what a player is worth beyond this season, in points. Cutting him loses that too. */
  keep?: (id: string) => number
  /** The week in progress for this team: players whose games have kicked off are locked. */
  lock?: WeekLock | null
}

export interface WeekResult {
  week: number
  before: Lineup
  after: Lineup
}

/** An IR player coming back: activated the first week he may play and is worth more than the cheapest cut (nobody, if there's room). */
export interface Return {
  id: string
  week: number
  drop: string | null
}

/** Everything the user decided for one team; the automatic moves fill in the rest. */
export interface TeamPlan {
  /** Trade */
  incoming: string[]
  outgoing: string[]
  /** Waiver pickups the user chose */
  adds: string[]
  /** IR players the user activated */
  activations: string[]
  /** Players the user stashed on IR */
  toIr: string[]
  /** Players the user chose to cut */
  drops: string[]
  /** Players the user refused to let the automation cut or stash */
  keeps: string[]
  /** Pickups the user removed, so the automation doesn't re-add them */
  declined: string[]
}

export const emptyPlan = (): TeamPlan => ({
  incoming: [], outgoing: [], adds: [], activations: [], toIr: [], drops: [], keeps: [], declined: [],
})

export interface TeamEnv {
  /** The weeks on screen. */
  view: EvalContext
  /** Rest of season: what automatic drops, IR moves and pickups are judged on. */
  decide: EvalContext
  irSlots: number
  irEligible: (id: string) => boolean
  /** Free agents this team can claim; null while the wire is still loading. */
  pool: string[] | null
  posOf: (id: string) => string
  /** Players carry over to next season (keeper, dynasty). */
  keepers?: boolean
  /** The most players the league itself lets a team hold at a position. */
  positionLimit?: (pos: string) => number
  /** Locked before `pick` could take his place, so he can't be the cut for him. */
  stuck?: (id: string, pick: string) => boolean
}

export interface TeamEval {
  incoming: string[]
  outgoing: string[]
  /** Active roster after every move. */
  rosterAfter: string[]
  /** IR after every move. */
  irAfter: string[]
  /** Active roster size right after the trade and the user's own moves. */
  sizeAfterTrade: number
  limit: number
  drops: string[]
  autoDrops: string[]
  stashed: string[]
  autoIr: string[]
  adds: string[]
  autoAdds: string[]
  activations: string[]
  autoActivations: string[]
  /** IR players coming back in a later week, with who gets cut for them. */
  returns: Return[]
  /** IR returns the team would make without the trade (the baseline). */
  returnsBefore: Return[]
  /** What the roster needs with or without this plan: healthy players off IR, stashes and cuts to be legal. */
  anyway: { activations: string[]; toIr: string[]; drops: string[] }
  /** Best pickups for the spots the trade opened, before any were filled. */
  options: Pickup[]
  /** Spots the automation couldn't fill yet (wire loading, or nobody worth adding). */
  openSpots: number
  scanning: boolean
  weeks: WeekResult[]
  /** Automatic moves already counted in the "before" lineups: this team would make them without the trade. */
  beforeMoves: { adds: string[]; activations: string[]; toIr: string[]; drops: string[] }
  beforeTotal: number
  afterTotal: number
  delta: number
}

function lineupFor(ids: string[], week: number, ctx: EvalContext): Lineup {
  return lineupAt(ids, week, ctx)
}

function horizonTotal(ids: string[], ctx: EvalContext): number {
  return ctx.weeks.reduce((s, w) => s + lineupFor(ids, w, ctx).total, 0)
}

/** Lineups over the context's weeks when IR players play again from the week they're back. */
function horizonWithIr(ids: string[], ir: string[], ctx: EvalContext, back: (id: string, week: number) => boolean): number {
  return ctx.weeks.reduce((s, w) => s + lineupFor([...ids, ...ir.filter((id) => back(id, w))], w, ctx).total, 0)
}

/** Active roster in a given week once the scheduled IR returns (and their cuts) have happened. */
function rosterAt(active: string[], returns: Return[], week: number): string[] {
  let ids = active
  for (const r of returns) {
    if (r.week > week) continue
    ids = [...ids.filter((id) => id !== r.drop), r.id]
  }
  return ids
}

function rawTotal(id: string, ctx: EvalContext): number {
  return ctx.weeks.reduce((s, w) => s + ctx.points(id, w), 0)
}

/**
 * Pick `count` players to take off the active roster: repeatedly the one whose loss
 * hurts the optimal lineups least over the context's weeks, tie-breaking on lowest
 * raw projection. A player with no NFL team goes before any of them.
 */
export function chooseDrops(
  roster: string[],
  count: number,
  protectedIds: Set<string>,
  ctx: EvalContext,
  allowed: (id: string) => boolean = () => true,
  /** Stashing on IR rather than cutting: the player still counts from the week he's back. */
  stash?: { ir: string[]; back: (id: string, week: number) => boolean },
): string[] {
  let current = [...roster]
  const drops: string[] = []
  const value = (ids: string[], gone: string[]) =>
    stash ? horizonWithIr(ids, [...stash.ir, ...gone], ctx, stash.back) : horizonTotal(ids, ctx)
  for (let k = 0; k < count; k++) {
    const base = value(current, drops)
    let best: { id: string; loss: number; raw: number } | null = null
    const can = current.filter((id) => !protectedIds.has(id) && allowed(id))
    const jobless = stash ? [] : can.filter((id) => ctx.noTeam?.(id))
    for (const id of jobless.length ? jobless : can) {
      const loss = base - value(current.filter((x) => x !== id), [...drops, id]) + (stash ? 0 : (ctx.keep?.(id) ?? 0))
      const raw = rawTotal(id, ctx)
      if (!best || loss < best.loss - 1e-6 || (Math.abs(loss - best.loss) <= 1e-6 && raw < best.raw)) {
        best = { id, loss, raw }
      }
    }
    if (!best) break
    drops.push(best.id)
    current = current.filter((x) => x !== best.id)
  }
  return drops
}

/**
 * Whether an IR player may play in a week: he's projected to score, and it isn't the
 * current week while he's still IR-eligible (he can't be activated yet). A player
 * sitting on IR without an IR-eligible tag is healthy and comes off this week.
 */
function backWhen(env: TeamEnv) {
  const now = env.decide.weeks[0]
  return (id: string, week: number) => (week > now || !env.irEligible(id)) && env.decide.points(id, week) > 0
}

/**
 * Schedule IR returns over the rest of the season, week by week. With room he's simply
 * activated. On a full roster he goes in the pool of possible cuts with everyone else:
 * if he's the cheapest from that week on, counted at his odds of playing, he stays on IR
 * and is looked at again the next week. Players the user kept on IR stay there.
 */
function scheduleReturns(
  active: string[],
  reserve: string[],
  protectedIds: Set<string>,
  limit: number,
  env: TeamEnv,
): Return[] {
  const back = backWhen(env)
  const out: Return[] = []
  let current = [...active]
  for (const week of env.decide.weeks) {
    const from = { ...env.decide, weeks: env.decide.weeks.filter((w) => w >= week) }
    for (const id of reserve) {
      if (current.includes(id) || out.some((r) => r.id === id) || !back(id, week)) continue
      const withHim = [...current, id]
      let drop: string | null = null
      if (withHim.length > limit) {
        // Left on IR he's still on the team, so he isn't a cut and what he's worth later isn't lost.
        const keep = from.keep && ((x: string) => (x === id ? 0 : from.keep!(x)))
        drop = chooseDrops(withHim, 1, new Set([...protectedIds, ...out.map((r) => r.id)]), { ...from, keep })[0] ?? id
        // Worth it in the end, but not this week: the cut can wait until he's likelier to play.
        const now = { ...env.decide, weeks: [week], keep: undefined }
        if (drop === id || chooseDrops(withHim, 1, new Set(), now, (x) => x === id || x === drop)[0] === id) continue
      }
      current = withHim.filter((x) => x !== drop)
      out.push({ id, week, drop })
    }
  }
  return out
}

interface Settled {
  active: string[]
  reserve: string[]
  sizeAfterTrade: number
  drops: string[]
  autoDrops: string[]
  stashed: string[]
  autoIr: string[]
  autoAdds: string[]
  autoActivations: string[]
  options: Pickup[]
  open: number
  scanning: boolean
  returns: Return[]
}

/**
 * Apply a trade plus the user's moves, then make the roster legal the smart way,
 * judged over the rest of the season:
 *   healthy on IR   -> activate him now, which also frees his IR slot
 *   over the limit  -> stash IR-eligible players first (free), then cut the cheapest
 *   under the limit -> fill each open spot with the best pickup
 *   back later      -> activate each IR player once he's worth more than the cheapest cut then
 */
function settle(team: Team, plan: TeamPlan, env: TeamEnv): Settled {
  const { view, decide } = env
  const back = backWhen(env)
  const out = new Set(plan.outgoing)
  let reserve = team.reserve.filter((id) => !out.has(id) && !plan.activations.includes(id))
  // Deduped: a player can only be on the roster once, whatever the plan says.
  const traded = [...new Set([...team.active.filter((id) => !out.has(id)), ...plan.incoming, ...plan.adds, ...plan.activations])]

  // Healthy players sitting on IR come off it now (Sleeper won't allow moves until they do),
  // before anything else, so the slot they leave can take someone who's out.
  let autoActivations = reserve.filter((id) => !env.irEligible(id) && !plan.declined.includes(id) && back(id, decide.weeks[0]))
  reserve = reserve.filter((id) => !autoActivations.includes(id))

  const irRoom = Math.max(0, env.irSlots - reserve.length)
  const stashed = plan.toIr.filter((id) => traded.includes(id)).slice(0, irRoom)
  let active = traded.filter((id) => !stashed.includes(id))
  const sizeAfterTrade = active.length
  const limit = view.limit

  const drops = plan.drops.filter((id) => active.includes(id))
  active = [...active.filter((id) => !drops.includes(id)), ...autoActivations]

  // Over the limit: IR first, it costs nothing to stash a player who can't play anyway,
  // and he still counts from the week he's back.
  let over = active.length - limit
  const autoIr =
    over > 0 && irRoom - stashed.length > 0
      ? chooseDrops(active, Math.min(over, irRoom - stashed.length), new Set(plan.keeps), decide, env.irEligible, {
          ir: [...reserve, ...stashed],
          back,
        })
      : []
  active = active.filter((id) => !autoIr.includes(id))
  over -= autoIr.length

  // A player who only comes off IR because he has to can be the cut himself: then he's dropped, not activated.
  const staying = new Set([...plan.incoming, ...plan.adds, ...plan.activations, ...plan.keeps])
  const autoDrops = over > 0 ? chooseDrops(active, over, staying, decide) : []
  active = active.filter((id) => !autoDrops.includes(id))
  autoActivations = autoActivations.filter((id) => !autoDrops.includes(id))

  // Under the limit: fill each spot with the best ROS add, re-ranking after each pick
  // so the second pickup accounts for the first (no two backup TEs).
  const autoAdds: string[] = []
  let options: Pickup[] = []
  let open = limit - active.length
  const scanning = open > 0 && env.pool === null
  if (open > 0) {
    let candidates = (env.pool ?? []).filter((id) => !plan.declined.includes(id) && !active.includes(id))
    while (open > 0 && candidates.length) {
      const ranked = rankPickups(active, candidates, decide, env.posOf, 6, (pos, have) => have >= (env.positionLimit?.(pos) ?? Infinity))
      if (!options.length) options = ranked
      const pick = ranked[0]
      if (!pick) break
      autoAdds.push(pick.id)
      active = [...active, pick.id]
      candidates = candidates.filter((id) => id !== pick.id)
      open--
    }
  }

  const ir = [...reserve, ...stashed, ...autoIr]
  const returns = scheduleReturns(
    active,
    ir.filter((id) => !plan.declined.includes(id)),
    staying,
    limit,
    env,
  )
  return { active, reserve: ir, sizeAfterTrade, drops, autoDrops, stashed, autoIr, autoAdds, autoActivations, options, open, scanning, returns }
}

/**
 * Before vs after the trade, both played out the same way: IR players come back the week
 * they're back, so a return you'd get anyway isn't credited to the trade,
 * and trading away a player on IR costs every week he'd have started.
 */
export function evaluateTeam(team: Team, plan: TeamPlan, env: TeamEnv): TeamEval {
  const { view } = env
  // The baseline can fill an open roster spot from the same wire: a pickup that was there
  // for the taking before the trade isn't something the trade earned.
  const base = settle(team, { ...emptyPlan(), keeps: plan.keeps, declined: plan.declined }, env)
  const after = settle(team, plan, env)

  const weeks = view.weeks.map((week) => ({
    week,
    before: lineupFor(rosterAt(base.active, base.returns, week), week, view),
    after: lineupFor(rosterAt(after.active, after.returns, week), week, view),
  }))
  const round = (x: number) => Math.round(x * 100) / 100
  const beforeTotal = round(weeks.reduce((s, w) => s + w.before.total, 0))
  const afterTotal = round(weeks.reduce((s, w) => s + w.after.total, 0))

  return {
    incoming: plan.incoming,
    outgoing: plan.outgoing,
    rosterAfter: after.active,
    irAfter: after.reserve,
    sizeAfterTrade: after.sizeAfterTrade,
    limit: view.limit,
    drops: [...after.drops, ...after.autoDrops],
    autoDrops: after.autoDrops,
    stashed: after.stashed,
    autoIr: after.autoIr,
    adds: plan.adds,
    autoAdds: after.autoAdds,
    activations: plan.activations,
    autoActivations: after.autoActivations,
    returns: after.returns,
    returnsBefore: base.returns,
    anyway: { activations: base.autoActivations, toIr: base.autoIr, drops: base.autoDrops },
    options: after.options,
    openSpots: after.open,
    scanning: after.scanning,
    weeks,
    beforeMoves: { adds: base.autoAdds, activations: base.autoActivations, toIr: base.autoIr, drops: base.autoDrops },
    beforeTotal,
    afterTotal,
    delta: round(afterTotal - beforeTotal),
  }
}

export type MoveTag = 'acquired' | 'elevated' | 'benched' | null

/** How a player's role changed between the before/after lineups of one week. */
export function moveTags(result: WeekResult, incoming: string[]): Map<string, MoveTag> {
  const before = new Set(result.before.slots.map((s) => s.playerId).filter(Boolean))
  const after = new Set(result.after.slots.map((s) => s.playerId).filter(Boolean))
  const tags = new Map<string, MoveTag>()
  for (const id of after) {
    if (!id) continue
    if (incoming.includes(id)) tags.set(id, 'acquired')
    else if (!before.has(id)) tags.set(id, 'elevated')
  }
  for (const id of result.after.bench) {
    if (before.has(id)) tags.set(id, 'benched')
    else if (incoming.includes(id)) tags.set(id, 'acquired')
  }
  return tags
}

export interface PlannedPickup extends Pickup {
  /** Lineup points the move adds over the horizon, the whole roster played out (kicker and defense swaps shrunk: `swapKept`). */
  net: number
  /** `net` with this week's gap as projected, not shrunk: what `tossUp` is measured on. */
  gap: number
  /** Everyone cut for him, beyond the cuts the roster needs anyway (`ev.anyway`). */
  drops: string[]
  /** Bench players moved into an open IR slot to make room instead. */
  toIr: string[]
  /** IR-slot returns this move changes (who gets cut when they're back). */
  returns: Return[]
  /** The full before/after, for week-by-week detail. */
  ev: TeamEval
  /** The league allows no more at his position, so someone there had to make way. */
  full: boolean
}

/**
 * Free agents as real moves on a whole roster: each shortlisted pickup is played out with
 * the same engine as a trade, so an IR-eligible bench player goes into an open IR slot
 * before anyone is cut, and players in the IR slot come back once they're
 * worth the cheapest cut then. Moves the roster needs anyway come first and are the same
 * for every pickup. Whoever costs the lineup least makes way, at any position. A kicker or
 * defense takes the place of the one he starts over, unless keeping both adds more, and so does
 * anyone at a position where the league allows no more. One who is hurt goes to an open IR slot
 * instead, if he can. Kept only if the roster comes out ahead, in a dynasty league counting the years ahead too.
 */
export function planPickups(team: Team, candidates: string[], env: TeamEnv, limit = 5): PlannedPickup[] {
  const ctx = env.decide
  const baseline = evaluateTeam(team, emptyPlan(), { ...env, pool: [] })
  const same = (a: Return, b: Return) => a.id === b.id && a.week === b.week && a.drop === b.drop
  const { anyway, rosterAfter: roster } = baseline
  const irOpen = baseline.irAfter.length < env.irSlots
  /** Dynasty: what the move gives up for the years ahead. A few points now aren't worth a good young player. */
  const later = (m: { id: string; drops: string[] }) => (ctx.keep ? m.drops.reduce((s, id) => s + ctx.keep!(id), 0) - ctx.keep(m.id) : 0)
  return rankPickups(roster, candidates, ctx, env.posOf, limit + 5)
    .flatMap((pick) => {
      const pos = env.posOf(pick.id)
      const there = roster.filter((id) => env.posOf(id) === pos)
      const full = there.length >= (env.positionLimit?.(pos) ?? Infinity)
      const swaps = full || ((pos === 'K' || pos === 'DEF') && there.length >= ctx.slots.filter((s) => s === pos).length)
      const stuck = roster.filter((id) => env.stuck?.(id, pick.id) && !anyway.drops.includes(id) && !(irOpen && env.irEligible(id)))
      const playOut = (out: string | null, keeps: string[]) => {
        const ir = out && irOpen && env.irEligible(out)
        const plan: TeamPlan = {
          ...emptyPlan(),
          adds: [pick.id],
          toIr: out && ir ? [...anyway.toIr, out] : anyway.toIr,
          drops: out && !ir ? [...anyway.drops, out] : anyway.drops,
          keeps,
        }
        const ev = evaluateTeam(team, plan, { ...env, pool: [] })
        const gains = ev.weeks.map((w) => ({ week: w.week, ...weekGain(ctx, env.posOf, pick.id, w.week, w.before, w.after) }))
        const net = gains.reduce((s, g) => s + g.raw * g.kept, 0)
        const gap = gains.reduce((s, g) => s + g.raw * (g.week === ctx.weeks[0] ? 1 : g.kept), 0)
        return {
          ...pick,
          net: Math.max(0, Math.round(net * 100) / 100),
          gap: Math.round(gap * 100) / 100,
          drops: ev.drops.filter((id) => !anyway.drops.includes(id)),
          toIr: [...ev.stashed, ...ev.autoIr].filter((id) => !anyway.toIr.includes(id)),
          returns: ev.returns.filter((r) => !baseline.returns.some((b) => same(b, r))),
          ev,
          full,
        }
      }
      // With nobody left who can still be cut, he's shown with the cut he'd have taken: My team knows when it's too late.
      const anyone = () => {
        const m = playOut(null, stuck)
        return stuck.length && m.ev.rosterAfter.length > ctx.limit ? playOut(null, []) : m
      }
      const free = there.filter((id) => !stuck.includes(id))
      const raw = (id: string) => ctx.weeks.reduce((s, w) => s + ctx.points(id, w), 0)
      const ways = swaps ? (free.length ? free : there).sort((a, b) => Number(env.irEligible(b)) - Number(env.irEligible(a)) || raw(a) - raw(b)).map((id) => playOut(id, stuck)) : []
      if (!full) ways.push(anyone())
      // The first of equals: his own position before the rest of the roster, the hurt and the lowest projection first.
      const worth = (m: (typeof ways)[number]) => m.net - later(m)
      return ways.length ? [ways.reduce((a, b) => (worth(b) > worth(a) + 0.05 ? b : a))] : []
    })
    .filter((m) => m.net > 0.05 && m.net > later(m))
    .sort((a, b) => b.net - later(b) - (a.net - later(a)) || b.total - a.total)
    .slice(0, limit)
}

/** Your pickups as My team worked them out (playoff odds and all), so other tabs show the same list. */
export interface SharedPickups {
  leagueId: string
  rosterId: number
  /** The weeks that still count, and how much each counts. */
  weeks: number[]
  weights: Record<number, number>
  weighted: boolean
  /** The moves to make first, whichever pickup he picks. */
  anyway: TeamEval['anyway'] | null
  /** What to know before acting on the drops. */
  note: string
  /** Out of the title race where players carry over: the game left, and the cuts that would lose someone for good for it. */
  forGood: { game: string; ids: string[] } | null
  /** `wait`: hurt players ahead of the one he'd drop, whose status is worth knowing before the cut. `late`: it comes after the deadline. */
  list: { id: string; net: number; drops: string[]; toIr: string[]; wait: string[]; late: boolean }[]
  /** Your week as My team has it, for the player comparison. */
  team: SharedTeam
}

/** My team's best lineup and what its list says, so the comparison repeats it rather than working it out again. */
export interface SharedTeam {
  /** On a bye, knocked out or done: this week's lineup counts for nothing. */
  noGame: boolean
  bestBall: boolean
  /** Who can start this week, and the lineup set in Sleeper. */
  roster: string[]
  set: string[]
  /** This week's best lineup, settled now, and its points. */
  lineup: LineupSlot[]
  total: number
  /** The roster for the week the page opens on, once this one is over. */
  next: string[]
  /** The swaps on the list, and the toss-ups left off it (`close`). */
  swaps: { in: string; out: string | null; gain: number; tossUp: boolean; close: boolean }[]
  plans: { id: string; backup: string; odds: number }[]
  /** The suggested pickup that has to be claimed, when it does. */
  claim: string | null
  /** Who each pickup starts over the first week he does, in the best lineup. Who he takes the place of in the lineup set in Sleeper is in `swaps`. */
  over: Record<string, string>
  /** What's left of a player's game once in-game news is counted, when it isn't all of it. */
  factors: Record<string, number>
}
