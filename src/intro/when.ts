/**
 * When the opening animation plays. Starting the app is decided in index.html, before anything is drawn; this is the
 * rest: remembering when the app was last on screen, and coming back to it on a new day.
 */
const SEEN = 'seen'
const SETTING = 'intro'
const HOUR = 3_600_000

export type Kind = 'full' | 'quick' | 'refresh'

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* non-essential */
  }
}

export const introOn = () => stored(SETTING) !== 'off'
export const setIntro = (on: boolean) => store(SETTING, on ? 'on' : 'off')

/** Coming back to an app that was left open: only the first time on a new day, never when flipping between apps. */
export const newDay = (left: number, now: number) => left > 0 && now - left > HOUR && new Date(left).toDateString() !== new Date(now).toDateString()

export function watchAway(play: () => void) {
  const stamp = () => store(SEEN, String(Date.now()))
  let left = 0
  stamp()
  setInterval(() => document.visibilityState === 'visible' && stamp(), 60_000)
  window.addEventListener('pagehide', stamp)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      left = Date.now()
      stamp()
    } else if (newDay(left, Date.now())) play()
  })
}

/** The installed app, rather than a page in a browser. */
export const installed = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
