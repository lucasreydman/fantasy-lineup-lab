// The week in progress: which games have kicked off or finished, and what every player
// has actually done so far. Everything that shows or values the current week reads this,
// so a score moves as the game does and a finished game stops being a projection.

import { useEffect, useRef, useState } from 'react'
import type { GameState, LiveGame, LiveSnapshot } from '../../shared/live'
import { fetchWeekStats, type StatRow } from './sleeper'

export type { GameState, LiveGame }

export interface LiveWeek {
  season: string
  week: number
  /** When this copy was fetched (ms). */
  at: number
  /** Every team playing this week -> its game. A team that isn't here is on bye. */
  games: Map<string, LiveGame>
  /** Stat lines so far this week, for everyone who has one. */
  stats: Map<string, Record<string, number>>
  /** The team a player's stat line was earned for (he may have been traded or cut since). */
  statTeam: Map<string, string>
  anyLive: boolean
  /** Games finished so far: changes exactly when a result becomes final. */
  finals: number
  /** The next kickoff still to come (ms), if any. */
  nextKickoff: number | null
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  const ct = r.headers.get('content-type') ?? ''
  if (!r.ok || !ct.includes('json')) throw new Error(`${url} unavailable (${r.status})`)
  return r.json() as Promise<T>
}

interface SleeperGame { week: number; status: string; home: string; away: string }

/** Sleeper's schedule knows only started / finished: the fallback when the scoreboard can't be reached. */
async function sleeperGames(season: string, week: number): Promise<LiveGame[]> {
  const all = await getJson<SleeperGame[] | null>(`https://api.sleeper.app/schedule/nfl/regular/${season}`)
  return (all ?? [])
    .filter((g) => g.week === week)
    .map((g) => {
      const state: GameState = g.status === 'complete' ? 'final' : g.status === 'pre_game' || g.status === 'canceled' ? 'pre' : 'live'
      return {
        home: g.home, away: g.away, kickoff: 0, state,
        left: state === 'pre' ? 1 : state === 'final' ? 0 : 0.5,
        period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0,
      }
    })
}

export function buildLive(season: string, week: number, games: LiveGame[], rows: StatRow[], at = Date.now()): LiveWeek {
  const byTeam = new Map<string, LiveGame>()
  for (const g of games) {
    byTeam.set(g.home, g)
    byTeam.set(g.away, g)
  }
  const stats = new Map<string, Record<string, number>>()
  const statTeam = new Map<string, string>()
  for (const r of rows) {
    if (!r.stats) continue
    stats.set(r.player_id, r.stats)
    if (r.team) statTeam.set(r.player_id, r.team)
  }
  const upcoming = games.filter((g) => g.state === 'pre' && g.kickoff > 0).map((g) => g.kickoff)
  return {
    season, week, at, games: byTeam, stats, statTeam,
    anyLive: games.some((g) => g.state === 'live'),
    finals: games.filter((g) => g.state === 'final').length,
    nextKickoff: upcoming.length ? Math.min(...upcoming) : null,
  }
}

export async function loadLive(season: string, week: number, defenders = false): Promise<LiveWeek> {
  const [games, rows] = await Promise.all([
    getJson<LiveSnapshot>(`/api/live?season=${season}&week=${week}`)
      .then((s) => s.games)
      .catch(() => sleeperGames(season, week)),
    fetchWeekStats(season, week, defenders),
  ])
  return buildLive(season, week, games, rows)
}

/**
 * When every team kicked off in each of these weeks: week -> team -> ms. All or nothing,
 * so a caller never mixes exact kickoffs for some weeks with a guess for others.
 */
export async function getKickoffs(season: string, weeks: number[]): Promise<Map<number, Map<string, number>>> {
  const all = await Promise.all(weeks.map((w) => getJson<LiveSnapshot>(`/api/live?season=${season}&week=${w}`)))
  return new Map(
    weeks.map((w, i) => {
      const byTeam = new Map<string, number>()
      for (const g of all[i].games) {
        if (!g.kickoff) continue
        byTeam.set(g.home, g.kickoff)
        byTeam.set(g.away, g.kickoff)
      }
      return [w, byTeam]
    }),
  )
}

/** The game a player's week belongs to: where his stat line came from, else his current team. */
export function gameFor(live: LiveWeek, id: string, team: string | null | undefined): LiveGame | null {
  return live.games.get(live.statTeam.get(id) ?? team ?? '') ?? live.games.get(team ?? '') ?? null
}

const SECOND = 1000
const MINUTE = 60 * SECOND

/** How long until the next look: half a minute with a game on, right at the next kickoff, otherwise every few minutes. */
export function nextPoll(live: LiveWeek | null, now = Date.now()): number {
  if (!live) return 20 * SECOND
  if (live.anyLive) return 30 * SECOND
  const idle = 5 * MINUTE
  if (live.nextKickoff === null) return idle
  const until = live.nextKickoff - now
  // Past the listed kickoff but not marked live yet: the scoreboard is about to flip.
  if (until <= 0) return 30 * SECOND
  return Math.min(idle, until + 20 * SECOND)
}

/**
 * The live week, kept fresh while the tab is open and visible: polled as `nextPoll`
 * says, and again the moment the tab comes back to the front. A failed fetch keeps the
 * last good copy. `defenders`: the league starts them, so their stat lines are wanted too.
 */
export function useLive(season: string | null, week: number, defenders = false): LiveWeek | null {
  const [live, setLive] = useState<LiveWeek | null>(null)
  const latest = useRef<LiveWeek | null>(null)

  useEffect(() => {
    if (!season) return
    let on = true
    let timer = 0
    let running = false
    latest.current = null
    const tick = async () => {
      window.clearTimeout(timer)
      if (running) return
      running = true
      try {
        const next = await loadLive(season, week, defenders)
        if (!on) return
        latest.current = next
        setLive(next)
      } catch {
        // Keep what we have; try again on the usual beat.
      } finally {
        running = false
        if (on && !document.hidden) timer = window.setTimeout(tick, nextPoll(latest.current))
      }
    }
    const onVisible = () => {
      if (!document.hidden) void tick()
      else window.clearTimeout(timer)
    }
    void tick()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      on = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [season, week, defenders])

  // A copy from another week (the season just rolled over) is no use to anyone.
  return live && live.season === season && live.week === week ? live : null
}

/** "Final", "Q3 8:12", "Half", "OT 4:30", or the kickoff ("Mon 8:15 PM") for a game still to come. Its spaces never break. */
export function gameLabel(g: LiveGame): string {
  if (g.state === 'final') return 'Final'
  if (g.state === 'live') {
    if (g.halftime) return 'Half'
    if (!g.period) return 'Live'
    return `${g.period > 4 ? 'OT' : `Q${g.period}`}${g.clock ? `\u00a0${g.clock}` : ''}`
  }
  if (!g.kickoff) return ''
  return new Date(g.kickoff).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '\u00a0')
}
