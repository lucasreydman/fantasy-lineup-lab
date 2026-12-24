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
  // iOS slides the page up for the keyboard and can leave it there: scrolling to where we already are puts it back.
  const settle = () => {
    const at = document.activeElement
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) return
    if ((window.visualViewport?.offsetTop ?? 0) >= 1 || window.scrollX) window.scrollTo(0, window.scrollY)
  }
  document.addEventListener('focusout', () => {
    for (const ms of [60, 350, 800]) setTimeout(settle, ms)
  })
}
