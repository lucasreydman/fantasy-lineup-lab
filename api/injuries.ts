// KEPT FOR LAZER: its recorder reads this address in production. The app shows its practice days and quotes; the odds he plays are LAZER's.
// Don't remove or change it until LAZER reads the sources itself.
// GET /api/injuries: this week's practice reports and game statuses, from ESPN's injury feed
// NFL.com's official report and the teams' own day-by-day ones. Any of them failing leaves the rest standing.

import type { InjurySnapshot, InjurySource } from '../shared/injuries.js'
import type { InjuryReport } from '../shared/whoPlays.js'
import { withNotes } from '../shared/whoPlays.js'
import { cached, cachedCopy, reason, type Copy } from './_lib/cache.js'
import { fetchEspnInjuries, fetchNflReport, mergeFeeds, nameKey, OFFENSE } from './_lib/injuries.js'
import { fetchLastPlayed, fetchNotes, fetchPractice } from './_lib/practice.js'
import { currentWeek } from './_lib/sleeper.js'

export const maxDuration = 60

const MIN = 60_000
const TTL = 3 * MIN
/** A source that keeps failing is served from its last good copy for this long. */
const STALE_OK = 6 * 60 * MIN

type Read<T = InjuryReport> = Copy<T[]>
const read = <T = InjuryReport>(key: string, fn: () => Promise<T[]>): Promise<Read<T>> => cachedCopy(key, TTL, STALE_OK, fn)

async function build(): Promise<InjurySnapshot> {
  const wk = await currentWeek()
  const [espn, nfl, teams, played] = await Promise.allSettled([
    read('inj-espn', fetchEspnInjuries),
    read(`inj-nfl-${wk.season}-${wk.week}`, () => fetchNflReport(wk.season, wk.week)),
    read(`inj-teams-${wk.season}-${wk.week}`, () => fetchPractice(wk.pairs, wk.week)),
    fetchLastPlayed(wk.season, wk.week, nameKey),
  ])
  const now = Date.now()
  const rows = <T>(r: PromiseSettledResult<Read<T>>) => (r.status === 'fulfilled' ? r.value.value : [])
  const state = (r: PromiseSettledResult<Read<unknown>>): InjurySource =>
    r.status === 'fulfilled'
      ? { ok: now - r.value.at < 3 * TTL, count: r.value.value.length, at: r.value.at, ...(r.value.error && { error: r.value.error }) }
      : { ok: false, count: 0, at: null, error: reason(r.reason) }
  const listed = rows(espn)
  const notes = await fetchNotes(listed.filter((r) => r.status === 'Questionable' && r.espnId && OFFENSE.has(r.pos ?? '')).map((r) => r.espnId))
  return {
    updatedAt: now, season: wk.season, week: wk.week,
    reports: mergeFeeds(listed.map((r) => (notes.has(r.espnId) ? withNotes(r, notes.get(r.espnId)!, now) : r)), rows(nfl), now, rows(teams), played.status === 'fulfilled' ? played.value : null),
    sources: { espn: state(espn), nfl: state(nfl), teams: state(teams) },
  }
}

export async function GET() {
  try {
    // The sources hold their own 3 minutes; this only spares the merge.
    const snap = await cached('injuries', 20_000, 10 * MIN, build)
    // Neither site answered: an error, so nobody keeps an empty report as if it were news.
    if (!snap.sources.espn.at && !snap.sources.nfl.at) throw new Error(`${snap.sources.espn.error}; ${snap.sources.nfl.error}`)
    return Response.json(snap, { headers: { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=30' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
