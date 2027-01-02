// GET /api/lazer: the projections, from LAZER (a private service that only answers our own apps' functions).
// Everything in one answer, so there is one address to cache. When LAZER is down the last good copy is passed on,
// with the reason; how old it is can be read off the manifest in it.

import { promisify } from 'node:util'
import { gunzipSync, gzip } from 'node:zlib'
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

const zip = promisify(gzip)

/** Shared by every instance in the region, so a new one has the last copies too. Zipped: an entry may be 2 MB at most. */
const shelf = {
  async load<T>(key: string): Promise<T | null> {
    const zipped = await getCache().get(key)
    return typeof zipped === 'string' ? (JSON.parse(gunzipSync(Buffer.from(zipped, 'base64')).toString()) as T) : null
  },
  async save(key: string, value: unknown, name: string) {
    await getCache().set(key, (await zip(JSON.stringify(value))).toString('base64'), { ttl: 14 * 86_400, name })
  },
}
const store = {
  savedAt: 0,
  saved: '',
  load: () => shelf.load<Copy>(KEEP),
  async save(copy: Copy) {
    if (copy.manifest.snapshot === store.saved && Date.now() - store.savedAt < 5 * MIN) return
    await shelf.save(KEEP, copy, 'LAZER, last good copy')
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

/** A finished week, which LAZER no longer changes: from LAZER, else the one kept from an earlier read. */
const weekOf = (season: number, n: number) =>
  cached(`lazer-week-${season}-${n}`, 60 * MIN, 7 * 24 * 60 * MIN, async () => {
    const key = `lazer:week:v1:${season}-${n}`
    try {
      const r = await ask(`/v1/week?week=${n}`)
      if (!r.ok) throw new Error(`LAZER answered ${r.status} for week ${n}`)
      const week = (await r.json()) as WeekFile
      if (week.contract !== CONTRACT || week.season !== season || week.week !== n) throw new Error(`LAZER sent week ${week.week} of ${week.season} for week ${n}`)
      await shelf.save(key, week, `LAZER, week ${n}`).catch((e: unknown) => console.error(`lazer: ${reason(e)}`))
      return week
    } catch (e) {
      const kept = await shelf.load<WeekFile>(key).catch(() => null)
      if (!kept) throw e
      console.error(`lazer: ${reason(e)} (using the one kept)`)
      return kept
    }
  })

/** Last week's numbers while Sleeper is still on it. `whole`: nothing the app needs is missing, as far as anyone can tell. */
async function weekBefore({ manifest: m }: Copy): Promise<{ before: WeekFile | null; whole: boolean; needed: boolean }> {
  const state = await cached('nfl-state', 5 * MIN, 60 * MIN, nflState).catch(() => null)
  const needed = !!state && state.season_type === 'regular' && state.season === String(m.season) && state.week < m.week
  if (state ? !needed : m.week <= 1) return { before: null, whole: true, needed }
  // Which week Sleeper is on can't be known right now: last week goes along in case.
  const before = await weekOf(m.season, state ? state.week : m.week - 1).catch((e: unknown) => (console.error(`lazer: ${reason(e)}`), null))
  return { before, whole: !!before, needed }
}

const NEVER = { 'cache-control': 'no-store' }

export async function GET(request?: Request) {
  // One address, so one cached answer: anything added to it would ask LAZER again each time.
  if (request && new URL(request.url, 'http://app').search) return Response.json({ error: 'This address takes no parameters' }, { status: 400, headers: { 'cache-control': 'public, s-maxage=86400' } })
  const { copy, problem } = await latest()
  if (problem) console.error(`lazer: ${problem}`)
  const { before, whole, needed } = copy ? await weekBefore(copy) : { before: null, whole: false, needed: false }
  const lacking = needed && !before
  const feed: LazerFeed = { copy, before, problem: problem ?? (lacking ? 'The week being played is missing' : null) }
  // Not an OK answer without the numbers the app needs: its service worker then turns to the copy on the device.
  if (!copy || lacking) return Response.json(feed, { status: 503, headers: NEVER })
  // Zipped here: in September, with the whole season ahead, it's past the 4.5 MB a function may send.
  return new Response(await zip(JSON.stringify(feed)), {
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', ...(whole ? { 'cache-control': 'public, s-maxage=60, stale-while-revalidate=60' } : NEVER) },
  })
}
