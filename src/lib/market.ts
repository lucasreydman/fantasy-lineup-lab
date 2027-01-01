import { wantsFresh } from './refresh'
import type { DvpSnapshot, GameLine, MarketSnapshot } from '../../shared/market'
import type { GameWeather } from '../../shared/weather'

/**
 * Books pull a game's lines and props the moment it kicks off, and the projection they
 * fed would change with them: a player's "projected before kickoff" number, and what he's
 * expected to add in the time left, would drift mid-game. So the last prices seen before
 * each kickoff are kept (on this device, for the week) and laid back in once the books
 * have dropped them: ESPN goes on listing a game after kickoff, only without its numbers, so
 * a row with no spread or total counts as dropped. First opened after a kickoff, there's nothing to restore and that
 * game's players fall back to the Sleeper + ESPN consensus.
 */
const KEEP_KEY = 'market:prekick:v1'
const pairOf = (x: { home: string; away: string }) => `${x.home}|${x.away}`
const priced = (g: GameLine) => g.spread !== null || g.total !== null

export function withPreKick(fresh: MarketSnapshot, kept: MarketSnapshot | null, now = Date.now()): MarketSnapshot {
  if (!kept || kept.season !== fresh.season || kept.week !== fresh.week) return fresh
  const kickoff = new Map<string, number>()
  for (const g of [...kept.games, ...fresh.games]) if (g.kickoff) kickoff.set(pairOf(g), g.kickoff)
  const started = (x: { home: string; away: string }) => (kickoff.get(pairOf(x)) ?? Infinity) <= now
  const lines = new Map(kept.games.filter((g) => started(g) && priced(g)).map((g) => [pairOf(g), g]))
  const haveGame = new Set(fresh.games.map(pairOf))
  const haveProp = new Set(fresh.props.map((p) => `${p.name}|${p.market}|${pairOf(p)}`))
  return {
    ...fresh,
    games: [
      ...fresh.games.map((g) => (priced(g) ? g : (lines.get(pairOf(g)) ?? g))),
      ...kept.games.filter((g) => started(g) && !haveGame.has(pairOf(g))),
    ],
    props: [...fresh.props, ...kept.props.filter((p) => started(p) && !haveProp.has(`${p.name}|${p.market}|${pairOf(p)}`))],
  }
}

function remember(snap: MarketSnapshot): MarketSnapshot {
  try {
    const raw = localStorage.getItem(KEEP_KEY)
    const merged = withPreKick(snap, raw ? (JSON.parse(raw) as MarketSnapshot) : null)
    // ESPN's projections ride along in the snapshot but never go away: no need to keep a copy.
    localStorage.setItem(KEEP_KEY, JSON.stringify({ ...merged, espn: [] }))
    return merged
  } catch {
    return snap
  }
}

let market: Promise<MarketSnapshot> | null = null
let dvp: Promise<DvpSnapshot | null> | null = null
let weather: Promise<WeatherWeek | null> | null = null
let marketAt = 0
let weatherAt = 0
let dvpAt = 0

/** Lines move and props come off the board as games kick off; matchup tables only change when a week ends. */
const MARKET_TTL = 4 * 60_000
const DVP_TTL = 60 * 60_000
const WEATHER_TTL = 30 * 60_000
/** A slow forecast doesn't hold the projections up for long: a late one counts from the next refresh. */
const WEATHER_WAIT = 5_000

export interface WeatherWeek { season: string; week: number; games: GameWeather[] }

export async function getJson<T>(url: string): Promise<T> {
  // A hung request should fail (and be retried), not spin forever.
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000), ...(wantsFresh() ? { cache: 'no-store' } : {}) })
  const ct = r.headers.get('content-type') ?? ''
  if (!r.ok || !ct.includes('json')) throw new Error(`${url} unavailable (${r.status})`)
  return r.json() as Promise<T>
}

/** Books + ESPN for the priced week. */
export function loadMarket(): Promise<MarketSnapshot> {
  const now = Date.now()
  if (!market || now - marketAt > MARKET_TTL) {
    marketAt = now
    const p: Promise<MarketSnapshot> = getJson<MarketSnapshot>('/api/market')
      .then(remember)
      .catch((e) => {
        if (market === p) market = null
        throw e
      })
    market = p
  }
  return market
}

const SKY_KEY = 'weather:prekick:v1'

/** A game that has kicked off keeps the last forecast from before it, so what a player was projected for doesn't move. */
export function keepForecast(fresh: WeatherWeek, kept: WeatherWeek | null, now = Date.now()): WeatherWeek {
  if (kept?.season !== fresh.season || kept.week !== fresh.week) return fresh
  const was = new Map(kept.games.map((g) => [pairOf(g), g]))
  return { ...fresh, games: fresh.games.map((g) => (g.kickoff <= now && was.get(pairOf(g))) || g) }
}

function rememberWeather(fresh: WeatherWeek): WeatherWeek {
  try {
    const raw = localStorage.getItem(SKY_KEY)
    const week = keepForecast(fresh, raw ? (JSON.parse(raw) as WeatherWeek) : null)
    localStorage.setItem(SKY_KEY, JSON.stringify(week))
    return week
  } catch {
    return fresh
  }
}

function loadWeather(): Promise<WeatherWeek | null> {
  const now = Date.now()
  if (!weather || now - weatherAt > WEATHER_TTL) {
    weatherAt = now
    const p: Promise<WeatherWeek | null> = getJson<WeatherWeek>('/api/weather').then(rememberWeather).catch(() => {
      if (weather === p) weather = null
      return null
    })
    weather = p
  }
  return Promise.race([weather, new Promise<null>((done) => setTimeout(() => done(null), WEATHER_WAIT))])
}

/** The priced week's market, with its weather, and the DvP tables. Weather and DvP are optional: the Blend works without them. */
export function loadBlendFeeds(): Promise<[MarketSnapshot, DvpSnapshot | null]> {
  const now = Date.now()
  if (!dvp || now - dvpAt > DVP_TTL) {
    dvpAt = now
    const p: Promise<DvpSnapshot | null> = getJson<DvpSnapshot>('/api/dvp').catch(() => {
      if (dvp === p) dvp = null
      return null
    })
    dvp = p
  }
  return Promise.all([loadMarket(), dvp, loadWeather()]).then(([m, d, w]) => [w && w.season === m.season && w.week === m.week ? { ...m, weather: w.games } : m, d])
}
