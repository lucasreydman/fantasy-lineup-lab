// GET /api/scores?season=2026&week=15 — every NFL game's state and clock this week, by
// team (Sleeper abbreviations), for live fantasy projections. ESPN's scoreboard sends no
// CORS header to browsers, so it's relayed from here. 20 second cache.

import type { ScoreGame, ScoresSnapshot } from '../shared/scores.js'
import { cached, getJson, UA } from './_lib/cache.js'
import { teamAbbr } from './_lib/teams.js'

interface Board {
  events?: {
    date: string
    competitions: {
      competitors: { team: { abbreviation: string } }[]
      status: { clock?: number; period?: number; type: { state: string; shortDetail?: string; completed?: boolean } }
    }[]
  }[]
}

async function build(season: string, week: number): Promise<ScoresSnapshot> {
  const data = await getJson<Board>(
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}`,
    { headers: { 'user-agent': UA } },
  )
  const games: Record<string, ScoreGame> = {}
  for (const ev of data.events ?? []) {
    const c = ev.competitions?.[0]
    if (!c) continue
    const t = c.status.type
    const game: ScoreGame = {
      state: t.state === 'post' || t.completed ? 'post' : t.state === 'in' ? 'in' : 'pre',
      period: c.status.period ?? 0,
      clock: c.status.clock ?? 0,
      detail: t.shortDetail ?? '',
      kickoff: Date.parse(ev.date),
    }
    for (const x of c.competitors) {
      const abbr = teamAbbr(x.team.abbreviation)
      if (abbr) games[abbr] = game
    }
  }
  if (!Object.keys(games).length) throw new Error('ESPN scoreboard was empty')
  return { season, week, games }
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams
  const season = q.get('season') ?? ''
  const week = Number(q.get('week'))
  if (!/^\d{4}$/.test(season) || !(week >= 1 && week <= 18))
    return Response.json({ error: 'season and week (1-18) required' }, { status: 400 })
  try {
    const snap = await cached(`scores-${season}-${week}`, 20_000, () => build(season, week))
    return Response.json(snap, { headers: { 'cache-control': 'public, s-maxage=20, stale-while-revalidate=60' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
