/**
 * What a `title` says, in the app's own bubble instead of the browser's. The title is taken off while the mouse is on
 * it, so the browser has nothing to show, and put back after.
 */
export function ownTips() {
  if (!window.matchMedia('(hover: hover)').matches) return
  let on: Element | null = null
  let words = ''
  let bubble: HTMLElement | null = null
  let timer = 0

  const hide = () => {
    window.clearTimeout(timer)
    bubble?.remove()
    bubble = null
  }
  /** The mouse has gone: only now is it safe to put the title back. */
  const leave = () => {
    hide()
    // Still blank: nothing has given it a new one meanwhile.
    if (on?.getAttribute('title') === '') on.setAttribute('title', words)
    on = null
  }
  const show = () => {
    if (!on?.isConnected) return hide()
    const at = on.getBoundingClientRect()
    bubble = document.createElement('div')
    bubble.className = 'tip'
    bubble.setAttribute('aria-hidden', 'true')
    bubble.textContent = words
    document.body.append(bubble)
    const { offsetWidth: w, offsetHeight: h } = bubble
    const left = Math.max(8, Math.min(document.documentElement.clientWidth - w - 8, at.left + at.width / 2 - w / 2))
    const top = at.top - h - 8 >= 8 ? at.top - h - 8 : Math.min(window.innerHeight - h - 8, at.bottom + 8)
    bubble.style.left = `${left}px`
    bubble.style.top = `${top}px`
  }

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return
    const el = (e.target as Element).closest?.('[title]') ?? null
    if (el === on) {
      // The page gave it a new one while the mouse was there.
      const fresh = el?.getAttribute('title')
      if (el && fresh) {
        words = fresh
        el.setAttribute('title', '')
        if (bubble) bubble.textContent = fresh
      }
      return
    }
    leave()
    const says = el?.getAttribute('title')
    if (!el || !says) return
    on = el
    words = says
    el.setAttribute('title', '')
    timer = window.setTimeout(show, 350)
  })
  document.documentElement.addEventListener('pointerleave', leave)
  for (const e of ['pointerdown', 'scroll', 'keydown']) document.addEventListener(e, hide, { capture: true, passive: true })
}
