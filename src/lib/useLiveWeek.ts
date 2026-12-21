import { useEffect, useMemo, useState } from 'react'
import { roundOfWeek, type Brackets } from './bracket'
import type { LiveWeek } from './live'
import { clocksFrom, getGameClocks, inGameFactor, type GameClock } from './liveMatchup'
import { playoffRounds } from './power'
import { getBrackets, getMatchupRows, getPlayerNews } from './sleeper'
import type { League, MatchupRow } from './types'

const REFRESH_MS = 60_000

export interface LiveMatchups {
  /** This week's matchup rows: pairings, lineups as set right now, points so far. Null until loaded. */
  rows: MatchupRow[] | null
  games: Map<string, GameClock>
  brackets: Brackets | null
  /** Any game this week has kicked off. */
  started: boolean
  anyLive: boolean
  /** The playoff round's weeks when it runs two weeks, else just this one. */
  roundWeeks: number[]
  /** Points each roster scored in the round's earlier week(s), for a two-week round. */
  earlier: Map<number, number>
  /** In-game news for players whose game is on: 0 out for the game, 0.2 doubtful / 0.5 questionable to return. */
  factorOf: (id: string) => number
  updated: number | null
  error: string | null
  refresh: () => void
}

/**
 * Everything live about the week, shared by My team and Matchup: Sleeper's matchup rows,
 * the game clocks, the playoff brackets, the earlier week of a two-week round, and news
 * from games in progress for the starters of the focus teams. While `active` and a game is
 * on, it refreshes every minute.
 */
export function useLiveWeek(
  league: League,
  week: number,
  active: boolean,
  /** The teams worth watching in-game news for, given the week's rows (a team and whoever it plays). */
  focusOf: (rows: MatchupRow[]) => number[],
  teamOf: (id: string) => string | null | undefined,
  /** The app's live week (game clocks, polled every 30 s with a game on), when it covers this week. */
  appLive?: LiveWeek | null,
): LiveMatchups {
  const [rows, setRows] = useState<MatchupRow[] | null>(null)
  const [fetched, setGames] = useState<Map<string, GameClock>>(new Map())
  const shared = appLive && appLive.week === week && appLive.season === league.season ? appLive : null
  const games = useMemo(() => (shared ? clocksFrom(shared) : fetched), [shared, fetched])
  const [brackets, setBrackets] = useState<Brackets | null>(null)
  const [earlier, setEarlier] = useState<Map<number, number>>(new Map())
  const [factors, setFactors] = useState<Map<string, number>>(new Map())
  const [updated, setUpdated] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const round = roundOfWeek(league.settings, week)
  const roundWeeks = useMemo(() => (round > 0 ? (playoffRounds(league.settings)[round - 1] ?? [week]) : [week]), [league.settings, round, week])
  const before = roundWeeks.filter((w) => w < week)

  useEffect(() => {
    let live = true
    Promise.all([
      getMatchupRows(league.league_id, week),
      shared ? Promise.resolve(null) : getGameClocks(league.season, week).catch(() => new Map<string, GameClock>()),
      round > 0 ? getBrackets(league.league_id).catch(() => null) : Promise.resolve(null),
      Promise.all(before.map((w) => getMatchupRows(league.league_id, w).catch(() => []))),
    ]).then(
      ([r, g, b, prev]) => {
        if (!live) return
        setRows(r)
        if (g) setGames(g)
        if (b) setBrackets(b)
        const sum = new Map<number, number>()
        for (const wk of prev) for (const row of wk) sum.set(row.roster_id, (sum.get(row.roster_id) ?? 0) + (row.points ?? 0))
        setEarlier(sum)
        setUpdated(Date.now())
        setError(null)
      },
      (e: Error) => live && setError(e.message || 'Could not load the matchups'),
    )
    return () => {
      live = false
    }
    // `before` is derived from roundWeeks and week.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [league.league_id, league.season, week, round, roundWeeks, tick, !!shared])

  const anyLive = [...games.values()].some((g) => g.state === 'in')
  useEffect(() => {
    if (!active || !anyLive) return
    const id = window.setInterval(() => document.visibilityState === 'visible' && setTick((t) => t + 1), REFRESH_MS)
    const onShow = () => document.visibilityState === 'visible' && setTick((t) => t + 1)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [active, anyLive])

  // News from games in progress, for the focus teams' starters: a player hurt mid-game stops being projected.
  const focus = rows ? focusOf(rows) : []
  const focusKey = focus.join(',')
  useEffect(() => {
    if (!rows || !anyLive) return
    let live = true
    // Only starters whose own game is on: news since its kickoff is about this game.
    const ids = rows
      .filter((r) => focus.includes(r.roster_id))
      .flatMap((r) => (r.starters ?? []).filter((id) => id && id !== '0' && games.get(teamOf(id) ?? '')?.state === 'in'))
    Promise.all(
      ids.map((id) =>
        getPlayerNews(id, 2 * 60_000).then(
          (news) => [id, news] as const,
          () => [id, []] as const,
        ),
      ),
    ).then((all) => {
      if (!live) return
      const out = new Map<string, number>()
      for (const [id, news] of all) {
        const f = inGameFactor(news, games.get(teamOf(id) ?? '')!.kickoff)
        if (f < 1) out.set(id, f)
      }
      setFactors(out)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, games, anyLive, focusKey])

  // One object per change, so a component can depend on it without recomputing every render.
  return useMemo(
    () => ({
      rows,
      games,
      brackets,
      started: [...games.values()].some((g) => g.state !== 'pre'),
      anyLive,
      roundWeeks,
      earlier,
      factorOf: (id: string) => factors.get(id) ?? 1,
      updated,
      error,
      refresh: () => setTick((t) => t + 1),
    }),
    [rows, games, brackets, anyLive, roundWeeks, earlier, factors, updated, error],
  )
}
