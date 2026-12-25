import { useEffect, useState } from 'react'
import { learn, type Timing } from './loading'

/** How long the ball takes to run in from wherever it is, once everything's here (ms). */
export const SPRINT = 260
export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface Bar {
  spot: () => number
  took: () => Timing
}
/** One bar follows straight on from another within this long (ms). */
const CARRY = 600

/** The bar on screen, and where the last one was left. The first picks up from the bar in index.html. */
export const wait = {
  on: null as Bar | null,
  at: Date.now(),
  spot: 0.05,
  left: null as { id: string; took: Timing } | null,
  underway: () => !!wait.on || Date.now() - wait.at < CARRY,
  pickUp: () => (wait.on ? wait.on.spot() : Date.now() - wait.at < CARRY ? wait.spot : 0),
  leave: (bar: Bar, id: string, ranIn: boolean) => {
    // Run in, it's over: the next wait starts from the beginning.
    wait.at = ranIn ? 0 : Date.now()
    wait.spot = bar.spot()
    wait.left = ranIn ? null : { id, took: bar.took() }
    if (wait.on === bar) wait.on = null
  },
  /** The wait that just handed over got what it was waiting for: remember how long it took. */
  handedOver: () => {
    if (wait.left) learn(wait.left.id, wait.left.took)
    wait.left = null
  },
}

/** Whether to show the page: once it's ready and the bar has reached the end. Straight away when nothing was loading. */
export function useArrived(ready: boolean): boolean {
  const [arrived, setArrived] = useState(() => ready && !wait.underway())
  if (!ready && arrived) setArrived(false)
  useEffect(() => {
    if (!ready || arrived) return
    const t = window.setTimeout(() => setArrived(true), still() ? 0 : SPRINT)
    return () => window.clearTimeout(t)
  }, [ready, arrived])
  return ready && arrived
}
