import { useLayoutEffect, type RefObject } from 'react'

/** Longer than any way out in index.css, in case the end of the animation is never announced. */
const LONGEST = 600

/**
 * Lets something animate away when React takes it off the page, whatever closed it: a copy stays behind just long
 * enough to play the way out (`.leaving` in index.css). The copy can't be pressed, read out or found.
 */
export function useLeave(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return () => {
      const copy = el.cloneNode(true) as HTMLElement
      // A copy starts scrolled to the top.
      const from = [el, ...el.querySelectorAll('*')]
      const scrolled = from.flatMap((x, i) => (x.scrollTop ? [[i, x.scrollTop] as const] : []))
      queueMicrotask(() => {
        // Still here: React only ran its effects again.
        if (el.isConnected) return
        const all = [copy, ...copy.querySelectorAll('*')]
        for (const x of all) for (const a of ['id', 'role', 'data-tour', 'aria-modal']) x.removeAttribute(a)
        copy.classList.add('leaving')
        copy.setAttribute('aria-hidden', 'true')
        copy.inert = true
        document.body.appendChild(copy)
        for (const [i, top] of scrolled) all[i].scrollTop = top
        window.setTimeout(() => copy.remove(), LONGEST)
        void Promise.allSettled(copy.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)).then(() => copy.remove())
      })
    }
  }, [ref])
}
