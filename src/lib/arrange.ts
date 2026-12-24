import type { League } from './types'

/** How you've put your leagues in order: the pinned ones, then the rest. An empty `order` leaves the rest to the app. */
export interface Arrangement {
  pins: string[]
  order: string[]
}
export const UNARRANGED: Arrangement = { pins: [], order: [] }

/** Pinned leagues first, then the rest your way, newest season first. A league you haven't placed yet goes last. */
export function arranged<L extends Pick<League, 'league_id' | 'season'>>(leagues: L[], { pins, order }: Arrangement): L[] {
  const place = (l: L) => {
    const at = order.indexOf(l.league_id)
    return at < 0 ? order.length : at
  }
  const rest = leagues.filter((l) => !pins.includes(l.league_id))
  return [
    ...pins.flatMap((id) => leagues.filter((l) => l.league_id === id)),
    ...rest.sort((a, b) => Number(b.season) - Number(a.season) || place(a) - place(b)),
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
