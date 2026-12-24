import { lineupAt, SLOT_ELIGIBILITY } from './lineup'
import { edgeReliability } from './playerRanks'
import { scoreStats } from './scoring'
import { getWeekRows } from './sleeper'
import type { EvalContext } from './trade'
import type { Player } from './types'

/**
 * Shortlist free agents worth evaluating: the best few unrostered players at each
 * position the league can start, by this week's projection. The full horizon value is
 * computed later from per-player projections. Throws when the week can't be had, so an
 * outage isn't taken for an empty waiver wire.
 */
export async function freeAgentShortlist(
  season: string,
  week: number,
  rostered: Set<string>,
  players: Map<string, Player>,
  slots: string[],
  scoring: Record<string, number>,
  perPosition = 10,
): Promise<string[]> {
  const startable = new Set(slots.flatMap((s) => SLOT_ELIGIBILITY[s] ?? []))
  const rows = await getWeekRows(season, week, startable.has('LB') || startable.has('DL') || startable.has('DB'))
  const byPos = new Map<string, { id: string; pts: number }[]>()
  for (const r of rows) {
    const p = players.get(r.player_id)
    if (!p || rostered.has(p.id) || !p.team || !startable.has(p.pos)) continue
    if (p.injury && ['Out', 'IR', 'PUP', 'Sus'].includes(p.injury)) continue
    const pts = scoreStats(r.stats ?? {}, scoring)
    if (pts <= 0) continue
    byPos.set(p.pos, [...(byPos.get(p.pos) ?? []), { id: p.id, pts }])
  }
  return [...byPos.values()].flatMap((list) =>
    list
      .sort((a, b) => b.pts - a.pts)
      .slice(0, perPosition)
      .map((x) => x.id),
  )
}

const SIDELINED = new Set(['Out', 'IR', 'PUP', 'Sus'])

/** Free agents worth judging against a roster: the best few available at each position, from players ranked best first. */
export function pickupCandidates(
  ranked: { id: string; pos: string }[],
  owned: Set<string>,
  players: Map<string, Player>,
  perPosition = 8,
): string[] {
  const count = new Map<string, number>()
  const out: string[] = []
  for (const r of ranked) {
    if (owned.has(r.id) || SIDELINED.has(players.get(r.id)?.injury ?? '')) continue
    const n = (count.get(r.pos) ?? 0) + 1
    count.set(r.pos, n)
    if (n <= perPosition) out.push(r.id)
  }
  return out
}

export interface Pickup {
  id: string
  /** Points added to the optimal lineups over the horizon. */
  gain: number
  /** Weeks in the horizon where this player would start. */
  startWeeks: number[]
  /** Raw projected points over the horizon. */
  total: number
  reason: string
  /** His position is full: the player there who makes way for him. */
  swap: string | null
}

/**
 * Share of a week's gain to count when a kicker or defense replaces another one. Projected
 * gaps between them barely hold past the current week (EDGE_KEPT in playerRanks.ts). When
 * one of the two isn't playing (a bye, out) the gap is real and counts in full.
 */
export function swapKept(ctx: EvalContext, pos: string, id: string, out: string | null, week: number): number {
  if (!out || (pos !== 'K' && pos !== 'DEF') || ctx.points(out, week) <= 0 || ctx.points(id, week) <= 0) return 1
  return edgeReliability(ctx.weeks[0])(pos, week)
}

const HOUR = 3_600_000
const PACIFIC = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
const pacific = (ms: number) => {
  const parts = PACIFIC.formatToParts(ms)
  const of = (type: string) => parts.find((p) => p.type === type)!.value
  return { day: of('weekday'), hour: Number(of('hour')) }
}

/**
 * Leagues with waivers on every day: nobody can be added on the spot, only claimed at a daily run. The last run
 * still to come that a pickup due by `deadline` can go through at, null when there's none left, and undefined
 * where the rule isn't known to hold. The settings are undocumented (README: how it was measured), so it's
 * kept to exactly what was seen: `daily_waivers_days` 5461, runs Wednesday to Sunday, done within the hour.
 */
export function claimBy(settings: Record<string, unknown>, deadline: number | null, now: number): number | null | undefined {
  const at = settings.daily_waivers_hour
  if (settings.daily_waivers !== 1 || settings.daily_waivers_days !== 5461 || typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at > 23 || !deadline) return undefined
  const none = ['Mon', 'Tue']
  if (none.includes(pacific(deadline).day)) return undefined
  let run = Math.floor(deadline / HOUR) * HOUR - HOUR
  while (pacific(run).hour !== at) run -= HOUR
  return run > now && !none.includes(pacific(run).day) ? run : null
}

/** How many of a position a roster can usefully hold before the next one is dead weight. */
export function positionCaps(slots: string[]): Record<string, number> {
  const count = (pred: (s: string) => boolean) => slots.filter(pred).length
  const sf = count((s) => s === 'SUPER_FLEX')
  return {
    QB: count((s) => s === 'QB') + sf + 1,
    TE: count((s) => s === 'TE') + 1,
    K: count((s) => s === 'K'),
    DEF: count((s) => s === 'DEF'),
  }
}

/** Starting demand per position: fixed slots, plus an even share of each flex it fits. */
export function demand(slots: string[], pos: string): number {
  let d = 0
  for (const s of slots) {
    const ok = SLOT_ELIGIBILITY[s] ?? []
    if (ok.includes(pos)) d += 1 / ok.length
  }
  return d
}

/**
 * Rank pickups for a roster by what they actually add to its optimal lineups over the
 * horizon. That's positionally aware by construction: a third QB never starts in a
 * one-QB league, so he adds nothing however many points he's projected. Ties (pure
 * depth adds) go to the position the roster is thinnest at relative to what it starts.
 * At a full position `canSwap` allows, he's judged as a straight swap for
 * whoever there is best replaced, over every week: better this week and worse next can lose.
 */
export function rankPickups(
  roster: string[],
  candidates: string[],
  ctx: EvalContext,
  posOf: (id: string) => string,
  limit = 6,
  canSwap: (pos: string) => boolean = () => false,
): Pickup[] {
  const caps = positionCaps(ctx.slots)
  const counts = new Map<string, number>()
  for (const id of roster) counts.set(posOf(id), (counts.get(posOf(id)) ?? 0) + 1)

  const base = ctx.weeks.map((w) =>
    lineupAt(roster, w, ctx).total,
  )

  const totalOf = (id: string) => ctx.weeks.reduce((s, w) => s + ctx.points(id, w), 0)
  const out: (Pickup & { need: number })[] = []
  for (const id of candidates) {
    if (roster.includes(id)) continue
    const pos = posOf(id)
    const have = counts.get(pos) ?? 0
    const cap = caps[pos]
    // Hard cap at QB/TE/K/DEF: two QBs (one-QB league) means no third, however well
    // he projects. Upgrading a position that's full is a swap, not a pickup.
    const full = cap !== undefined && have >= cap
    if (full && !canSwap(pos)) continue
    const dem = demand(ctx.slots, pos)
    if (dem === 0) continue
    const total = totalOf(id)
    const playOut = (swap: string | null) => {
      const ids = [...roster.filter((x) => x !== swap), id]
      const startWeeks: number[] = []
      let gain = 0
      ctx.weeks.forEach((w, i) => {
        if (!swap && ctx.points(id, w) <= 0) return
        const d = lineupAt(ids, w, ctx).total - base[i]
        if (d > 0.005) startWeeks.push(w)
        gain += d * swapKept(ctx, pos, id, swap, w)
      })
      return { swap, gain, startWeeks }
    }
    // Whoever is best replaced; a tie (neither would start) goes to the lower projection.
    const { swap, gain, startWeeks } = full
      ? roster
          .filter((x) => posOf(x) === pos)
          .sort((a, b) => totalOf(a) - totalOf(b))
          .map(playOut)
          .reduce((a, b) => (b.gain > a.gain + 1e-6 ? b : a))
      : playOut(null)
    const starts = gain > 0.05
    if (full && !starts) continue
    // Depth target: the position's share of the starting lineup, scaled up to the whole
    // roster, never past the cap. Shortfall against it is what a depth add should fix.
    const target = Math.min(cap ?? Infinity, (dem * ctx.limit) / ctx.slots.length)
    const need = target - have
    if (!starts && need <= 0) continue
    const reason = starts
      ? startWeeks.length === ctx.weeks.length
        ? `Starts every week · +${gain.toFixed(1)} pts`
        : startWeeks.length <= 3
          ? `Starts Wk ${startWeeks.join(', ')} · +${gain.toFixed(1)} pts`
          : `Starts ${startWeeks.length} of ${ctx.weeks.length} wks · +${gain.toFixed(1)} pts`
      : `${pos} depth · you have ${have}`
    out.push({ id, gain: starts ? Math.round(gain * 100) / 100 : 0, startWeeks, total: Math.round(total * 10) / 10, reason, swap, need })
  }
  // Real lineup gains first; then depth at the thinnest position; no more than two per position.
  out.sort((a, b) => b.gain - a.gain || b.need - a.need || b.total - a.total)
  const perPos = new Map<string, number>()
  const picked: Pickup[] = []
  for (const { need, ...p } of out) {
    void need
    const pos = posOf(p.id)
    if ((perPos.get(pos) ?? 0) >= 2) continue
    perPos.set(pos, (perPos.get(pos) ?? 0) + 1)
    picked.push(p)
    if (picked.length >= limit) break
  }
  return picked
}
