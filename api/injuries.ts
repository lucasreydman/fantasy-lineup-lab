// GET /api/injuries: this week's practice reports and game statuses, from ESPN's injury feed
// and NFL.com's official report. Either one failing leaves the other standing.

import type { InjurySnapshot, InjurySource } from '../shared/injuries.js'
import type { InjuryReport } from '../shared/whoPlays.js'
import { cached } from './_lib/cache.js'
import { fetchEspnInjuries, fetchNflReport, mergeFeeds } from './_lib/injuries.js'
import { weekCtx } from './_lib/sleeper.js'

export const maxDuration = 60

const MIN = 60_000
const TTL = 3 * MIN
/** A source that keeps failing is served from its last good copy for this long. */
const STALE_OK = 6 * 60 * MIN

interface Read { at: number; rows: InjuryReport[] }
const read = (key: string, fn: () => Promise<InjuryReport[]>): Promise<Read> =>
  cached(key, TTL, () => fn().then((rows) => ({ at: Date.now(), rows })))

async function build(): Promise<InjurySnapshot> {
  const wk = await cached('week-ctx', 5 * MIN, weekCtx)
  const [espn, nfl] = await Promise.allSettled([
    read('inj-espn', fetchEspnInjuries),
    read(`inj-nfl-${wk.season}-${wk.week}`, () => fetchNflReport(wk.season, wk.week)),
  ])
  const now = Date.now()
  const rows = (r: PromiseSettledResult<Read>) => (r.status === 'fulfilled' && now - r.value.at < STALE_OK ? r.value.rows : [])
  const state = (r: PromiseSettledResult<Read>): InjurySource =>
    r.status === 'fulfilled'
      ? { ok: now - r.value.at < 3 * TTL, count: r.value.rows.length, at: r.value.at }
      : { ok: false, count: 0, at: null, error: String(r.reason?.message ?? r.reason).slice(0, 160) }
  return {
    updatedAt: now, season: wk.season, week: wk.week,
    reports: mergeFeeds(rows(espn), rows(nfl), now),
    sources: { espn: state(espn), nfl: state(nfl) },
  }
}

export async function GET() {
  try {
    // The sources hold their own 3 minutes; this only spares the merge.
    const snap = await cached('injuries', 20_000, build)
    // Neither site answered: an error, so nobody keeps an empty report as if it were news.
    if (!snap.sources.espn.at && !snap.sources.nfl.at) throw new Error(`${snap.sources.espn.error}; ${snap.sources.nfl.error}`)
    return Response.json(snap, { headers: { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=30' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
