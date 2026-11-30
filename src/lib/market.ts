import type { DvpSnapshot, MarketSnapshot } from '../../shared/market'

let market: Promise<MarketSnapshot> | null = null
let dvp: Promise<DvpSnapshot | null> | null = null
let marketAt = 0
let dvpAt = 0

/** Lines move and props come off the board as games kick off; matchup tables only change when a week ends. */
const MARKET_TTL = 5 * 60_000
const DVP_TTL = 60 * 60_000

async function getJson<T>(url: string): Promise<T> {
  // A hung request should fail (and be retried), not spin forever.
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  const ct = r.headers.get('content-type') ?? ''
  if (!r.ok || !ct.includes('json')) throw new Error(`${url} unavailable (${r.status})`)
  return r.json() as Promise<T>
}

/** Books + ESPN for the priced week, and DvP tables. DvP is optional: the Blend still works without it. */
export function loadBlendFeeds(): Promise<[MarketSnapshot, DvpSnapshot | null]> {
  const now = Date.now()
  if (!market || now - marketAt > MARKET_TTL) {
    marketAt = now
    const p: Promise<MarketSnapshot> = getJson<MarketSnapshot>('/api/market').catch((e) => {
      if (market === p) market = null
      throw e
    })
    market = p
  }
  if (!dvp || now - dvpAt > DVP_TTL) {
    dvpAt = now
    const p: Promise<DvpSnapshot | null> = getJson<DvpSnapshot>('/api/dvp').catch(() => {
      if (dvp === p) dvp = null
      return null
    })
    dvp = p
  }
  return Promise.all([market, dvp])
}
