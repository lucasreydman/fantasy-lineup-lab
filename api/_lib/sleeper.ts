// Sleeper on the server: which week the books are pricing, and defense-vs-position
// tables built from weekly actuals.

import { cached, getJson } from './cache.js'

interface NflState { week: number; leg: number; season: string; season_type: string; previous_season: string }
interface SchedGame { week: number; status: string; date?: string; home: string; away: string }

const MIN = 60_000
const DAY = 24 * 60 * MIN
/** Everything else waits on these two, so they get less time than a feed does. */
const quick = () => ({ signal: AbortSignal.timeout(4_000) })

export const nflState = () => getJson<NflState>('https://api.sleeper.app/v1/state/nfl', quick())

export interface WeekCtx {
  season: string
  week: number
  /** `home|away` for every game of that week */
  pairs: Set<string>
  /** The season is on: every week has games, so a scoreboard without any is a fault. */
  inSeason: boolean
  /** A game still to come kicks off within two days: by then every source has something up. */
  soon: boolean
}

/**
 * Sleeper's `week` lags the real slate on Tuesdays; the schedule settles it: the
 * first week whose games are not all complete is the one being priced.
 */
export async function weekCtx(): Promise<WeekCtx> {
  const state = await nflState()
  const schedule = await getJson<SchedGame[] | null>(`https://api.sleeper.app/schedule/nfl/regular/${state.season}`, quick())
    .then((s) => s ?? [])
    .catch(() => [] as SchedGame[])
  const inSeason = state.season_type === 'regular' || state.season_type === 'post'
  let week = 1
  if (inSeason) {
    let done = 0
    for (let w = 1; w <= 18; w++) {
      const games = schedule.filter((g) => g.week === w)
      if (!games.length || !games.every((g) => g.status === 'complete' || g.status === 'canceled')) break
      done = w
    }
    week = Math.min(18, Math.max(state.week || 1, done + 1))
  }
  const slate = schedule.filter((g) => g.week === week)
  const pairs = new Set(slate.map((g) => `${g.home}|${g.away}`))
  const soon = inSeason && slate.some((g) => g.status === 'pre_game' && Date.parse(g.date ?? '') - Date.now() < 2 * DAY)
  return { season: state.season, week, pairs, inSeason, soon }
}

/** The same, shared by every function on this instance. */
export const currentWeek = () => cached('week-ctx', 5 * MIN, 60 * MIN, weekCtx)
