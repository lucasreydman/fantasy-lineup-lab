import { useLayoutEffect, useRef } from 'react'

/** Rows that change places slide to their new spot. Each needs a `data-flip` name; `order` is anything that changes when they do. */
export function useFlip<T extends HTMLElement>(order: string) {
  const box = useRef<T>(null)
  const was = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const at = new Map<string, number>()
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const row of el.querySelectorAll<HTMLElement>('[data-flip]')) {
      const name = row.dataset.flip!
      at.set(name, row.offsetTop)
      const from = was.current.get(name)
      if (!still && from !== undefined && Math.abs(from - row.offsetTop) > 1)
        row.animate([{ transform: `translate3d(0, ${from - row.offsetTop}px, 0)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
    was.current = at
    // Rows also grow as their lines land: remember where they are now, whatever moved them.
  }, [order])
  useLayoutEffect(() => {
    const el = box.current
    if (el) was.current = new Map([...el.querySelectorAll<HTMLElement>('[data-flip]')].map((r) => [r.dataset.flip!, r.offsetTop]))
  })
  return box
}
