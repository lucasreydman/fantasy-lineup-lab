// GET /api/injuries: this week's practice reports and game statuses, from ESPN's injury feed
// and NFL.com's official report. Either one failing leaves the other standing.

import type { InjurySnapshot, InjurySource } from '../shared/injuries.js'
import type { InjuryReport } from '../shared/whoPlays.js'
import { cached, cachedCopy, reason, type Copy } from './_lib/cache.js'
import { fetchEspnInjuries, fetchNflReport, mergeFeeds } from './_lib/injuries.js'
import { currentWeek } from './_lib/sleeper.js'

export const maxDuration = 60

const MIN = 60_000
const TTL = 3 * MIN
/** A source that keeps failing is served from its last good copy for this long. */
const STALE_OK = 6 * 60 * MIN

type Read = Copy<InjuryReport[]>
const read = (key: string, fn: () => Promise<InjuryReport[]>): Promise<Read> => cachedCopy(key, TTL, STALE_OK, fn)

async function build(): Promise<InjurySnapshot> {
  const wk = await currentWeek()
  const [espn, nfl] = await Promise.allSettled([
    read('inj-espn', fetchEspnInjuries),
    read(`inj-nfl-${wk.season}-${wk.week}`, () => fetchNflReport(wk.season, wk.week)),
  ])
  const now = Date.now()
  const rows = (r: PromiseSettledResult<Read>) => (r.status === 'fulfilled' ? r.value.value : [])
  const state = (r: PromiseSettledResult<Read>): InjurySource =>
    r.status === 'fulfilled'
      ? { ok: now - r.value.at < 3 * TTL, count: r.value.value.length, at: r.value.at, ...(r.value.error && { error: r.value.error }) }
      : { ok: false, count: 0, at: null, error: reason(r.reason) }
  return {
    updatedAt: now, season: wk.season, week: wk.week,
    reports: mergeFeeds(rows(espn), rows(nfl), now),
    sources: { espn: state(espn), nfl: state(nfl) },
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
