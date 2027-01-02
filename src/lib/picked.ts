// Who's in the player comparison: one list a league, the same on every tab, kept on this device.
// (lib/compare.ts is something else: the switch that shows Sleeper's projection beside ours.)
import { useSyncExternalStore } from 'react'

/** The most players side by side. */
export const MOST = 4

export interface Picked {
  /** The league open now. Null while there's none to compare players in. */
  league: string | null
  ids: string[]
  /** The list another one took the place of, to go back to. */
  before: string[] | null
  /** A fifth player, until you say who makes way. */
  waiting: string | null
}

const NONE: Picked = { league: null, ids: [], before: null, waiting: null }
let now = NONE
const listeners = new Set<() => void>()
const key = (league: string) => `picked:${league}`

const clean = (ids: unknown): string[] => (Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string' && /^\w+$/.test(x)))].slice(0, MOST) : [])
const read = (league: string): string[] => {
  try {
    return clean(JSON.parse(localStorage.getItem(key(league)) ?? '[]'))
  } catch {
    return []
  }
}
function put(next: Partial<Picked>) {
  now = { ...now, ...next }
  if (now.league && next.ids)
    try {
      if (now.ids.length) localStorage.setItem(key(now.league), JSON.stringify(now.ids))
      else localStorage.removeItem(key(now.league))
    } catch {
      // Kept for this visit only.
    }
  listeners.forEach((f) => f())
}

export const pickedNow = () => now
export const usePicked = (): Picked =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    pickedNow,
    () => NONE,
  )

/** What a list leaves behind when another takes its place: nothing if everyone in it is still there. */
const left = (next: string[]) => (now.ids.some((id) => !next.includes(id)) ? now.ids : now.before)

/** A league opens (or closes, with null). `link`: the players its address names, which come before the ones kept here. */
export function openPicked(league: string | null, link?: string[] | null) {
  if (league === now.league) return
  now = { ...NONE, league, ids: league ? read(league) : [] }
  if (league && link?.length) {
    const ids = clean(link)
    put({ before: left(ids), ids })
  } else listeners.forEach((f) => f())
}

/** In he goes. With four already there he waits for you to say who makes way. */
export function addPick(id: string) {
  if (now.ids.includes(id)) return
  if (now.ids.length >= MOST) put({ waiting: id })
  else put({ ids: [...now.ids, id] })
}
export const removePick = (id: string) => put({ ids: now.ids.filter((x) => x !== id) })
/** One for another, in the same place. */
export const swapPick = (out: string, id: string) => put({ ids: now.ids.includes(id) ? now.ids : now.ids.map((x) => (x === out ? id : x)), waiting: null })
export const stopWaiting = () => put({ waiting: null })
/** A whole list at once, from a line on My team. */
export const setPicks = (ids: string[]) => {
  const next = clean(ids)
  put({ before: left(next), ids: next })
}
export const clearPicks = () => put({ before: now.ids.length > 1 ? now.ids : now.before, ids: [] })
/** Back to the list before this one. */
export const restorePicks = () => now.before && put({ ids: now.before, before: null })
