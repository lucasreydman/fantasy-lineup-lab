// KEPT FOR LAZER: its recorder reads this address in production. The app only shows the lines on a player's card, and no longer projects from them.
// Don't remove or change it until LAZER reads the sources itself.
// GET /api/market — what the books and ESPN have on the week being priced, in one
// call: game lines (Pinnacle, ESPN backup), consensus player props (Pinnacle +
// Underdog) and ESPN's projections. Sources are independent; one failing never
// blanks the others.

import type { ExtProj, GameLine, MarketSnapshot, PropLine, SourceState } from '../shared/market.js'
import { fetchPinnacle, fetchUnderdog, consensus, fairTouchdowns } from './_lib/books.js'
import { cached, cachedCopy, reason, type Copy } from './_lib/cache.js'
import { fetchEspnLines, fetchEspnProjections } from './_lib/espn.js'
import { currentWeek } from './_lib/sleeper.js'

export const maxDuration = 60

const MIN = 60_000
const TTL = 10 * MIN
// A book still pricing a player outranks his injury tag, so old prices can't be kept for long.
const BOOK_STALE_OK = 30 * MIN
const ESPN_STALE_OK = 3 * 60 * MIN

const projected = (rows: ExtProj[]) => rows.filter((p) => Object.keys(p.stats).length).length

async function build(): Promise<MarketSnapshot> {
  const wk = await currentWeek()
  // Two days out every source has something up, so an empty answer is a failed read and the last
  // good copy stands. Earlier in the week, and in the offseason, it can simply be true.
  const read = <T>(key: string, staleOk: number, fn: () => Promise<T>, count: (value: T) => number) =>
    cachedCopy(key, TTL, staleOk, async () => {
      const value = await fn()
      if (wk.soon && !count(value)) throw new Error('answered with nothing usable')
      return value
    })
  const [pin, ud, espnLines, espnProj] = await Promise.allSettled([
    read('pinnacle', BOOK_STALE_OK, fetchPinnacle, (x) => x.games.length + x.props.length),
    read('underdog', BOOK_STALE_OK, fetchUnderdog, (x) => x.length),
    read(`espn-lines-${wk.season}-${wk.week}`, BOOK_STALE_OK, () => fetchEspnLines(wk.season, wk.week), (x) => x.length),
    read(`espn-proj-${wk.season}-${wk.week}`, ESPN_STALE_OK, () => fetchEspnProjections(wk.season, wk.week), projected),
  ])
  const state = <T>(r: PromiseSettledResult<Copy<T>>, count: (value: T) => number): SourceState => {
    if (r.status === 'rejected') return { ok: false, count: 0, at: null, error: reason(r.reason) }
    const { value, at, error } = r.value
    const n = count(value)
    // Pinnacle can lose its props and keep its game lines: the lines are used, the loss is named.
    const why = error ?? (wk.soon && !n ? 'nothing listed' : undefined)
    return why ? { ok: false, count: n, at, error: why } : { ok: true, count: n, at }
  }
  const valueOf = <T>(r: PromiseSettledResult<Copy<T>>): T | null => (r.status === 'fulfilled' ? r.value.value : null)

  // Books price next week's slate days early: keep only this week's pairings.
  const inWeek = <T extends { home: string; away: string }>(xs: T[]) => {
    if (!wk.pairs.size) return xs
    const kept = xs.filter((g) => wk.pairs.has(`${g.home}|${g.away}`) || wk.pairs.has(`${g.away}|${g.home}`))
    return kept.length ? kept : xs
  }

  // Lines: Pinnacle (sharp, has team totals); ESPN fills any game Pinnacle lacks.
  const pinGames = inWeek(valueOf(pin)?.games ?? [])
  const games: GameLine[] = [...pinGames]
  const seen = new Set(pinGames.map((g) => `${g.home}|${g.away}`))
  for (const g of inWeek(valueOf(espnLines) ?? []))
    if (!seen.has(`${g.home}|${g.away}`)) games.push(g)

  const rawProps: PropLine[] = inWeek([...(valueOf(pin)?.props ?? []), ...(valueOf(ud) ?? [])])

  return {
    updatedAt: Date.now(),
    season: wk.season,
    week: wk.week,
    games,
    props: fairTouchdowns(consensus(rawProps), games),
    espn: valueOf(espnProj) ?? [],
    sources: {
      pinnacle: state(pin, (x) => x.props.length),
      underdog: state(ud, (x) => x.length),
      espnLines: state(espnLines, (x) => x.length),
      espnProj: state(espnProj, projected),
    },
  }
}

export async function GET() {
  try {
    const snap = await cached('market', 2 * MIN, 10 * MIN, build)
    return Response.json(snap, { headers: { 'cache-control': 'public, s-maxage=60, stale-while-revalidate=120' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
