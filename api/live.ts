// GET /api/live?season=2026&week=12 — every game of the week as it stands right now:
// not started, in progress (quarter and clock) or final. ESPN's public scoreboard,
// cached a few seconds so a room full of open tabs is one upstream call.

import type { LiveGame, LiveSnapshot } from '../shared/live.js'
import { cached, getJson } from './_lib/cache.js'
import { currentWeek } from './_lib/sleeper.js'
import { teamAbbr } from './_lib/teams.js'

interface Scoreboard {
  events?: {
    date: string
    status?: { period?: number; clock?: number; displayClock?: string; type?: { state?: string; name?: string; completed?: boolean } }
    competitions: { competitors: { homeAway: 'home' | 'away'; score?: string; team: { abbreviation: string } }[] }[]
  }[]
}

const QUARTER = 900
/** The app polls live scores every 30 seconds. Past this, Sleeper's schedule says more than a stopped clock. */
const STALE_OK = 2 * 60_000
/** A week that's over doesn't change. */
const isOver = (games: LiveGame[]) => games.length > 0 && games.every((g) => g.state === 'final')
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

async function build(season: string, week: number): Promise<LiveSnapshot> {
  const data = await getJson<Scoreboard>(
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}`,
  )
  const games: LiveGame[] = []
  for (const ev of data.events ?? []) {
    const c = ev.competitions?.[0]
    const side = (ha: 'home' | 'away') => c?.competitors.find((x) => x.homeAway === ha)
    const home = teamAbbr(side('home')?.team.abbreviation)
    const away = teamAbbr(side('away')?.team.abbreviation)
    if (!home || !away) continue
    const st = ev.status ?? {}
    const period = st.period ?? 0
    const seconds = st.clock ?? 0
    // A postponed or cancelled game reports "post" without being completed: it hasn't been played.
    const state = st.type?.state === 'in' ? 'live' : st.type?.state === 'post' && st.type?.completed ? 'final' : 'pre'
    const left =
      state === 'pre' ? 1 : state === 'final' ? 0 : period > 4 ? 0.02 : clamp01((Math.max(0, 4 - period) * QUARTER + seconds) / (4 * QUARTER))
    games.push({
      home, away,
      kickoff: Date.parse(ev.date) || 0,
      state, left, period,
      clock: st.displayClock ?? '',
      halftime: st.type?.name === 'STATUS_HALFTIME',
      homeScore: Number(side('home')?.score) || 0,
      awayScore: Number(side('away')?.score) || 0,
    })
  }
  // Passed on as it is, an empty scoreboard reads as every team on bye.
  if (!games.length) {
    const now = await currentWeek().catch(() => null)
    if (data.events?.length || (now?.inSeason && now.season === season)) throw new Error(`ESPN scoreboard: no games for ${season} week ${week}`)
  }
  return { updatedAt: Date.now(), season, week, games }
}

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams
    let season = q.get('season') ?? ''
    let week = Number(q.get('week'))
    if (!/^\d{4}$/.test(season) || !(week >= 1 && week <= 18)) {
      const wk = await currentWeek()
      season = wk.season
      week = wk.week
    }
    const snap = await cached(`live-${season}-${week}`, 8_000, (s) => (isOver(s.games) ? Infinity : STALE_OK), () => build(season, week))
    // Let the CDN keep a finished week (trade history reads every past week's kickoffs).
    const over = isOver(snap.games)
    const cache = over ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'public, s-maxage=10, stale-while-revalidate=20'
    return Response.json(snap, { headers: { 'cache-control': cache } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
