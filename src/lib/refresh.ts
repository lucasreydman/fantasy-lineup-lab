import { still } from './arrive'
import { getNewest } from './update'

const FLAG = 'refresh'
const AT = 'refresh:at'
/** When the button was last tapped: kept for as long as the app stays open, reloads included. */
const SINCE = 'refresh:since'
/** The player list lib/sleeper.ts keeps for a day. */
export const PLAYERS_KEY = 'sleeper:players:v3'
/** Coming down is the lift backwards (ms). */
const COVER = 460

/** This start was asked for with "Refresh and check for updates" (index.html reads the flag): nothing kept by the browser will do. */
const asked = typeof document !== 'undefined' && 'fresh' in document.documentElement.dataset
export const wantsFresh = () => asked && performance.now() < 30_000

const since = (() => {
  try {
    return Number(sessionStorage.getItem(SINCE)) || null
  } catch {
    return null
  }
})()

/**
 * Sleeper's servers hand out saved copies of a league: a lineup up to 6 minutes old, a roster up to 10. They keep one
 * per address, so the time of the tap on the end of it gets a copy made after the tap, now and for as long as the app
 * stays open. `fresh` is for the start the tap asked for: the service worker won't answer it from the device either
 * (vite.config.ts), where `since` may still get the last copy when there's no connection.
 */
export const stamped = (url: string, tapped: number | null = since, fresh = wantsFresh()) =>
  tapped ? `${url}${url.includes('?') ? '&' : '?'}${fresh ? 'fresh' : 'since'}=${tapped}` : url

/** Past its day, so a new list is fetched, while the old one still opens the app if that fails. Not one under an hour old: ours is made hourly. */
export function aged(raw: string, now: number): string | null {
  const t = Number(/^\{"t":(\d+)/.exec(raw)?.[1])
  return t && now - t > 3_600_000 ? raw.replace(/^\{"t":\d+/, `{"t":${Math.min(t, now - 25 * 3_600_000)}`) : null
}
function agePlayers() {
  try {
    const next = aged(localStorage.getItem(PLAYERS_KEY) ?? '', Date.now())
    if (next) localStorage.setItem(PLAYERS_KEY, next)
  } catch {
    /* the list there is stays */
  }
}

/**
 * Starts the app over, so every feed is asked for again. A newer version of the app is fetched first, if there is one,
 * so that's what starts. The opening screen comes down and plays while it loads. False when there's no connection to
 * do it with.
 */
export async function refreshAll(): Promise<boolean> {
  if (!navigator.onLine) return false
  await getNewest()
  agePlayers()
  let plays = !still()
  try {
    sessionStorage.setItem(FLAG, '1')
    sessionStorage.setItem(SINCE, String(Date.now()))
    plays &&= localStorage.getItem('intro') !== 'off'
  } catch {
    plays = false
  }
  const el = document.getElementById('intro')
  if (!plays || !el) {
    location.reload()
    return true
  }
  document.documentElement.dataset.intro = 'cover'
  el.animate([{ transform: 'translateY(-101%)' }, { transform: 'none' }], { duration: COVER, easing: 'cubic-bezier(0.6, 0, 0.15, 1)', fill: 'both' })
  window.setTimeout(() => location.reload(), COVER + 40)
  return true
}

/** When everything last came in after a refresh, for as long as the app stays open. */
export const refreshedAt = (): number | null => {
  try {
    return Number(sessionStorage.getItem(AT)) || null
  } catch {
    return null
  }
}
let missed = false
/** Something of the league's couldn't be had fresh: this start can't be called an update. */
export const missedFresh = () => {
  missed = true
  try {
    sessionStorage.removeItem(AT)
  } catch {
    /* non-essential */
  }
}
export const markRefreshed = () => {
  if (missed) return
  try {
    sessionStorage.setItem(AT, String(Date.now()))
  } catch {
    /* non-essential */
  }
}
