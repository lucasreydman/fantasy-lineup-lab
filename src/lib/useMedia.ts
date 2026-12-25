import { useCallback, useSyncExternalStore } from 'react'

/** Whether a media query holds, kept up to date. */
export function useMedia(query: string) {
  const watch = useCallback(
    (tell: () => void) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', tell)
      return () => m.removeEventListener('change', tell)
    },
    [query],
  )
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches)
}
