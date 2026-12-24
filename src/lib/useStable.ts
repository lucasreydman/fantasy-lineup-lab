import { useCallback, useLayoutEffect, useRef } from 'react'

/** The same function every render, always running the newest version: so a page kept in memory isn't drawn again for nothing. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R) {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: A) => latest.current(...args), [])
}
