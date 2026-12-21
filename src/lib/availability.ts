import type { Scorer } from './scoring'
import type { Player } from './types'

/*
 * An injury tag is about this week's game. Sleeper projects the weeks after it as if the
 * player is healthy, so a player who's Out now counts in full next week, and his backup
 * counts as a backup. This layer turns the tag into a chance of playing each later week,
 * and hands his backup the share of his points a backup has actually picked up.
 *
 * Measured on Sleeper stats, 2024 and 2025 Weeks 1-17 and 2026 Weeks 1-14, for fantasy-
 * relevant players with an established role (snap share 0.5+, QBs 0.75+), 90% intervals:
 *   plays the next game after a first miss: QB 0.32 [0.24, 0.41], RB/WR/TE 0.47 [0.42, 0.52];
 *   all 0.43. After 2-3 straight misses 0.27, 4-7 0.17, 8+ 0.05 (pooled; positions too thin).
 *   Left a game early (snap share under half his usual): plays the next game RB/WR/TE 0.62
 *   [0.56, 0.67], QB 0.30; scores 0.68x his average when he does.
 *   Next man up when the starter sits (his no-play weeks counted as 0), as a share of the
 *   starter's points: QB 0.95, RB 0.46, TE 0.26, WR 0.18.
 * The historical "misses" include some benchings, so the QB rates are on the low side.
 */

const SKILL = new Set(['QB', 'RB', 'WR', 'TE'])

/** Chance a player who has missed `missed` straight games so far plays the next one. */
export function returnHazard(missed: number, pos: string): number {
  if (missed <= 1) return pos === 'QB' ? 0.32 : 0.47
  if (missed <= 3) return 0.27
  if (missed <= 7) return 0.17
  return 0.05
}

export const LEFT_EARLY: Record<'QB' | 'other', { plays: number; kept: number }> = {
  QB: { plays: 0.3, kept: 0.7 },
  other: { plays: 0.62, kept: 0.68 },
}

export const BACKUP_SHARE: Record<string, number> = { QB: 0.95, RB: 0.46, TE: 0.26, WR: 0.18 }

/** Doubtful players who play anyway (the same figure the current week's projection uses). */
const DOUBTFUL_PLAYS = 0.2

export interface Availability {
  /** Chance he plays that week. */
  plays: number
  /** Share of his projection he scores if he does (lower the game after leaving one hurt). */
  kept: number
}

const FULL: Availability = { plays: 1, kept: 1 }

/**
 * Where a player stands after the current week: healthy (0), out with `missed` straight games
 * missed by the end of it (a positive count), or hurt during this week's game (-1). `last` is the
 * last week he played (null = not this season, undefined = unknown); `game` is whether this
 * week's game has kicked off for his team and whether he got on the field.
 */
export function injuryState(
  p: Player | undefined,
  now: number,
  last: number | null | undefined,
  game: { started: boolean; played: boolean },
): { missed: number; doubtful: boolean } {
  const none = { missed: 0, doubtful: false }
  if (!p || !SKILL.has(p.pos)) return none
  const longTerm = p.status === 'Injured Reserve' || p.status === 'PUP' || p.injury === 'IR' || p.injury === 'PUP'
  const tag = p.injury ?? ''
  if (!longTerm && tag !== 'Out' && tag !== 'Doubtful') return none
  if (game.started && game.played && !longTerm) return { missed: -1, doubtful: false }
  const missed = longTerm ? Math.max(4, last ? now - last : 8) : last === undefined ? 1 : last === null ? 8 : Math.max(1, now - last)
  // A Doubtful player who hasn't played yet may still go this week.
  return { missed, doubtful: tag === 'Doubtful' && !game.started && !longTerm }
}

/**
 * One week of the availability chain. `state` is 0 (played last week), -1 (hurt during last
 * week's game) or the number of straight games missed; `u` is a uniform draw. Returns whether he
 * plays this week and his state after it.
 */
export function stepAvailability(state: number, pos: string, u: number, healthyMiss: number): { plays: boolean; state: number } {
  const chance = state === 0 ? 1 - healthyMiss : state < 0 ? LEFT_EARLY[pos === 'QB' ? 'QB' : 'other'].plays : returnHazard(state, pos)
  if (u < chance) return { plays: true, state: 0 }
  return { plays: false, state: state <= 0 ? 1 : state + 1 }
}

/** How available a player is `ahead` games after the current week (see `injuryState`). */
export function availabilityAhead(
  p: Player | undefined,
  ahead: number,
  now: number,
  last: number | null | undefined,
  game: { started: boolean; played: boolean },
): Availability {
  if (ahead < 1) return FULL
  const { missed, doubtful } = injuryState(p, now, last, game)
  if (missed === 0) return FULL
  // Hurt in this week's game: the measured left-early odds for the next one, then the usual return rate.
  if (missed < 0) {
    const first = LEFT_EARLY[p!.pos === 'QB' ? 'QB' : 'other']
    let out = 1 - first.plays
    for (let i = 1; i < ahead; i++) out *= 1 - returnHazard(i, p!.pos)
    return { plays: 1 - out, kept: ahead === 1 ? first.kept : 1 }
  }
  // Missing this week: roll the return rate forward from the games missed by the end of it.
  let out = 1
  for (let i = 0; i < ahead; i++) out *= 1 - returnHazard(missed + i, p!.pos)
  const healthyNow = doubtful ? DOUBTFUL_PLAYS : 0
  return { plays: healthyNow + (1 - healthyNow) * (1 - out), kept: 1 }
}

export interface AvailabilityCtx {
  players: Map<string, Player>
  /** The current week: it and earlier weeks are left alone. */
  week: number
  /** The last week he played this season (null: hasn't), or undefined when not known. */
  lastPlayed: (id: string) => number | null | undefined
  /** Did he get on the field in this week's game (as far as the live feed knows)? */
  playedNow: (id: string) => boolean
}

/**
 * Weeks after the current one, scaled for who's hurt now: a hurt player's projection times his
 * chance of playing (and the points he keeps if he does), and the next man up at his position
 * on his NFL team gets the measured share of what the starter would miss.
 */
export function withAvailability(base: Scorer, ctx: AvailabilityCtx): Scorer & { availability: (id: string, week: number) => Availability } {
  const hurt: string[] = []
  const byGroup = new Map<string, string[]>()
  for (const p of ctx.players.values()) {
    if (!p.team || !SKILL.has(p.pos)) continue
    const key = `${p.team}-${p.pos}`
    byGroup.set(key, [...(byGroup.get(key) ?? []), p.id])
    if (p.injury === 'Out' || p.injury === 'Doubtful' || p.injury === 'IR' || p.injury === 'PUP' || p.status === 'Injured Reserve' || p.status === 'PUP')
      hurt.push(p.id)
  }

  const availCache = new Map<string, Availability>()
  const availability = (id: string, week: number): Availability => {
    if (week <= ctx.week) return FULL
    const key = `${id}:${week}`
    let a = availCache.get(key)
    if (!a) {
      const lv = base.live(id)
      const started = !!lv && lv.state !== 'pre'
      a = availabilityAhead(ctx.players.get(id), week - ctx.week, ctx.week, ctx.lastPlayed(id), { started, played: started && ctx.playedNow(id) })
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
      if (next) out.set(next, (out.get(next) ?? 0) + share * (1 - a.plays) * raw)
    }
    bumps.set(week, out)
    return out
  }

  const adjust = (fn: (id: string, week: number) => number) => (id: string, week: number) => {
    const raw = fn(id, week)
    if (week <= ctx.week) return raw
    const a = availability(id, week)
    return Math.round((raw * a.plays * a.kept + (bumpsFor(week).get(id) ?? 0)) * 100) / 100
  }
  return { ...base, points: adjust(base.points), proj: adjust(base.proj), ahead: adjust(base.ahead), availability }
}
