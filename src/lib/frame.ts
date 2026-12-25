import { framed } from './scroller'
import { isTextBox } from './typing'

/**
 * Holds the screen still on a phone, as an app does: no pinch or double-tap zoom, and no page left shifted once the
 * keyboard goes. index.css has the other half (`touch-action`, `overscroll-behavior`); iOS needs both.
 */
export function holdStill() {
  if (!window.matchMedia('(pointer: coarse)').matches) return
  const stop = (e: Event) => e.preventDefault()
  // Safari's own pinch events. It ignores the viewport tag's zoom limits.
  for (const e of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(e, stop, { passive: false })
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault()
    },
    { passive: false },
  )
  // iOS slides the page up for the keyboard and can leave it there, with the tab bar halfway up the screen: scrolling
  // to where we already are puts it back. In the installed app the window never scrolls, so that's always the top.
  const settle = () => {
    if (isTextBox(document.activeElement)) return
    if ((window.visualViewport?.offsetTop ?? 0) >= 1 || window.scrollX || (framed() && window.scrollY)) window.scrollTo(0, framed() ? 0 : window.scrollY)
  }
  const soon = () => {
    for (const ms of [60, 350, 800]) setTimeout(settle, ms)
  }
  document.addEventListener('focusout', soon)
  if (!framed()) return
  window.visualViewport?.addEventListener('resize', soon)
  window.addEventListener('scroll', settle, { passive: true })
  document.addEventListener('visibilitychange', () => {
    // Left with the keyboard up, iOS can come back sized as if it still were.
    if (document.visibilityState === 'hidden' && isTextBox(document.activeElement)) (document.activeElement as HTMLElement).blur()
    soon()
  })
}
