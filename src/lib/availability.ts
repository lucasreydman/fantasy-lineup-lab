import type { Scorer } from './scoring'
import type { Player } from './types'

/*
 * An injury tag is about this week's game. Sleeper projects the weeks after it as if the
 * player is healthy, so a player who's Out now would count in full next week and his backup
 * as a backup. This layer turns where a player stands now into a chance of playing each later
 * week and the share of his projection he scores when he does, and hands his backup the share
 * of the starter's points a backup has actually picked up.
 *
 * Measured on nflverse weekly injury reports and snap counts, 2019-2026 (bye weeks skipped),
 * for QB/RB/WR/TE with an established role, 90% intervals; small groups shrunk toward the
 * average (20 events of prior weight):
 *   Out this week, first game missed: plays the next one QB 0.21, RB/WR/TE 0.35, by injury
 *   (x the average): concussion 1.34, groin/hip 1.36, shoulder 1.20, hamstring and knee 0.92,
 *   calf/achilles 0.85, foot/toe 0.72, ankle 0.71.
 *   Doubtful: plays that week 0.02 (n=161), so he's out; the next game QB 0.27, others 0.47.
 *   Out again after 2-3 misses: 0.43; after 4+: 0.36. On IR (off the report): 0.10 a week.
 *   After that, straight misses so far 1: QB 0.275 / others 0.397, 2-3: 0.27, 4-7: 0.17, 8+: 0.07.
 *   Hurt during a game (snap share under half his norm, the injury on the next report): plays the
 *   next game 0.39 (QB about half that); concussion 0.46, hamstring 0.23, groin/hip 0.31, knee
 *   0.35, foot 0.36, ankle 0.38, shoulder 0.41, ribs/back/hand about 0.5.
 *   Points once back, against his pre-injury level, by games missed (game 1, 2, 3, 4 back):
 *   none (played hurt) 0.70 0.78 0.81 0.86; 1-3: 0.95 then 1.0; 4+: 0.75 0.83 0.93 1.0;
 *   concussion 0.9 then 1.0 (n=50-120); shoulder stays low, 0.69 to 0.78 through game 4.
 *   Next man up when the starter sits (Sleeper stats 2024-26, his no-play weeks as 0), as a
 *   share of the starter's points: QB 0.95, RB 0.46, TE 0.26, WR 0.18.
 * Sleeper's projection for the week a player returns already has the dip in it (actual over
 * projected 0.98 for returns), so only weeks after the current one are touched here.
 */

const SKILL = new Set(['QB', 'RB', 'WR', 'TE'])

export type InjuryGroup = 'concussion' | 'hamstring' | 'groin' | 'knee' | 'calf' | 'foot' | 'ankle' | 'shoulder' | 'upper' | 'other'

/** The injury, from Sleeper's body part (and notes, for a concussion listed there). */
export function injuryGroup(p: Pick<Player, 'bodyPart' | 'injuryNotes'> | undefined): InjuryGroup {
  const text = `${p?.bodyPart ?? ''} ${p?.injuryNotes ?? ''}`.toLowerCase()
  if (/concussion|head/.test(text)) return 'concussion'
  if (/hamstring/.test(text)) return 'hamstring'
  if (/groin|hip|quad|adductor|pelvis|core|abdom/.test(text)) return 'groin'
  if (/calf|achilles|shin/.test(text)) return 'calf'
  if (/knee|acl|mcl|meniscus|patell/.test(text)) return 'knee'
  if (/foot|toe|heel|plantar|lisfranc/.test(text)) return 'foot'
  if (/ankle/.test(text)) return 'ankle'
  if (/shoulder|collarbone|clavicle|pectoral|ac joint/.test(text)) return 'shoulder'
  if (/rib|chest|back|hand|wrist|finger|thumb|elbow|forearm|oblique/.test(text)) return 'upper'
  return 'other'
}

const OUT_FIRST = { QB: 0.21, other: 0.35 }
const OUT_GROUP: Partial<Record<InjuryGroup, number>> = {
  concussion: 1.34, groin: 1.36, shoulder: 1.2, hamstring: 0.92, knee: 0.92, calf: 0.85, foot: 0.72, ankle: 0.71,
}
const DOUBTFUL_NEXT = { QB: 0.27, other: 0.47 }
const IN_GAME: Record<InjuryGroup, number> = {
  concussion: 0.46, hamstring: 0.23, groin: 0.31, knee: 0.35, foot: 0.36, ankle: 0.38, shoulder: 0.41, calf: 0.3, upper: 0.5, other: 0.39,
}
const IN_GAME_QB = 0.5
export const IR_WEEKLY = 0.1

/** Chance a player who has missed `missed` straight games plays the next one, once nothing more specific is known. */
export function returnHazard(missed: number, pos: string): number {
  if (missed <= 1) return pos === 'QB' ? 0.275 : 0.397
  if (missed <= 3) return 0.27
  if (missed <= 7) return 0.17
  return 0.07
}

/** Share of his usual points in his `game`th game back (1 = the first), after missing `missed`. */
export function returnKept(missed: number, game: number, group: InjuryGroup): number {
  if (game > 4) return 1
  if (group === 'shoulder') return [0.69, 0.72, 0.75, 0.78][game - 1]
  if (group === 'concussion' && missed < 4) return game === 1 ? 0.9 : 1
  if (missed === 0) return [0.7, 0.78, 0.81, 0.86][game - 1]
  if (missed <= 3) return game === 1 ? 0.95 : 1
  return [0.75, 0.83, 0.93, 1][game - 1]
}

export const BACKUP_SHARE: Record<string, number> = { QB: 0.95, RB: 0.46, TE: 0.26, WR: 0.18 }

/**
 * A position's projected points have to fall by this share of this week's before a starter with
 * no projection of his own is taken to be what's missing. Judged on Week 16 of 2026, not fitted.
 */
const MISSING_SHARE = 0.25

export interface Availability {
  /** Chance he plays that week. */
  plays: number
  /** Share of his projection he scores if he does. */
  kept: number
}

const FULL: Availability = { plays: 1, kept: 1 }

/** Tags, short of IR, that say more than this week is in doubt. */
export const SITTING = new Set(['Out', 'Doubtful', 'Sus', 'NA', 'DNR'])

/** The tag that says where he stands; one left over from his last game may only be in the reports. */
const tagNow = (p: Player) => (p.week?.carried ? p.week.status : p.injury) ?? ''

/** Where a hurt player stands at the end of the current week. */
export interface InjuryStart {
  /** Chance he plays the next game. */
  first: number
  /** Straight games missed by the end of this week; 0 when he was hurt in this week's game. */
  missed: number
  /** On IR: back at the IR rate each week. */
  ir: boolean
  group: InjuryGroup
}

/**
 * Where a player stands after the current week, or null when he's healthy (a Questionable tag
 * is about this week's game, which his projection already prices). `missed` is the games his
 * team has played since he last did, this week's included (undefined: not known); `game` is
 * whether this week's game has kicked off for his team and whether he got on the field.
 */
export function injuryStart(
  p: Player | undefined,
  missed: number | undefined,
  game: { started: boolean; played: boolean },
): InjuryStart | null {
  if (!p || !SKILL.has(p.pos)) return null
  const ir = p.status === 'Injured Reserve' || p.status === 'PUP' || p.injury === 'IR' || p.injury === 'PUP'
  const tag = tagNow(p)
  // Suspended or off the roster count as Out: how long isn't known, but he isn't sure to be back next week.
  if (!ir && !SITTING.has(tag)) return null
  const qb = p.pos === 'QB'
  const group = injuryGroup(p)
  // Hurt in this week's game.
  if (game.started && game.played && !ir) return { first: IN_GAME[group] * (qb ? IN_GAME_QB : 1), missed: 0, ir: false, group }
  const m = Math.max(ir ? 4 : 1, missed ?? 1)
  if (ir) return { first: IR_WEEKLY, missed: m, ir, group }
  if (m >= 2) return { first: m <= 3 ? 0.43 : 0.36, missed: m, ir, group }
  if (tag === 'Doubtful') return { first: DOUBTFUL_NEXT[qb ? 'QB' : 'other'], missed: m, ir, group }
  return { first: Math.min(0.9, OUT_FIRST[qb ? 'QB' : 'other'] * (OUT_GROUP[group] ?? 1)), missed: m, ir, group }
}

/**
 * Week by week from `start`: the chance he plays each of the next `ahead` games and, if he
 * does, the share of his projection he scores (which game back it is, after how long out).
 */
export function outlook(start: InjuryStart, pos: string, ahead: number): Availability[] {
  // Out with m straight misses, or back for g games after missing M.
  let out = new Map<number, number>([[start.missed, 1]])
  let back = new Map<string, number>()
  const res: Availability[] = []
  for (let j = 1; j <= ahead; j++) {
    const nextOut = new Map<number, number>()
    const nextBack = new Map<string, number>()
    for (const [key, pr] of back) {
      const [g, M] = key.split(':').map(Number)
      const k = `${Math.min(g + 1, 5)}:${M}`
      nextBack.set(k, (nextBack.get(k) ?? 0) + pr)
    }
    for (const [m, pr] of out) {
      const chance = j === 1 ? start.first : start.ir ? IR_WEEKLY : returnHazard(m, pos)
      const k = `1:${m}`
      nextBack.set(k, (nextBack.get(k) ?? 0) + pr * chance)
      nextOut.set(m + 1, (nextOut.get(m + 1) ?? 0) + pr * (1 - chance))
    }
    out = nextOut
    back = nextBack
    let plays = 0
    let kept = 0
    for (const [key, pr] of back) {
      const [g, M] = key.split(':').map(Number)
      plays += pr
      kept += pr * returnKept(M, g, start.group)
    }
    res.push({ plays, kept: plays > 0 ? kept / plays : 1 })
  }
  return res
}

/**
 * One week of the simulation's availability chain. `state` is 0 (played last week) or the
 * straight games missed; `chance` overrides the return rate (the first game after an injury
 * known now, or IR). Returns whether he plays this week and his state after it.
 */
export function stepAvailability(state: number, pos: string, u: number, healthyMiss: number, chance?: number): { plays: boolean; state: number } {
  const p = chance ?? (state === 0 ? 1 - healthyMiss : returnHazard(state, pos))
  if (u < p) return { plays: true, state: 0 }
  return { plays: false, state: state + 1 }
}

/** Straight games a player's team has played without him, through `now`; undefined if unknown. */
export function missedGames(last: number | null | undefined, teamWeeks: Set<number> | undefined, now: number): number | undefined {
  if (last === undefined) return undefined
  if (last === null) return 8
  let n = 1
  for (let w = last + 1; w < now; w++) if (!teamWeeks || teamWeeks.has(w)) n++
  return n
}

export interface AvailabilityCtx {
  players: Map<string, Player>
  /** The current week: it and earlier weeks are left alone, except for a player whose tag is about his last game (`carried`). */
  week: number
  /** Straight games his team has played without him through this week (see `missedGames`). */
  missed: (id: string) => number | undefined
  /** Did he get on the field in this week's game (as far as the live feed knows)? */
  playedNow: (id: string) => boolean
}

/**
 * Weeks after the current one, scaled for who's hurt now: a hurt player's projection times his
 * chance of playing (and the points he keeps if he does), and the next man up at his position
 * on his NFL team gets the measured share of what the starter would miss.
 */
export function withAvailability(base: Scorer, ctx: AvailabilityCtx): Scorer & { availability: (id: string, week: number) => Availability; covers: (id: string, week: number) => number } {
  const hurt: string[] = []
  /** The last week his tag is about. */
  const known = (id: string) => (ctx.players.get(id)?.week?.carried ? ctx.week - 1 : ctx.week)
  let anyCarried = false
  const byGroup = new Map<string, string[]>()
  for (const p of ctx.players.values()) {
    if (!p.team || !SKILL.has(p.pos)) continue
    const key = `${p.team}-${p.pos}`
    byGroup.set(key, [...(byGroup.get(key) ?? []), p.id])
    if (p.week?.carried) anyCarried = true
    if (SITTING.has(tagNow(p)) || p.injury === 'IR' || p.injury === 'PUP' || p.status === 'Injured Reserve' || p.status === 'PUP')
      hurt.push(p.id)
  }

  /**
   * Sleeper projects a player it expects back and leaves out one it doesn't, so a hurt player with no line in a
   * week others at his position on his team have one isn't playing: the usual odds of a return aren't his.
   */
  const ruledOut = (p: Player, week: number) =>
    base.proj(p.id, week) <= 0 && (byGroup.get(`${p.team}-${p.pos}`) ?? []).some((x) => base.proj(x, week) > 0)

  const availCache = new Map<string, Availability>()
  const availability = (id: string, week: number): Availability => {
    if (week <= known(id)) return FULL
    const key = `${id}:${week}`
    let a = availCache.get(key)
    if (!a) {
      const lv = base.live(id)
      const started = !!lv && lv.state !== 'pre'
      const p = ctx.players.get(id)
      const start = injuryStart(p, ctx.missed(id), { started, played: started && ctx.playedNow(id) })
      a = !start ? FULL : ruledOut(p!, week) ? { plays: 0, kept: 1 } : outlook(start, p!.pos, week - known(id))[week - known(id) - 1]
      availCache.set(key, a)
    }
    return a
  }

  // Each week's backup bumps, worked out the first time that week is asked for.
  const bumps = new Map<number, Map<string, number>>()
  const bumpsFor = (week: number) => {
    let out = bumps.get(week)
    if (out) return out
    out = new Map()
    for (const id of hurt) {
      const a = availability(id, week)
      const raw = base.points(id, week)
      if (a.plays >= 0.999 || raw <= 0) continue
      const p = ctx.players.get(id)!
      const share = BACKUP_SHARE[p.pos] ?? 0
      const peers = (byGroup.get(`${p.team}-${p.pos}`) ?? []).filter((x) => x !== id)
      // Only the starter's absence moves a backup: he has to be the one projected highest there.
      if (!share || peers.some((x) => base.points(x, week) > raw)) continue
      let next: string | null = null
      let best = 0
      for (const x of peers) {
        if (availability(x, week).plays < 0.9) continue
        const pts = base.points(x, week)
        if (pts > best) [next, best] = [x, pts]
      }
      // A book's line on the backup already counts the starter's chances.
      if (next && !base.priced?.(next, week)) out.set(next, (out.get(next) ?? 0) + share * (1 - a.plays) * raw)
    }
    // Sleeper sometimes has no line at all for a starter who's out, and his backups back at a backup's
    // points. He isn't expected to play (`ruledOut`), so they're worth what they're projected this week, without him.
    for (const ids of new Set(hurt.map((id) => byGroup.get(`${ctx.players.get(id)!.team}-${ctx.players.get(id)!.pos}`)!))) {
      // Too many receivers share the work for a dip to say one of them is missing.
      if (ctx.players.get(ids[0])!.pos === 'WR') continue
      if (!ids.some((id) => availability(id, week).plays === 0 && base.proj(id, ctx.week) <= 0)) continue
      const total = (w: number, odds: (id: string) => number) => ids.reduce((s, id) => s + Math.max(0, base.proj(id, w)) * odds(id), 0)
      const now = total(ctx.week, () => 1)
      if (now - total(week, () => 1) < MISSING_SHARE * now) continue
      // Another hurt player's line is only work taken if he's there to do it.
      const missing = now - total(week, (id) => availability(id, week).plays)
      // Nobody with a line that week is a bye, or no projections yet.
      const gains = ids.flatMap((id) => {
        const gain = base.proj(id, ctx.week) - base.proj(id, week)
        return base.proj(id, week) > 0 && gain > 0 && availability(id, week).plays >= 0.9 && !base.priced?.(id, week) ? [{ id, gain }] : []
      })
      const sum = gains.reduce((s, g) => s + g.gain, 0)
      // Between them they can't pick up more than what's missing.
      for (const { id, gain } of gains) out.set(id, Math.max(out.get(id) ?? 0, gain * Math.min(1, missing / sum)))
    }
    bumps.set(week, out)
    return out
  }

  const alone = (week: number) => week < ctx.week || (week === ctx.week && !anyCarried)
  const adjust = (fn: (id: string, week: number) => number) => (id: string, week: number) => {
    const raw = fn(id, week)
    if (alone(week)) return raw
    const a = availability(id, week)
    return Math.round((raw * a.plays * a.kept + (bumpsFor(week).get(id) ?? 0)) * 100) / 100
  }
  const points = adjust(base.points)
  const covers = (id: string, week: number) => (alone(week) ? 0 : (bumpsFor(week).get(id) ?? 0))
  // The rest of what's shown for this week has to agree with those points.
  const moved = (id: string) => anyCarried && (availability(id, ctx.week) !== FULL || covers(id, ctx.week) > 0)
  const live: Scorer['live'] = (id) => {
    const lv = base.live(id)
    if (!lv || lv.state !== 'pre' || !moved(id)) return lv
    const x = points(id, ctx.week)
    return { ...lv, proj: x, before: x, ahead: x, total: x, plays: availability(id, ctx.week).plays }
  }
  const detail: Scorer['detail'] = (id, week) => {
    const d = base.detail(id, week)
    if (!d || week !== ctx.week || !moved(id)) return d
    const cover = covers(id, week)
    const x = points(id, week)
    const health = Math.round((x - cover - d.points) * 100) / 100
    return {
      ...d, points: x, ifPlays: d.ifPlays + cover,
      contrib: { ...d.contrib, ...(health && { health: (d.contrib.health ?? 0) + health }), ...(cover && { covering: (d.contrib.covering ?? 0) + cover }) },
    }
  }
  return {
    ...base, points, proj: adjust(base.proj), ahead: adjust(base.ahead), availability, covers, live, detail,
    ifPlays: (id, week) => base.ifPlays(id, week) + (week === ctx.week ? covers(id, week) : 0),
  }
}
