// GET /api/lazer: the projections, from LAZER (a private service that only answers our own apps' functions).
// Everything in one answer, so there is one address to cache. When LAZER is down the last good copy is passed on,
// with the reason; how old it is can be read off the manifest in it.

import { gunzipSync, gzipSync } from 'node:zlib'
import { getCache } from '@vercel/functions'
import { getVercelOidcToken } from '@vercel/oidc'
import { CONTRACT, createClient, signed, type Copy, type WeekFile } from '../shared/lazer/lazer.js'
import type { LazerFeed } from '../shared/lazerFeed.js'
import { cached, reason } from './_lib/cache.js'
import { nflState } from './_lib/sleeper.js'

export const maxDuration = 60

const MIN = 60_000
/** LAZER is asked at most this often by one instance. */
const EVERY = 45_000
/** With a copy in hand, nobody waits longer than this for a newer one. */
const PATIENCE = 6_000
const KEEP = 'lazer:last-good:v1'

const ask = signed(process.env.LAZER_URL ?? 'https://lazer-projection-model.vercel.app', () => getVercelOidcToken())

/** Shared by every instance in the region, so a new one has the last copy too. Zipped: an entry may be 2 MB at most. */
const store = {
  savedAt: 0,
  saved: '',
  async load(): Promise<Copy | null> {
    const zipped = await getCache().get(KEEP)
    return typeof zipped === 'string' ? (JSON.parse(gunzipSync(Buffer.from(zipped, 'base64')).toString()) as Copy) : null
  },
  async save(copy: Copy) {
    if (copy.manifest.snapshot === store.saved && Date.now() - store.savedAt < 5 * MIN) return
    await getCache().set(KEEP, gzipSync(JSON.stringify(copy)).toString('base64'), { ttl: 14 * 86_400, name: 'LAZER, last good copy' })
    store.saved = copy.manifest.snapshot
    store.savedAt = Date.now()
  },
}

const client = createClient({ get: ask, load: store.load, save: store.save })
let asked = 0

async function latest() {
  if (Date.now() - asked < EVERY && client.view().copy) return client.view()
  const fresh = client.refresh().then((view) => {
    asked = Date.now()
    return view
  })
  await Promise.race([fresh, new Promise((done) => setTimeout(done, PATIENCE))])
  return client.view().copy ? client.view() : fresh
}

/** Last week's numbers while Sleeper is still on it. */
async function weekBefore({ manifest }: Copy): Promise<WeekFile | null> {
  const state = await cached('nfl-state', 5 * MIN, 60 * MIN, nflState)
  if (state.season_type !== 'regular' || state.season !== String(manifest.season) || state.week >= manifest.week) return null
  return cached(`lazer-week-${manifest.season}-${state.week}`, 60 * MIN, 7 * 24 * 60 * MIN, async () => {
    const r = await ask(`/v1/week?week=${state.week}`)
    if (!r.ok) throw new Error(`LAZER answered ${r.status} for week ${state.week}`)
    const week = (await r.json()) as WeekFile
    if (week.contract !== CONTRACT || week.week !== state.week) throw new Error(`LAZER sent week ${week.week} for week ${state.week}`)
    return week
  })
}

export async function GET() {
  const { copy, problem } = await latest()
  if (problem) console.error(`lazer: ${problem}`)
  const before = copy && (await weekBefore(copy).catch((e: unknown) => (console.error(`lazer: ${reason(e)}`), null)))
  const feed: LazerFeed = { copy, before, problem }
  // Not an OK answer without numbers: the app's service worker then turns to the copy on the device.
  return Response.json(feed, copy ? { headers: { 'cache-control': 'public, s-maxage=60, stale-while-revalidate=60' } } : { status: 503, headers: { 'cache-control': 'no-store' } })
}
