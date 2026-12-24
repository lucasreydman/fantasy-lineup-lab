// GET /api/players: Sleeper's player list with only the fields the app keeps. Sleeper's own is
// 2.5 MB to download; this is about a tenth of it. The app asks Sleeper itself when this fails.

import { trimPlayers, type PlayersSnapshot } from '../shared/players.js'
import { cached, getJson } from './_lib/cache.js'

export const maxDuration = 60

const HOUR = 60 * 60_000
/** A big answer, so more time than a feed gets. The app stops waiting sooner, but the next visitor has it ready. */
const DOWNLOAD = 25_000

async function build(): Promise<PlayersSnapshot> {
  const all = await getJson<Parameters<typeof trimPlayers>[0]>('https://api.sleeper.app/v1/players/nfl', {
    signal: AbortSignal.timeout(DOWNLOAD),
  })
  const players = trimPlayers(all)
  // Thousands, always: a short list would leave players missing for a day.
  if (players.length < 1000) throw new Error(`Sleeper's player list came back with ${players.length} players`)
  return { updatedAt: Date.now(), players }
}

export async function GET() {
  try {
    const snap = await cached('players', HOUR, 12 * HOUR, build)
    return Response.json(snap, { headers: { 'cache-control': 'public, s-maxage=3600, stale-while-revalidate=43200' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
