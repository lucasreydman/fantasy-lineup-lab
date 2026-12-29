import type { League } from './types'

/** How you've put your leagues in order: the pinned ones, then the rest. An empty `order` leaves the rest to the app. */
export interface Arrangement {
  pins: string[]
  order: string[]
  /** Smart order: the app sorts everything that isn't pinned, by this first. Your own `order` is kept for when it's turned off. */
  smart?: SmartBy
}
export type SmartBy = 'record' | 'seed'
export const UNARRANGED: Arrangement = { pins: [], order: [] }

/** How your team is doing in a league: what smart order goes by. */
export interface Standing {
  /** What you're playing for: lower goes first (`stage` in bracket.ts). */
  stage: number
  /** Share of games won. In a chopped league, share of the league outlasted. */
  record: number
  /** Playoff seed, or place in the standings before there is one. */
  seed: number
  /** Points scored a week. */
  points: number
  /** The league list's word on it; none before the first game. */
  tag?: Tag
}
/** Where you stand, small enough for a list. */
export interface Tag {
  icon?: 'trophy' | 'bracket' | 'medal' | 'pause' | 'out'
  text: string
  tone: 'up' | 'brand' | 'warn' | 'down' | 'muted'
  /** The rest of the picture: record, seed, who you play, or how it ended. */
  details?: string[]
  /** Rests on results Sleeper hasn't posted. */
  unofficial?: boolean
}
/** By league id. */
export type Standings = Record<string, Standing>

/** Smart order for two leagues: what you're playing for, then record or seed, then the other one, then points a week. One with no standing goes last. */
export function bySmart(a: Standing | undefined, b: Standing | undefined, by: SmartBy): number {
  if (!a || !b) return Number(!a) - Number(!b)
  const record = b.record - a.record
  const seed = a.seed - b.seed
  return a.stage - b.stage || (by === 'record' ? record || seed : seed || record) || b.points - a.points
}

/** Pinned leagues first, then the rest in smart order or your way, newest season first. A league you haven't placed yet goes last. */
export function arranged<L extends Pick<League, 'league_id' | 'season'>>(leagues: L[], { pins, order, smart }: Arrangement, standings: Standings = {}): L[] {
  const place = (l: L) => {
    const at = order.indexOf(l.league_id)
    return at < 0 ? order.length : at
  }
  const rest = leagues.filter((l) => !pins.includes(l.league_id))
  return [
    ...pins.flatMap((id) => leagues.filter((l) => l.league_id === id)),
    ...rest.sort((a, b) => Number(b.season) - Number(a.season) || (smart ? bySmart(standings[a.league_id], standings[b.league_id], smart) : place(a) - place(b))),
  ]
}

export const togglePin = (a: Arrangement, id: string): Arrangement => ({ ...a, pins: a.pins.includes(id) ? a.pins.filter((p) => p !== id) : [...a.pins, id] })

/** `ids`: the pinned leagues, or the others, in their new order. Any not on screen keep their places after them. */
export const reordered = (a: Arrangement, group: 'pins' | 'order', ids: string[]): Arrangement => ({ ...a, [group]: [...ids, ...a[group].filter((id) => !ids.includes(id))] })

/** `list` with the item at `from` moved to `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = list.filter((_, i) => i !== from)
  next.splice(to, 0, list[from])
  return next
}
