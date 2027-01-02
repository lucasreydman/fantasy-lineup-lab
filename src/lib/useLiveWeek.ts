import { useEffect, useMemo, useRef, useState } from 'react'
import { roundOfWeek, type Brackets } from './bracket'
import type { LiveWeek } from './live'
import { clocksFrom, getGameClocks, inGameFactor, type GameClock } from './liveMatchup'
import { playoffRounds } from './power'
import { carryPairs, getMatchupRows, getPlayerNews } from './sleeper'
import { loadBrackets, pairFromBracket } from './settle'
import type { League, MatchupRow } from './types'
import { readDrops } from './waivers'

const MINUTE = 60_000
/** A copy this fresh isn't fetched again just because the tab came back to the front. */
const FRESH = 10_000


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

/** The playoff round's weeks when it runs two weeks, else just this one. */
export const roundWeeksOf = (settings: League['settings'], week: number) => {
  const round = roundOfWeek(settings, week)
  return round > 0 ? (playoffRounds(settings)[round - 1] ?? [week]) : [week]
}

/** Points by roster over a round's earlier week(s). */
export function pointsSoFar(weeks: MatchupRow[][]): Map<number, number> {
  const sum = new Map<number, number>()
  for (const wk of weeks) for (const row of wk) sum.set(row.roster_id, (sum.get(row.roster_id) ?? 0) + (row.points ?? 0))
  return sum
}

/** What in-game news leaves of the projection for the focus teams' starters, for those it takes from (see `factorOf`). */
export async function hurtInGame(
  rows: MatchupRow[], focus: number[], games: Map<string, GameClock>, teamOf: (id: string) => string | null | undefined,
): Promise<Map<string, number>> {
  // Only starters whose own game is on: news since its kickoff is about this game. A defense (its id is the team's) can't be hurt.
  const ids = rows
    .filter((r) => focus.includes(r.roster_id))
    .flatMap((r) => (r.starters ?? []).filter((id) => id && id !== '0' && id !== teamOf(id) && games.get(teamOf(id) ?? '')?.state === 'in'))
  const all = await Promise.all(
    ids.map((id) =>
      getPlayerNews(id, 2 * 60_000).then(
        (news) => [id, news] as const,
        () => [id, []] as const,
      ),
    ),
  )
  const out = new Map<string, number>()
  for (const [id, news] of all) {
    const f = inGameFactor(news, games.get(teamOf(id) ?? '')!.kickoff)
    if (f < 1) out.set(id, f)
  }
  return out
}

/**
 * Everything live about the week, shared by My team and Matchup: Sleeper's matchup rows,
 * the game clocks, the playoff brackets, the earlier week of a two-week round, and news
 * from games in progress for the starters of the focus teams. While `active` it's fetched
 * every minute with a game on and every five otherwise (a lineup can still change), when the
 * tab comes to the front, when a game starts or ends, and once more a minute after one ends,
 * since Sleeper's rows trail the scoreboard. A failed fetch keeps the last good copy and
 * sets `error`.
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
  const [got, setGot] = useState<{ week: number; rows: MatchupRow[] } | null>(null)
  // Another week's copy (the season just rolled over) is no use.
  const rows = got?.week === week ? got.rows : null
  const [fetched, setGames] = useState<Map<string, GameClock>>(new Map())
  const shared = appLive && appLive.week === week && appLive.season === league.season ? appLive : null
  const games = useMemo(() => (shared ? clocksFrom(shared) : fetched), [shared, fetched])
  const [brackets, setBrackets] = useState<Brackets | null>(null)
  const [earlier, setEarlier] = useState<Map<number, number>>(new Map())
  const [factors, setFactors] = useState<Map<string, number>>(new Map())
  const [updated, setUpdated] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const asked = useRef(0)

  const round = roundOfWeek(league.settings, week)
  const roundWeeks = useMemo(() => roundWeeksOf(league.settings, week), [league.settings, week])
  const before = roundWeeks.filter((w) => w < week)

  useEffect(() => {
    let live = true
    asked.current = Date.now()
    Promise.all([
      getMatchupRows(league.league_id, week),
      // A replayed week hasn't kicked off, whatever the scoreboard says.
      shared || league.replay ? Promise.resolve(null) : getGameClocks(league.season, week).catch(() => new Map<string, GameClock>()),
      round > 0 ? loadBrackets(league, week).catch(() => null) : Promise.resolve(null),
      Promise.all(before.map((w) => getMatchupRows(league.league_id, w))),
    ]).then(
      ([r, g, b, prev]) => {
        if (!live) return
        setGot({ week, rows: pairFromBracket(carryPairs(r, prev[prev.length - 1]), b, league.settings, week) })
        if (g) setGames(g)
        if (b) setBrackets(b)
        setEarlier(pointsSoFar(prev))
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
  }, [league.league_id, league.season, league.replay, week, round, roundWeeks, tick, !!shared])

  const anyLive = [...games.values()].some((g) => g.state === 'in')
  const finals = [...games.values()].filter((g) => g.state === 'post').length
  useEffect(() => {
    if (!active) return
    const pull = () => {
      if (document.visibilityState === 'visible' && Date.now() - asked.current >= FRESH) setTick((t) => t + 1)
    }
    pull()
    const after = finals ? window.setTimeout(pull, MINUTE) : 0
    const id = window.setInterval(pull, anyLive ? MINUTE : 5 * MINUTE)
    document.addEventListener('visibilitychange', pull)
    window.addEventListener('focus', pull)
    window.addEventListener('online', pull)
    return () => {
      window.clearTimeout(after)
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', pull)
      window.removeEventListener('focus', pull)
      window.removeEventListener('online', pull)
    }
  }, [active, anyLive, finals])

  // News from games in progress, for the focus teams' starters: a player hurt mid-game stops being projected.
  const focus = rows ? focusOf(rows) : []
  const focusKey = focus.join(',')
  useEffect(() => {
    if (!rows || !anyLive) return
    let live = true
    void hurtInGame(rows, focus, games, teamOf).then((out) => live && setFactors(out))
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

/**
 * When each player was last let go in this league (`recentDrops`), read again with every refresh of the scores
 * (`updated`) but never holding them up. A failed read keeps the last good copy; `failed` is when there's none.
 */
export function useDrops(leagueId: string, week: number, updated: number | null): { dropped: Map<string, number> | null; failed: boolean } {
  const [got, setGot] = useState<{ week: number; dropped: Map<string, number> | null } | null>(null)
  const asked = useRef(0)
  useEffect(() => {
    if (Date.now() - asked.current < FRESH) return
    asked.current = Date.now()
    // A newer read isn't worth dropping this one for, so nothing is cancelled: the page is one league's.
    void readDrops(leagueId, week).then((dropped) => setGot((old) => (dropped || old?.week !== week ? { week, dropped } : old)))
  }, [leagueId, week, updated])
  const now = got?.week === week ? got : null
  return useMemo(() => ({ dropped: now?.dropped ?? null, failed: !!now && !now.dropped }), [now])
}
