import { still } from './arrive'

const FLAG = 'refresh'
const AT = 'refresh:at'
/** The player list lib/sleeper.ts keeps for a day. */
export const PLAYERS_KEY = 'sleeper:players:v3'
/** Coming down is the lift backwards (ms). */
const COVER = 460

/** This start was asked for with "Refresh everything" (index.html reads the flag): nothing kept by the browser will do. */
const asked = typeof document !== 'undefined' && 'fresh' in document.documentElement.dataset
export const wantsFresh = () => asked && performance.now() < 30_000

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
 * Starts the app over, so every feed is asked for again, along with a newer version of the app if there is one. The
 * opening screen comes down first and plays while it loads. False when there's no connection to do it with.
 */
export function refreshAll(): boolean {
  if (!navigator.onLine) return false
  agePlayers()
  let plays = !still()
  try {
    sessionStorage.setItem(FLAG, '1')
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
export const markRefreshed = () => {
  try {
    sessionStorage.setItem(AT, String(Date.now()))
  } catch {
    /* non-essential */
  }
}
