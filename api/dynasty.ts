// GET /api/dynasty?day=YYYY-MM-DD: what every player and draft pick was worth in a dynasty league that day (today's
// without a day). DynastyProcess updates its open data weekly and keeps every version, so an old trade can be priced
// as it looked when it was made.

import { picksLookRight, readIds, readValues, type DynastySnapshot } from '../shared/dynasty.js'
import { cached, getJson, reason, TIMEOUT } from './_lib/cache.js'
import { VALUE_DATES } from './_lib/valueDates.js'

export const maxDuration = 60

const HOUR = 60 * 60_000
const RAW = 'https://raw.githubusercontent.com/dynastyprocess/data'
const COMMITS = 'https://api.github.com/repos/dynastyprocess/data/commits?path=files/values.csv&per_page=30'

async function text(url: string, timeout = TIMEOUT): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`)
  return r.text()
}

const playerIds = () =>
  cached('dynasty-ids', 24 * HOUR, 30 * 24 * HOUR, async () => {
    const ids = readIds(await text(`${RAW}/master/files/db_playerids.csv`, 25_000))
    if (ids.size < 1000) throw new Error(`only ${ids.size} player ids`)
    return ids
  })

/** Every update, oldest first: the ones listed here, and any since. */
const updates = () =>
  cached('dynasty-updates', 6 * HOUR, 30 * 24 * HOUR, async () => {
    const all = new Map(VALUE_DATES)
    const recent = await getJson<{ sha: string; commit: { committer: { date: string } } }[]>(COMMITS)
    // Newest first, and the last update of a day is the one that stood.
    for (const c of recent.reverse()) all.set(c.commit.committer.date.slice(0, 10), c.sha)
    return [...all].sort(([a], [b]) => a.localeCompare(b))
  })

const snapshot = (day: string, commit: string) =>
  cached(`dynasty-${commit}`, 24 * 30 * HOUR, Infinity, async () => {
    const [csv, ids] = await Promise.all([text(`${RAW}/${commit}/files/values.csv`), playerIds()])
    const snap = readValues(csv, day, ids)
    if (Object.keys(snap.players).length < 150) throw new Error(`only ${Object.keys(snap.players).length} players valued`)
    return snap
  })

async function on(day: string): Promise<DynastySnapshot> {
  let list: [string, string][]
  try {
    list = await updates()
  } catch (e) {
    // GitHub limits how often its list can be asked for. The file itself is always there.
    console.error(`dynasty updates: ${reason(e)}`)
    list = [...VALUE_DATES, [new Date().toISOString().slice(0, 10), 'master']]
  }
  const at = list.filter(([d]) => d <= day).length - 1
  if (at < 0) throw new Error('no values that far back')
  const snap = await snapshot(...list[at])
  if (picksLookRight(snap)) return snap
  for (let i = at - 1; i >= Math.max(0, at - 9); i--) {
    const before = await snapshot(...list[i]).catch(() => null)
    if (before && picksLookRight(before)) return { ...snap, picks: before.picks }
  }
  return snap
}

export async function GET(request: Request) {
  const today = new Date().toISOString().slice(0, 10)
  const day = new URL(request.url).searchParams.get('day') ?? today
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return Response.json({ error: 'day must be YYYY-MM-DD' }, { status: 400 })
  try {
    const snap = await on(day)
    // Ten days on, nothing about a day can change.
    const settled = Date.parse(today) - Date.parse(day) > 10 * 24 * HOUR
    return Response.json(snap, {
      headers: { 'cache-control': settled ? 'public, max-age=604800, s-maxage=31536000, immutable' : 'public, s-maxage=3600, stale-while-revalidate=86400' },
    })
  } catch (e) {
    return Response.json({ error: reason(e) }, { status: 502 })
  }
}
