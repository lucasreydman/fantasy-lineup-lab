import { useSyncExternalStore } from 'react'

const KEY = 'vsSleeper'
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
let on: boolean | null = null
const listeners = new Set<() => void>()

/** Whether each player shows Sleeper's projection beside Lineup Lab's. One switch for every page, kept on this device. */
export const useCompare = (): boolean =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    () => (on ??= read()),
    () => false,
  )

export function setCompare(next: boolean) {
  on = next
  try {
    localStorage.setItem(KEY, next ? '1' : '0')
  } catch {
    // Kept for this visit only.
  }
  listeners.forEach((f) => f())
}

/** Lineup Lab's number less Sleeper's, from the two as they're shown, so it always adds up on screen. */
export const edge = (ours: number, sleeper: number) => (Math.round(ours * 10) - Math.round(sleeper * 10)) / 10
