import { useEffect, useMemo, useRef, useState } from 'react'
import { buildBlendCtx, type BlendCtx } from './blend'
import { loadBlendFeeds } from './market'
import { missedGames, withAvailability } from './availability'
import type { LiveWeek } from './live'
import { makeScorer, scoreStats, withLive, type ProjectionMode, type Scorer } from './scoring'
import { getTeamWeeks, getWeekProjections, getWeekStats, startsDefenders } from './sleeper'
import type { League, Player, PlayerProjections } from './types'

export interface BlendState {
  ctx: BlendCtx | null
  error: string | null
  retry: () => void
}

/**
 * Market feeds for Lineup Lab projections: one quiet retry on failure, then a visible error
 * with a Retry button. When `refresh` changes the feeds are fetched again in the background
 * and swapped in once they arrive, so the numbers on screen never blank. Loaded in Sleeper mode too, where they only
 * put the betting lines on a player's card.
 */
export function useBlend(players: Map<string, Player>, refresh = 0): BlendState {
  const [blend, setBlend] = useState<{ ctx: BlendCtx | null; error: string | null }>({ ctx: null, error: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (blend.ctx || blend.error) return
    let live = true
    let timer = 0
    loadBlendFeeds()
      .then(([market, dvp]) => buildBlendCtx(market, dvp, players))
      .then(
        (ctx) => live && setBlend({ ctx, error: null }),
        (e: Error) => {
          if (!live) return
          if (attempt === 0) timer = window.setTimeout(() => setAttempt(1), 3000)
          else setBlend({ ctx: null, error: e.message || 'unknown error' })
        },
      )
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [blend.ctx, blend.error, attempt, players])

  const have = !!blend.ctx
  useEffect(() => {
    if (!have || refresh === 0) return
    let live = true
    loadBlendFeeds()
      .then(([market, dvp]) => buildBlendCtx(market, dvp, players))
      .then(
        (ctx) => live && setBlend({ ctx, error: null }),
        () => undefined, // the copy on screen stands
      )
    return () => {
      live = false
    }
    // `players` changes with an injury update, which the model reads directly; the matching here doesn't depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, have])

  return {
    ...blend,
    retry: () => {
      setBlend({ ctx: null, error: null })
      setAttempt((a) => a + 1)
    },
  }
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)

export interface LeagueBoard {
  /** Every player's projections for `weeks`. */
  projections: Map<string, PlayerProjections>
  scorer: Scorer
  /** What each player has averaged in the games he's played this season (league scoring, finished games of the current week included), and the last week he played. */
  actual: (id: string) => { avg: number; games: number; last: number } | null
  blend: BlendState
  /** Lineup Lab numbers are in use (asked for, and the market data arrived). */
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
): { board: LeagueBoard | null; error: string | null; retry: () => void } {
  const [projections, setProjections] = useState<Map<string, PlayerProjections> | null>(null)
  const [stats, setStats] = useState<Map<string, Record<number, Record<string, number>>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const blend = useBlend(players, refresh)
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

  const lab = mode === 'lab' && !!blend.ctx
  // The projection model is rebuilt only when its inputs change; the live week is a thin layer on top.
  const base = useMemo(
    () => (projections ? makeScorer(projections, league.scoring_settings, lab ? { ctx: blend.ctx!, players, current: from } : null, blend.ctx && { ctx: blend.ctx, players }) : null),
    [projections, league.scoring_settings, lab, blend.ctx, players, from],
  )
  const liveNow = live && live.week === from && live.season === league.season ? live : null
  // How long anyone hurt has been out (games, not weeks: byes don't count).
  const absences = useAbsences(league.season, from, refresh)
  const scorer = useMemo(
    () => (base ? availabilityOn(withLive(base, liveNow, players, league.scoring_settings), players, from, absences, liveNow) : null),
    [base, liveNow, players, league.scoring_settings, from, absences],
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

  // Hold the page until Lineup Lab's numbers are in (or have failed), so it doesn't
  // render Sleeper's ranks and then reshuffle a second later.
  const waiting = mode === 'lab' && !blend.ctx && !blend.error
  return {
    board: projections && scorer && !waiting ? { projections, scorer, actual, blend, lab } : null,
    error,
    retry: () => {
      setError(null)
      setAttempt((a) => a + 1)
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
