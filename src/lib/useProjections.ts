import { useEffect, useMemo, useState } from 'react'
import { buildBlendCtx, type BlendCtx } from './blend'
import { loadBlendFeeds } from './market'
import { makeScorer, scoreStats, type ProjectionMode, type Scorer } from './scoring'
import { getWeekProjections, getWeekStats } from './sleeper'
import type { League, Player, PlayerProjections } from './types'

export interface BlendState {
  ctx: BlendCtx | null
  error: string | null
  retry: () => void
}

/** Market feeds for Lineup Lab projections: one quiet retry on failure, then a visible error with a Retry button. */
export function useBlend(mode: ProjectionMode, players: Map<string, Player>): BlendState {
  const [blend, setBlend] = useState<{ ctx: BlendCtx | null; error: string | null }>({ ctx: null, error: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (mode !== 'lab' || blend.ctx || blend.error) return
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
  }, [mode, blend.ctx, blend.error, attempt, players])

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
  /** What each player has averaged in the games he's played this season (league scoring), and the last week he played. */
  actual: Map<string, { avg: number; games: number; last: number }>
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
): { board: LeagueBoard | null; error: string | null; retry: () => void } {
  const [projections, setProjections] = useState<Map<string, PlayerProjections> | null>(null)
  const [stats, setStats] = useState<Map<string, Record<number, Record<string, number>>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const blend = useBlend(mode, players)

  useEffect(() => {
    let live = true
    getWeekProjections(league.season, range(from, to)).then(
      (p) => live && setProjections(p),
      (e: Error) => live && setError(e.message || 'Could not load projections'),
    )
    // Season averages are a nice-to-have: the page works without them.
    getWeekStats(league.season, range(1, from - 1)).then(
      (s) => live && setStats(s),
      () => live && setStats(new Map()),
    )
    return () => {
      live = false
    }
  }, [league.season, from, to, attempt])

  const lab = mode === 'lab' && !!blend.ctx
  const scorer = useMemo(
    () => (projections ? makeScorer(projections, league.scoring_settings, lab ? { ctx: blend.ctx!, players } : null) : null),
    [projections, league.scoring_settings, lab, blend.ctx, players],
  )
  const actual = useMemo(() => {
    const out = new Map<string, { avg: number; games: number; last: number }>()
    for (const [id, byWeek] of stats ?? []) {
      const lines = Object.values(byWeek)
      if (!lines.length) continue
      const total = lines.reduce((sum, line) => sum + scoreStats(line, league.scoring_settings), 0)
      out.set(id, { avg: total / lines.length, games: lines.length, last: Math.max(...Object.keys(byWeek).map(Number)) })
    }
    return out
  }, [stats, league.scoring_settings])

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
