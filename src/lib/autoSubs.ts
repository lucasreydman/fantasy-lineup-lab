import { useSyncExternalStore } from 'react'

// Auto-subs: the bench player Sleeper moves in when a starter is inactive. Sleeper shows them only
// to the league's own members, signed in, never on its public API, so they're assumed (`subsFor` in
// liveMatchup.ts) unless one is picked here.

/** The auto-subs picked by hand for a week, by starter: the bench player's id, or '' for none. Kept on this device. */
export type SubPicks = Record<string, string>

const KEY = 'autoSubs:'
const NONE: SubPicks = {}
const known = new Map<string, SubPicks>()
const listeners = new Set<() => void>()
const keyOf = (leagueId: string, week: number) => `${KEY}${leagueId}:${week}`

export function subPicks(leagueId: string, week: number): SubPicks {
  const key = keyOf(leagueId, week)
  let hit = known.get(key)
  if (!hit) {
    try {
      hit = (JSON.parse(localStorage.getItem(key) ?? 'null') as SubPicks | null) ?? NONE
    } catch {
      hit = NONE
    }
    known.set(key, hit)
  }
  return hit
}

export const useSubPicks = (leagueId: string, week: number): SubPicks =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    () => subPicks(leagueId, week),
    () => NONE,
  )

export function pickSub(leagueId: string, week: number, starter: string, sub: string) {
  const key = keyOf(leagueId, week)
  const next = { ...subPicks(leagueId, week), [starter]: sub }
  // He can only be one starter's sub.
  if (sub) for (const id of Object.keys(next)) if (id !== starter && next[id] === sub) delete next[id]
  known.set(key, next)
  try {
    // Past weeks' picks are done with.
    for (const old of Object.keys(localStorage)) if (old.startsWith(`${KEY}${leagueId}:`) && old !== key) localStorage.removeItem(old)
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // Kept for this visit only.
  }
  listeners.forEach((f) => f())
}
