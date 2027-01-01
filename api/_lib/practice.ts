// The week's practice, day by day, from the teams' own sites. ESPN's notes only cover whoever made news, and NFL.com
// shows one undated practice each, so most of Friday it's still Thursday's. Each team's page has both sides of its game.

import type { PracticeRow } from '../../shared/whoPlays.js'
import { parseTeamReport } from '../../shared/whoPlays.js'
import { cached, getJson, UA } from './cache.js'

const SITE: Record<string, string> = {
  ARI: 'azcardinals', ATL: 'atlantafalcons', BAL: 'baltimoreravens', BUF: 'buffalobills', CAR: 'panthers', CHI: 'chicagobears',
  CIN: 'bengals', CLE: 'clevelandbrowns', DAL: 'dallascowboys', DEN: 'denverbroncos', DET: 'detroitlions', GB: 'packers',
  HOU: 'houstontexans', IND: 'colts', JAX: 'jaguars', KC: 'chiefs', LAC: 'chargers', LAR: 'therams', LV: 'raiders',
  MIA: 'miamidolphins', MIN: 'vikings', NE: 'patriots', NO: 'neworleanssaints', NYG: 'giants', NYJ: 'newyorkjets',
  PHI: 'philadelphiaeagles', PIT: 'steelers', SEA: 'seahawks', SF: '49ers', TB: 'buccaneers', TEN: 'tennesseetitans', WAS: 'commanders',
}

async function page(team: string, week: number): Promise<PracticeRow[]> {
  const r = await fetch(`https://www.${SITE[team]}.com/team/injury-report/week/REG-${week}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(5_000) })
  if (!r.ok) throw new Error(`${SITE[team]}.com ${r.status}`)
  return parseTeamReport(await r.text())
}

/** Stands for every player of a team whose report isn't up: the practice days are known, what he did isn't. */
const unposted = (team: string, on: string[]): PracticeRow => ({ name: '*', team, pos: '', days: '', on, status: null, cleared: false, concussion: false, rest: false })

/** Every game's two teams, from both teams' sites: some show only one side, and the Giants' has no such page. */
export async function fetchPractice(pairs: Set<string>, week: number): Promise<PracticeRow[]> {
  const games = await Promise.all([...pairs].map(async (p) => {
    const sides = p.split('|')
    const [a, b] = await Promise.all(sides.map((t) => (t === 'NYG' ? [] : page(t, week).catch(() => null))))
    if (!a && !b) return null
    const rows = sides.flatMap((t) => [a, b].map((x) => (x ?? []).filter((r) => r.team === t)).sort((x, y) => (y[0]?.days.length ?? -1) - (x[0]?.days.length ?? -1))[0])
    const on = rows[0]?.on
    return on ? [...rows, ...sides.filter((t) => !rows.some((r) => r.team === t)).map((t) => unposted(t, on))] : rows
  }))
  const failed = games.filter((g) => !g).length
  if (failed) console.error(`practice: ${failed} of ${games.length} games' reports failed`)
  // Before Wednesday there's nothing to list; only every page failing is a fault.
  if (games.length && failed === games.length) throw new Error('team sites: no practice reports')
  return games.flatMap((g) => g ?? [])
}

/** The week's notes on each player (Rotowire, through ESPN), since its injury feed keeps only the newest. */
export async function fetchNotes(ids: number[]): Promise<Map<number, { text: string; at: number }[]>> {
  const out = new Map<number, { text: string; at: number }[]>()
  const queue = [...ids]
  const next = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const key = id
      const notes = await cached(`notes-${key}`, 4 * 60_000, 60 * 60_000, async () => {
        const d = await getJson<{ feed?: { type: string; published: string; headline?: string }[] }>(`https://site.web.api.espn.com/apis/fantasy/v2/games/ffl/news/players?playerId=${key}&limit=10`, { signal: AbortSignal.timeout(3_000) })
        return (d.feed ?? []).filter((f) => f.type === 'Rotowire' && f.headline).map((f) => ({ text: f.headline!, at: Date.parse(f.published) || 0 }))
      }).catch(() => null)
      if (notes) out.set(key, notes)
    }
  }
  await Promise.all(Array.from({ length: 12 }, next))
  return out
}

interface StatRow { team: string | null; stats: Record<string, number> | null; player?: { first_name?: string; last_name?: string } }

/** Who took an offensive snap in his team's last game, by name; `null` in Week 1. */
export async function fetchLastPlayed(season: string, week: number, key: (name: string) => string): Promise<Set<string> | null> {
  const read = (w: number) =>
    cached(`snaps-${season}-${w}`, 6 * 3_600_000, 7 * 24 * 3_600_000, async () => {
      const q = ['QB', 'RB', 'WR', 'TE'].map((p) => `position[]=${p}`).join('&')
      const rows = await getJson<StatRow[]>(`https://api.sleeper.com/stats/nfl/${season}/${w}?season_type=regular&${q}`, { signal: AbortSignal.timeout(8_000) })
      const on = rows.filter((r) => (r.stats?.off_snp ?? 0) > 0)
      if (on.length < 100) throw new Error(`Sleeper snaps: week ${w} has ${on.length} players`)
      return on.map((r) => ({ team: r.team, name: key(`${r.player?.first_name ?? ''} ${r.player?.last_name ?? ''}`) }))
    })
  if (week < 2) return null
  const last = await read(week - 1)
  const teams = new Set(last.map((r) => r.team))
  // A team off last week last played the week before.
  const before = teams.size < 32 && week > 2 ? (await read(week - 2)).filter((r) => !teams.has(r.team)) : []
  return new Set([...last, ...before].map((r) => r.name))
}
