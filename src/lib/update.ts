import { page } from './scroller'
import { isTextBox } from './typing'

/**
 * Keeps an open app on the newest version with nothing to tap.
 *
 * The service worker is the check: asking it to update downloads a newer version whole, in the background. Only once
 * that's saved on the phone does the page reload into it, so it's instant and works on a bad connection. The reload
 * waits for a moment that loses nothing: opening the app, coming back to it, changing tab, or a pause at the top of
 * a page. Never while typing or with a card open.
 */

/** "v1.31": the number of commits when this was built, so every release is one higher. '' if the build couldn't tell. */
export const VERSION: string = __APP_VERSION__

const SEEN_KEY = 'appVersion'
const CHECK_EVERY = 60_000
/** Without a tap or a scroll for this long, nobody is in the middle of anything. */
const QUIET = 4_000

export interface Moment {
  visible: boolean
  typing: boolean
  /** A card or pop-up is open. */
  dialog: boolean
  /** Nothing has been touched since the app was opened or come back to. */
  untouched: boolean
  sinceTouch: number
  scrollY: number
  /** Something is written in a box, even if the keyboard is down. */
  filled: boolean
}

/** Whether reloading right now would lose nobody's place. */
export function canReload(m: Moment): boolean {
  if (!m.visible || m.typing || m.dialog) return false
  return m.untouched || (m.sinceTouch > QUIET && m.scrollY < 80 && !m.filled)
}

let ready = false
/** A newer version has taken over since this page was opened: this one's files are gone, and a reload is sure to help. */
export const outdated = () => ready
let touchedAt = 0
let untouched = true
let checkedAt = 0

const typing = () => isTextBox(document.activeElement)
/** Or the opening animation is playing. */
const dialog = () => !!document.querySelector('[role="dialog"], [data-intro]')

async function check(force = false) {
  if (ready || (!force && Date.now() - checkedAt < 15_000)) return
  checkedAt = Date.now()
  try {
    await (await navigator.serviceWorker.getRegistration())?.update()
  } catch {
    /* offline: next time */
  }
}

function reloadIfClear() {
  if (!ready) return
  const now = canReload({
    visible: document.visibilityState === 'visible',
    typing: typing(),
    dialog: dialog(),
    untouched,
    sinceTouch: Date.now() - touchedAt,
    scrollY: page().scrollTop,
    filled: [...document.querySelectorAll('input, textarea')].some((el) => isTextBox(el) && (el as HTMLInputElement).value !== ''),
  })
  if (now) location.reload()
}

/** Going to another tab: a new version that's ready opens there, otherwise look for one. */
export function onTabChange() {
  if (ready && !typing() && !dialog()) location.reload()
  else if ('serviceWorker' in navigator && import.meta.env.PROD) void check()
}

/** Fetches a newer version of the app if there is one, and waits until the next load will open it. Gives up after `ms`: it then opens by itself once it's in. */
export async function getNewest(ms = 8_000): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  await Promise.race([takeOver(await navigator.serviceWorker.getRegistration().catch(() => undefined)), new Promise<void>((done) => setTimeout(done, ms))])
}

/** Settles once the newest version is the one in charge. */
export async function takeOver(reg: Pick<ServiceWorkerRegistration, 'update' | 'installing' | 'waiting'> | undefined): Promise<void> {
  try {
    await reg?.update()
  } catch {
    return
  }
  const next = reg?.installing ?? reg?.waiting
  if (!next) return
  await new Promise<void>((done) => {
    const look = () => (next.state === 'activated' || next.state === 'redundant') && done()
    next.addEventListener('statechange', look)
    look()
  })
}

/** Outside React, so an app that has broken still picks up the version that fixes it. */
export function keepUpdated() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  // The very first install also takes over the page, and that isn't an update.
  let had = !!sw.controller
  sw.addEventListener('controllerchange', () => {
    if (had) ready = true
    had = true
    reloadIfClear()
  })
  sw.register('/sw.js', { scope: '/' }).catch(() => undefined)

  const touch = () => {
    touchedAt = Date.now()
    untouched = false
  }
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(e, touch, { passive: true, capture: true })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    untouched = true
    reloadIfClear()
    void check(true)
  })
  window.addEventListener('online', () => void check(true))
  setInterval(reloadIfClear, 2_000)
  setInterval(() => document.visibilityState === 'visible' && void check(), CHECK_EVERY)
}

/** The version this phone had before, if it has just moved to a newer one. Remembers the current one. */
export function justUpdated(store: Pick<Storage, 'getItem' | 'setItem'> = localStorage, now = VERSION): string | null {
  if (!now) return null
  try {
    const was = store.getItem(SEEN_KEY)
    if (was === now) return null
    store.setItem(SEEN_KEY, now)
    return was
  } catch {
    return null
  }
}
