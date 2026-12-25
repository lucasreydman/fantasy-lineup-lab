import { framed, page } from './scroller'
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
  fillScreen()
  window.visualViewport?.addEventListener('resize', soon)
  window.addEventListener('scroll', settle, { passive: true })
  document.addEventListener('visibilitychange', () => {
    // Left with the keyboard up, iOS can come back sized as if it still were.
    if (document.visibilityState === 'hidden' && isTextBox(document.activeElement)) (document.activeElement as HTMLElement).blur()
    soon()
  })
}

/** How much of an upright phone's screen iOS has left the app without: 0 when it has it all, or a keyboard's up. */
export function missing(m: { screen: [number, number]; inner: [number, number]; typing: boolean }) {
  const gap = m.screen[1] - m.inner[1]
  // As wide as the screen, or it's an iPad's window, or a phone on its side.
  return m.typing || m.inner[0] !== m.screen[0] || gap < 20 ? 0 : gap
}

/** Asks for the whole screen again whenever iOS has the app short of it, and gives up the frame if it won't: with the window scrolling, it does. */
function fillScreen() {
  const root = document.documentElement
  const short = () => missing({ screen: [screen.width, screen.height], inner: [window.innerWidth, window.innerHeight], typing: isTextBox(document.activeElement) })
  let tries = 0
  let timer = 0
  const check = () => {
    window.clearTimeout(timer)
    if (!framed() || document.visibilityState !== 'visible') return
    const gap = short()
    if (!gap) return void (tries = 0)
    if (++tries > 4) {
      tries = 0
      // A status bar's worth. Anything bigger is a keyboard on its way out.
      if (gap > 100) return
      const at = page().scrollTop
      delete root.dataset.frame
      window.scrollTo(0, at)
      return
    }
    // A change of height has iOS measure again.
    root.style.minHeight = 'calc(100vh + 1px)'
    requestAnimationFrame(() => requestAnimationFrame(() => (root.style.minHeight = '')))
    timer = window.setTimeout(check, 400)
  }
  const later = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(check, 500)
  }
  later()
  window.addEventListener('resize', later)
  window.addEventListener('pageshow', later)
  document.addEventListener('visibilitychange', later)
  document.addEventListener('focusout', () => window.setTimeout(later, 500))
}
