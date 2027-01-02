import { useEffect, useMemo, useRef, useState } from 'react'
import { lazerGap, useLazer, withOpponents, type Lazer } from './lazer'
import { loadMarket } from './market'
import { buildOddsCtx, type OddsCtx } from './odds'
import { missedGames, withAvailability } from './availability'
import type { LiveWeek } from './live'
import { makeScorer, scoreStats, withLive, type ProjectionMode, type Scorer } from './scoring'
import { getTeamWeeks, getWeekProjections, getWeekStats, startsDefenders } from './sleeper'
import type { League, Player, PlayerProjections } from './types'

/** The books' lines on players, for their cards. Nothing waits for them: without them a card says so. */
export function useOdds(players: Map<string, Player>, refresh = 0): OddsCtx | null {
  const [odds, setOdds] = useState<OddsCtx | null>(null)
  useEffect(() => {
    let on = true
    loadMarket().then(
      (m) => on && setOdds(buildOddsCtx(m, players)),
      () => undefined,
    )
    return () => {
      on = false
    }
    // `players` changes with an injury update; the matching by name doesn't depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])
  return odds
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)

export interface LeagueBoard {
  /** Every player's projections for `weeks`. */
  projections: Map<string, PlayerProjections>
  scorer: Scorer
  /** What each player has averaged in the games he's played this season (league scoring, finished games of the current week included), and the last week he played. */
  actual: (id: string) => { avg: number; games: number; last: number } | null
  lazer: Lazer | null
  /** The numbers are Lineup Lab's (LAZER's), not Sleeper's. */
  lab: boolean
}

/**
 * Everything a league-wide view needs: every player's projections from `from` to `to`
 * (one call a week), a scorer in the chosen projection mode, and season-to-date averages.
 */
export function useLeagueBoard(
  league: League,
  players: Map<string, Player>,
  from: number,
  to: number,
  mode: ProjectionMode,
  /** The week in progress (`from`), when there is one. */
  live?: LiveWeek | null,
  /** Changes when projections and market feeds should be fetched again. */
  refresh = 0,
): { board: LeagueBoard | null; error: string | null; /** Why Lineup Lab's numbers can't be used, when they're the ones picked. */ gap: string | null; retry: () => Promise<unknown> } {
  const [projections, setProjections] = useState<Map<string, PlayerProjections> | null>(null)
  const [stats, setStats] = useState<Map<string, Record<number, Record<string, number>>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { lazer, settled, retry } = useLazer(refresh)
  const odds = useOdds(players, refresh)
  const loaded = useRef(false)
  const defenders = startsDefenders(league)

  useEffect(() => {
    let on = true
    getWeekProjections(league.season, range(from, to), defenders, true).then(
      (p) => {
        if (!on) return
        loaded.current = true
        setError(null)
        setProjections(p)
      },
      // A background refresh that fails leaves the copy on screen alone.
      (e: Error) => on && !loaded.current && setError(e.message || 'Could not load projections'),
    )
    // Season averages are a nice-to-have: the page works without them.
    getWeekStats(league.season, range(1, from - 1), defenders).then(
      (s) => on && setStats(s),
      () => on && setStats((have) => have ?? new Map()),
    )
    return () => {
      on = false
    }
  }, [league.season, from, to, attempt, refresh, defenders])

  const lab = mode === 'lab'
  const gap = useMemo(() => (lab && settled ? lazerGap(lazer, league.season, range(from, to)) : null), [lab, settled, lazer, league.season, from, to])
  const ours = lab && !gap && settled
  const shown = useMemo(() => (projections && ours ? withOpponents(projections, lazer!, range(from, to)) : projections), [projections, ours, lazer, from, to])
  // The projection model is rebuilt only when its inputs change; the live week is a thin layer on top.
  const base = useMemo(
    () => (shown && lab === ours ? makeScorer(shown, league.scoring_settings, { lazer, players, odds, lab }) : null),
    [shown, league.scoring_settings, lab, ours, lazer, odds, players],
  )
  const liveNow = live && live.week === from && live.season === league.season ? live : null
  // How long anyone hurt has been out (games, not weeks: byes don't count).
  const absences = useAbsences(league.season, from, refresh)
  const scorer = useMemo(
    () => base && withOdds(withLive(base, liveNow, players, league.scoring_settings), lab, players, from, absences, liveNow),
    [base, lab, liveNow, players, league.scoring_settings, from, absences],
  )
  // Finished games of the current week join the season numbers the moment they're final.
  const finals = liveNow?.finals ?? 0
  const ready = !!scorer
  // Worked out for a player when he's asked for: scoring everyone's whole season at once freezes a phone.
  const actual = useMemo(() => {
    const cache = new Map<string, ReturnType<LeagueBoard['actual']>>()
    return (id: string) => {
      let hit = cache.get(id)
      if (hit === undefined) {
        const lines = Object.entries(stats?.get(id) ?? {}).map(([week, line]) => ({ week: Number(week), line }))
        const now = liveNow?.stats.get(id)
        if (now && (now.gp ?? 0) > 0 && scorer?.live(id)?.state === 'final') lines.push({ week: liveNow!.week, line: now })
        const total = lines.reduce((sum, x) => sum + scoreStats(x.line, league.scoring_settings), 0)
        hit = lines.length ? { avg: total / lines.length, games: lines.length, last: Math.max(...lines.map((x) => x.week)) } : null
        cache.set(id, hit)
      }
      return hit
    }
    // Started over when a game goes final, not on every tick of a game in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, league.scoring_settings, finals, ready])

  return {
    board: shown && scorer ? { projections: shown, scorer, actual, lazer, lab } : null,
    error,
    gap,
    retry: () => {
      setError(null)
      setAttempt((a) => a + 1)
      return gap ? retry() : Promise.resolve()
    },
  }
}

/** How long anyone hurt has been out: the last week each player played, and the weeks each team played. */
export interface Absences {
  last: Map<string, number>
  teamWeeks: Map<string, Set<number>>
}

/** The last week each player played in a season-to-date stat map. */
export function lastWeeks(stats: Map<string, Record<number, Record<string, number>>>): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, byWeek] of stats) out.set(id, Math.max(...Object.keys(byWeek).map(Number)))
  return out
}

/** Absences for the weeks before `week`, from the (cached) season stat rows. */
export async function getAbsences(season: string, week: number): Promise<Absences> {
  const weeks = range(1, week - 1)
  const [stats, teamWeeks] = await Promise.all([getWeekStats(season, weeks), getTeamWeeks(season, weeks)])
  return { last: lastWeeks(stats), teamWeeks }
}

/** Straight games his team has played without him through `week` (undefined until the stats are in). */
export function missedOf(absences: Absences | null, players: Map<string, Player>, week: number) {
  return (id: string) => {
    if (!absences) return undefined
    const p = players.get(id)
    // A tag left over from his last game: this week's hasn't been missed yet.
    return missedGames(absences.last.get(id) ?? null, p?.team ? absences.teamWeeks.get(p.team) : undefined, p?.week?.carried ? week - 1 : week)
  }
}

/** The odds of a return, for Sleeper's numbers. LAZER's have them already, so they're never counted twice. */
export const withOdds = (scorer: Scorer, lab: boolean, ...rest: [players: Map<string, Player>, week: number, absences: Absences | null, live: LiveWeek | null | undefined]): Scorer =>
  lab ? scorer : availabilityOn(scorer, ...rest)

/** Later weeks scaled for who's hurt now (see availability.ts). */
export function availabilityOn(
  scorer: Scorer,
  players: Map<string, Player>,
  week: number,
  absences: Absences | null,
  live: LiveWeek | null | undefined,
): Scorer {
  return withAvailability(scorer, {
    players,
    week,
    missed: missedOf(absences, players, week),
    playedNow: (id) => (live?.stats.get(id)?.gp ?? 0) > 0,
  })
}

/**
 * How long anyone hurt has been out, for the weeks before `week`. Null until loaded, and when it
 * can't be: not knowing isn't the same as nobody having played. A new `refresh` tries again.
 */
export function useAbsences(season: string, week: number, refresh = 0): Absences | null {
  const [out, setOut] = useState<{ season: string; week: number; absences: Absences } | null>(null)
  const have = out?.season === season && out.week === week
  useEffect(() => {
    if (have) return
    let on = true
    getAbsences(season, week).then(
      (absences) => on && setOut({ season, week, absences }),
      () => undefined,
    )
    return () => {
      on = false
    }
  }, [season, week, refresh, have])
  return have ? out.absences : null
}
