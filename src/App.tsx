import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LogoMark, Wordmark } from './components/LogoMark'
import { UpdateNote } from './components/UpdateNote'
import { TabBar, type Tab } from './components/TabBar'
import { InstallButton, InstallSheet, useInstall } from './components/InstallApp'
import { Guide } from './components/Guide'
import { Lab, type LabState } from './components/Lab'
import { LeagueSheet } from './components/LeagueSheet'
import { Matchup } from './components/Matchup'
import { MyTeam } from './components/MyTeam'
import { NotStarted } from './components/NotStarted'
import { Players } from './components/Players'
import { Rankings } from './components/Rankings'
import { SeasonOver } from './components/SeasonOver'
import { Setup } from './components/Setup'
import { SignIn } from './components/SignIn'
import { Tour } from './components/Tour'
import { TradeHistory } from './components/TradeHistory'
import { WhichTeam } from './components/WhichTeam'
import { Dots, solid, Spinner, TeamAvatar } from './components/ui'
import { forgetAccount, lastLeague, leaguesOf, readAccount, rememberLeague, saveAccount, updateAccount, type Account } from './lib/account'
import { asReplayed, buildDemo, DEMO_ID } from './lib/demo'
import { labFromLink, plainError } from './lib/links'
import { gameLabel, useLive, type LiveWeek } from './lib/live'
import { withLineups } from './lib/liveMatchup'
import type { SharedPickups } from './lib/trade'
import { buildTeams, getLeague, getLeagueUsers, getMatchupRows, getPlayers, getRosters, getState, getUser, getWeekProjections, leagueAvatar, NoProjections, olderPlayers, preloadAdvice, scoringLabel, startsDefenders } from './lib/sleeper'
import { withCurrentInjuries } from './lib/reports'
import type { ProjectionMode } from './lib/scoring'
import { markTourSeen, tourSeen } from './lib/tour'
import { onTabChange, VERSION } from './lib/update'
import { beforeSeason, choppedWeek, finalWeek, isChopped, playoffWeeks, seasonOver, undrafted, weekFor } from './lib/season'
import type { League, LeagueUser, MatchupRow, NflState, Player, Team } from './lib/types'

interface Loaded {
  league: League
  users: LeagueUser[]
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  /** Your roster, from your Sleeper username or your own answer, never from a link. Null until you say. */
  mine: number | null
  /** The season hasn't kicked off and Sleeper has no projections for it yet. */
  noProjections: boolean
  initial: LabState
}

type View = 'team' | 'matchup' | 'trade' | 'players' | 'power' | 'history'
/** `short` is the label on a phone, where six tabs share the width. */
const VIEWS: Tab<View>[] = [
  { id: 'team', label: 'My team', short: 'Team', icon: 'lineup' },
  { id: 'matchup', label: 'Matchup', icon: 'matchup' },
  { id: 'trade', label: 'Trade lab', short: 'Trade', icon: 'trade' },
  { id: 'players', label: 'Player rankings', short: 'Players', icon: 'player' },
  { id: 'power', label: 'Power rankings', short: 'Power', icon: 'power' },
  { id: 'history', label: 'Trade history', short: 'History', icon: 'history' },
]

/** Lineup Lab projections unless Sleeper's were chosen. (A new key: the old one recorded Sleeper as everyone's default.) */
const MODE_KEY = 'projMode:v2'
/** Your answer to "Which team is yours?" in a league. */
const mineKey = (leagueId: string) => `myTeam:${leagueId}`

function readParams() {
  const q = new URLSearchParams(location.search)
  const list = (k: string) => (q.get(k) ?? '').split(',').filter(Boolean)
  const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined)
  return {
    league: q.get('league'),
    // Links from before My team existed have no view and carry a trade: they open the lab.
    view: (VIEWS.find((v) => v.id === q.get('view'))?.id ?? (q.get('send') || q.get('recv') ? 'trade' : 'team')) as View,
    me: num('me'),
    vs: num('vs'),
    send: list('send'),
    recv: list('recv'),
    from: num('from'),
    to: num('to'),
    // 'blend' is the pre-rename value; old shared links keep working
    mode: (['lab', 'blend'].includes(q.get('proj') ?? '') ? 'lab' : q.get('proj') === 'sleeper' ? 'sleeper' : null) as ProjectionMode | null,
  }
}

export default function App() {
  const [state, setState] = useState<NflState | null>(null)
  // Your pickups as My team worked them out, shown again on the Players tab.
  const [myPickups, setMyPickups] = useState<SharedPickups | null>(null)
  // Kept as is unless the list really changed, so a fresh but identical copy doesn't re-render the app.
  const shareMyPickups = useCallback(
    (next: SharedPickups) => setMyPickups((cur) => (cur && JSON.stringify(cur) === JSON.stringify(next) ? cur : next)),
    [],
  )
  /** Your Sleeper profile, once you've signed in. */
  const [account, setAccount] = useState(readAccount)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // `pick` marks the address "/" as the picker you asked for, so a refresh there stays there.
  const [leagueParam, setLeagueParam] = useState(() => readParams().league ?? (history.state?.pick ? null : lastLeague()))
  const [sheet, setSheet] = useState<'install' | 'leagues' | 'guide' | 'tour' | null>(null)
  const closeSheet = () => setSheet(null)
  const [view, setView] = useState<View>(() => readParams().view)
  const [visited, setVisited] = useState<Set<View>>(() => new Set<View>([readParams().view]))
  const [mode, setMode] = useState<ProjectionMode>('lab')
  /** Counts up when the slow feeds should be fetched again. */
  const [refresh, setRefresh] = useState(0)
  const labState = useRef<LabState | null>(null)
  const install = useInstall()

  const loadState = () => getState().then(setState, (e) => setError(plainError(e)))
  /** Sleeper's week again: it moves on while the app sits open. A failed look keeps the one we have. */
  const recheckState = useCallback(
    () =>
      getState().then(
        (next) => setState((cur) => (cur && cur.week === next.week && cur.season === next.season && cur.season_type === next.season_type ? cur : next)),
        () => undefined,
      ),
    [],
  )
  useEffect(() => {
    void loadState()
  }, [])

  // Only the newest open counts: Back or Switch can leave one still loading.
  const opening = useRef(0)
  const accountId = account?.id ?? null
  const open = useCallback(
    async (leagueId: string) => {
      if (!state) return
      const turn = ++opening.current
      setLoading('Loading league…')
      setError(null)
      try {
        const params = readParams()
        // The reports are worth a short wait, not a long one: the first beat below picks up a slow answer.
        const withReports = (all: Map<string, Player>) =>
          Promise.race([
            withCurrentInjuries(all, state.season, weekFor(state, state.season)),
            new Promise<typeof all>((done) => setTimeout(() => done(all), 6_000)),
          ])
        const older = olderPlayers()
        const [{ league, users, rosters, meId }, known] = await Promise.all([
          leagueId === DEMO_ID
            ? buildDemo(state.season, state.season_type === 'regular' ? weekFor(state, state.season) : null)
            : Promise.all([getLeague(leagueId), getRosters(leagueId), getLeagueUsers(leagueId)]).then(
                ([league, rosters, users]) => ({ league, rosters, users, meId: accountId }),
              ),
          (older ? Promise.resolve(older) : getPlayers()).then(withReports),
        ])
        // Someone on a roster is newer than the stored list: he'd be missing, so wait for the new one.
        const missing = !!older && rosters.some((r) => r.players?.some((id) => !older.has(id)))
        const today = missing ? await getPlayers().then(withReports) : known
        // The offseason demo is a past week: everyone as he was then, today's injuries left out.
        const asOf = (all: Map<string, Player>) => (league.replay ? asReplayed(all, league.season, league.replay) : Promise.resolve(all))
        const players = await asOf(today)
        const teams = buildTeams(rosters, users)
        if (teams.length < 2) throw new Error('This league needs at least two rosters.')
        if (turn !== opening.current) return
        const said = Number(safeGet(mineKey(leagueId)))
        const mine = (teams.find((t) => meId && t.ownerIds.includes(meId)) ?? teams.find((t) => t.rosterId === said))?.rosterId ?? null
        const currentWeek = league.replay ?? weekFor(state, league.season)
        // Once the season is on, a week without projections is an error the tabs show themselves.
        const noProjections =
          beforeSeason(league, state) &&
          (await getWeekProjections(league.season, [currentWeek, playoffWeeks(league.settings).end]).then(
            () => false,
            (e) => e instanceof NoProjections,
          ))
        if (turn !== opening.current) return
        const initial = labFromLink(params, teams, mine ?? teams[0].rosterId, currentWeek)
        labState.current = initial
        setMode(params.mode ?? (safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'))
        setLoaded({ league, users, teams, players, currentWeek, mine, noProjections, initial })
        if (mine !== null) rememberLeague(leagueId)
        // Opened on an older list: today's is fetched once the advice has its downloads, and takes its place.
        // The slow feeds are matched to players by name, so they go again with it.
        if (older && !missing)
          void preloadAdvice(league, currentWeek)
            .then(getPlayers)
            .then((all) => withCurrentInjuries(all, state.season, weekFor(state, state.season)))
            .then(asOf)
            .then((next) => {
              if (turn !== opening.current) return
              setLoaded((cur) => cur && { ...cur, players: next })
              setRefresh((r) => r + 1)
            })
      } catch (e) {
        // The address stays as it was, so Retry (or a refresh) still has the league and the trade.
        if (turn === opening.current) setError(plainError(e))
      } finally {
        if (turn === opening.current) setLoading(null)
      }
    },
    [state, accountId],
  )

  useEffect(() => {
    if (state && leagueParam && !loaded && !error) void open(leagueParam)
  }, [state, open, leagueParam, loaded, error])

  // ── your leagues ──────────────────────────────────────────────────────────
  const [mine, setMine] = useState<{ of: string; list: League[] } | null>(null)
  const [mineError, setMineError] = useState<string | null>(null)
  const [mineTurn, setMineTurn] = useState(0)
  const leagues = mine && mine.of === accountId ? mine.list : null
  useEffect(() => {
    if (!state || !accountId) return
    let on = true
    setMineError(null)
    leaguesOf(accountId, state).then(
      (list) => on && setMine((cur) => (cur?.of === accountId && JSON.stringify(cur.list) === JSON.stringify(list) ? cur : { of: accountId, list })),
      (e) => on && setMineError(plainError(e)),
    )
    return () => {
      on = false
    }
  }, [state, accountId, mineTurn])
  const refreshLeagues = () => setMineTurn((t) => t + 1)
  const recheckLeagues = useCallback(() => recheckState().then(() => setMineTurn((t) => t + 1)), [recheckState])

  // The name or picture may have changed in Sleeper since you signed in.
  useEffect(() => {
    if (!accountId) return
    getUser(accountId).then(
      (u) =>
        setAccount((cur) => {
          if (!cur || cur.id !== u.user_id || (cur.name === u.display_name && cur.avatar === u.avatar)) return cur
          const next: Account = { ...cur, name: u.display_name || cur.name, avatar: u.avatar }
          updateAccount(next)
          return next
        }),
      () => undefined,
    )
  }, [accountId])

  const retry = () => {
    setError(null)
    if (!state) void loadState()
    // Not loaded yet: clearing the error is enough, the effect above opens it again.
    else if (loaded) void open(loaded.league.league_id)
  }

  // ── keeping it current ────────────────────────────────────────────────────
  // Four beats while a league is open: the week in progress (scores and game clocks,
  // every 30 seconds with a game on), the rosters and lineups set in Sleeper (every
  // minute with a game on, otherwise every five), who's hurt (Sleeper's tags and the
  // practice reports) every three, and the slow feeds (projections, sportsbook lines,
  // the NFL week itself) every five.
  const leagueId = loaded?.league.league_id ?? null
  const chopped = !!loaded && isChopped(loaded.league)
  // A chopped league's rankings and advice are about the teams still in it.
  const stillIn = useMemo(() => (chopped ? loaded!.teams.filter((t) => !t.eliminated) : (loaded?.teams ?? [])), [chopped, loaded])
  const over = !!loaded && !!state && (seasonOver(loaded.league, state) || (chopped && stillIn.length < 2))
  const me = loaded?.teams.find((t) => t.rosterId === loaded.mine)
  /** Your team was chopped: the league plays on without it. */
  const out = !over && !!loaded && !!me && choppedWeek(loaded.league, me) !== null
  /** Nothing to advise on yet, and why. */
  const waiting = !loaded || over || out ? null : undrafted(loaded.league, loaded.teams) ? 'draft' : loaded.noProjections ? 'projections' : null
  const standIn = waiting && (loaded!.noProjections || (view !== 'players' && view !== 'history'))
  // While you find your team, the downloads its advice needs are already coming.
  const asking = loaded && loaded.mine === null && !over && !waiting ? loaded.league : null
  useEffect(() => {
    if (asking) void preloadAdvice(asking, loaded!.currentWeek)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking])
  const liveSeason = loaded && state && !over && loaded.league.season === state.season && state.season_type === 'regular' ? state.season : null
  const live = useLive(liveSeason, loaded?.currentWeek ?? 1, !!loaded && startsDefenders(loaded.league))
  const anyLive = live?.anyLive ?? false

  // Who's locked in which slot, for the trade lab and Power rankings: the week's own lineups, read again at each
  // kickoff. My team and Matchup keep their own copy fresher.
  const kickedOff = live ? [...live.games.values()].filter((g) => g.state !== 'pre').length : 0
  const [weekRows, setWeekRows] = useState<{ key: string; rows: MatchupRow[] } | null>(null)
  const rowsKey = `${leagueId}:${loaded?.currentWeek}`
  useEffect(() => {
    if (!kickedOff || !leagueId || !loaded) return
    let on = true
    getMatchupRows(leagueId, loaded.currentWeek).then(
      (rows) => on && setWeekRows({ key: rowsKey, rows }),
      () => undefined,
    )
    return () => {
      on = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, kickedOff, refresh])
  const asSet = useMemo(() => withLineups(stillIn, weekRows?.key === rowsKey ? weekRows.rows : null), [stillIn, weekRows, rowsKey])

  useEffect(() => {
    if (!leagueId) return
    let last = Date.now()
    const due = () => {
      if (document.hidden || Date.now() - last < SLOW_BEAT) return
      last = Date.now()
      setRefresh((r) => r + 1)
    }
    const timer = window.setInterval(due, 60_000)
    document.addEventListener('visibilitychange', due)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', due)
    }
  }, [leagueId])

  useEffect(() => {
    if (!leagueId || leagueId === DEMO_ID) return
    let on = true
    let last = Date.now()
    const every = anyLive ? 60_000 : 5 * 60_000
    const pull = async () => {
      if (document.hidden || Date.now() - last < every - 5_000) return
      last = Date.now()
      try {
        const rosters = await getRosters(leagueId)
        if (!on) return
        setLoaded((cur) => {
          if (!cur || cur.league.league_id !== leagueId) return cur
          const teams = buildTeams(rosters, cur.users)
          // Same rosters, same object: nothing downstream recomputes.
          return JSON.stringify(teams) === JSON.stringify(cur.teams) ? cur : { ...cur, teams }
        })
      } catch {
        // Next beat.
      }
    }
    const timer = window.setInterval(pull, every)
    document.addEventListener('visibilitychange', pull)
    return () => {
      on = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', pull)
    }
  }, [leagueId, anyLive])

  const weekNow = loaded?.currentWeek
  const playersRef = useRef<Map<string, Player> | null>(null)
  useEffect(() => {
    playersRef.current = loaded?.players ?? null
  }, [loaded])
  useEffect(() => {
    if (!leagueId || !liveSeason || !weekNow) return
    let on = true
    let last = 0
    const pull = async () => {
      const players = playersRef.current
      if (!players || document.hidden || Date.now() - last < INJURY_BEAT - 5_000) return
      last = Date.now()
      const next = await withCurrentInjuries(players, liveSeason, weekNow)
      if (on && next !== players) setLoaded((cur) => (cur && cur.players === players ? { ...cur, players: next } : cur))
    }
    void pull()
    const timer = window.setInterval(pull, 60_000)
    document.addEventListener('visibilitychange', pull)
    return () => {
      on = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', pull)
    }
  }, [leagueId, liveSeason, weekNow])

  useEffect(() => {
    if (!refresh || !liveSeason || !weekNow) return
    let on = true
    void recheckState()
    // The league itself: Sleeper marks a week as scored (records and points for updated) before it moves to the next one.
    if (leagueId && leagueId !== DEMO_ID)
      getLeague(leagueId).then(
        (league) =>
          on &&
          setLoaded((cur) =>
            cur && cur.league.league_id === league.league_id && (cur.league.status !== league.status || JSON.stringify(cur.league.settings) !== JSON.stringify(league.settings)) ? { ...cur, league } : cur,
          ),
        () => undefined,
      )
    return () => {
      on = false
    }
    // Runs on the slow beat only; the values it reads are whatever is current then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])

  // The NFL week turned over with the app open: load the league again on the new week.
  const rolled = useRef<NflState | null>(null)
  useEffect(() => {
    if (!state || !loaded || loading) return
    if (loaded.league.replay || weekFor(state, loaded.league.season) === loaded.currentWeek) return
    // Once per turnover: a reload that fails must not be retried in a loop.
    if (rolled.current === state) return
    rolled.current = state
    const q = new URLSearchParams(location.search)
    q.delete('from')
    q.delete('to')
    history.replaceState(null, '', `${location.pathname}?${q}`)
    void open(loaded.league.league_id)
  }, [state, loaded, loading, open])

  // The URL always carries the league, the view and the trade in progress, so a refresh or a shared link lands in the same place.
  const writeUrl = useCallback(
    (s: LabState, v: View, m: ProjectionMode) => {
      if (!loaded || loaded.mine === null) return
      const q = new URLSearchParams({ league: loaded.league.league_id, me: String(s.me), vs: String(s.partner) })
      if (v !== 'team') q.set('view', v)
      if (s.send.length) q.set('send', s.send.join(','))
      if (s.receive.length) q.set('recv', s.receive.join(','))
      q.set('from', String(s.horizon.start))
      q.set('to', String(s.horizon.end))
      q.set('proj', m)
      history.replaceState(history.state, '', `${location.pathname}?${q}`)
    },
    [loaded],
  )

  useEffect(() => {
    if (loaded) writeUrl(labState.current ?? loaded.initial, view, mode)
  }, [loaded, view, mode, writeUrl])

  // After the address has the new tab in it, so a reload lands there.
  const lastView = useRef(view)
  useEffect(() => {
    if (lastView.current === view) return
    lastView.current = view
    onTabChange()
  }, [view])

  const syncUrl = useCallback(
    (s: LabState) => {
      labState.current = s
      writeUrl(s, view, mode)
    },
    [writeUrl, view, mode],
  )

  const turnTo = (v: View) => {
    setView(v)
    setVisited((prev) => (prev.has(v) ? prev : new Set(prev).add(v)))
  }
  /** Each tab is its own history entry, so Back returns to the one before. */
  const show = (v: View) => {
    if (v === view) return
    history.pushState(null, '')
    turnTo(v)
  }

  /** Put down the league on screen, for the picker (null) or another one. */
  const goTo = (leagueId: string | null, v: View = 'team') => {
    opening.current++
    setLoading(null)
    setError(null)
    setLoaded(null)
    setView(v)
    setVisited(new Set<View>([v]))
    labState.current = null
    setLeagueParam(leagueId)
  }
  const leave = () => {
    history.pushState({ pick: true }, '', location.pathname)
    goTo(null)
  }
  const pick = (leagueId: string, v: View = 'team') => {
    // Opened from the picker, a league that isn't yours asks again, in case the last answer was wrong.
    safeSet(mineKey(leagueId), null)
    history.pushState(null, '', `${location.pathname}?league=${leagueId}${v === 'team' ? '' : `&view=${v}`}`)
    goTo(leagueId, v)
  }
  /** Signing in with one league goes straight into it. */
  const justSignedIn = useRef(false)
  const signIn = (a: Account, keep: boolean) => {
    saveAccount(a, keep)
    justSignedIn.current = true
    setAccount(a)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    if (!leagues || !justSignedIn.current) return
    justSignedIn.current = false
    if (!leagueParam && leagues.length === 1) pick(leagues[0].league_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagues])
  const signOut = () => {
    forgetAccount()
    setAccount(null)
    setMine(null)
    setSheet(null)
    leave()
    window.scrollTo(0, 0)
  }

  const onPop = useRef(() => {})
  useEffect(() => {
    onPop.current = () => {
      const to = readParams()
      if (to.league !== leagueParam) return goTo(to.league, to.view)
      turnTo(to.view)
      // The trade may have changed since that entry was written.
      if (loaded) writeUrl(labState.current ?? loaded.initial, to.view, mode)
    }
  })
  useEffect(() => {
    const pop = () => onPop.current()
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  const claim = (rosterId: number) => {
    if (!loaded) return
    const { league, teams, currentWeek } = loaded
    safeSet(mineKey(league.league_id), String(rosterId))
    rememberLeague(league.league_id)
    const initial = labFromLink(readParams(), teams, rosterId, currentWeek)
    labState.current = initial
    setLoaded({ ...loaded, mine: rosterId, initial })
  }

  // Saved only when you choose it: a link's projections are for that visit.
  const chooseMode = (m: ProjectionMode) => {
    setMode(m)
    safeSet(MODE_KEY, m)
  }

  // The first league you open comes with a look around. Not when a link brought you to a trade, or to someone else's league.
  const canTour = !!loaded && loaded.mine !== null && !over && !out && !waiting
  const demo = loaded?.league.league_id === DEMO_ID
  useEffect(() => {
    if (!canTour || !(account || demo) || tourSeen() || labState.current?.send.length || labState.current?.receive.length) return
    setSheet((cur) => cur ?? 'tour')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canTour, leagueId])
  const endTour = () => {
    markTourSeen()
    setSheet(null)
    window.scrollTo(0, 0)
  }

  return (
    <div className="min-h-screen">
      <header className="safe-top sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex min-h-14 max-w-6xl items-center gap-3 px-4 py-2">
          <button type="button" onClick={leave} className="flex shrink-0 items-center gap-2.5" aria-label="Lineup Lab home">
            <Logo />
            <Wordmark className={`h-[18px] w-auto ${loaded ? 'hidden sm:block' : ''}`} />
          </button>
          {!install.installed && (
            <div className={loaded ? 'order-last hidden sm:block' : account ? 'ml-auto hidden sm:block' : 'ml-auto'}>
              <InstallButton onClick={() => setSheet('install')} />
            </div>
          )}
          {loaded && (
            <button
              type="button"
              data-tour="league"
              onClick={() => setSheet('leagues')}
              aria-haspopup="dialog"
              className="ml-auto flex min-h-11 min-w-0 items-center gap-2.5 rounded-2xl bg-panel-2 py-1.5 pr-3 pl-2 text-left transition hover:bg-panel-3"
            >
              <TeamAvatar key={loaded.league.league_id} url={leagueAvatar(loaded.league.avatar)} name={loaded.league.name} size={28} />
              <span className="min-w-0 leading-tight">
                <span className="block break-words text-[13px] font-semibold">{loaded.league.name}</span>
                <Dots className="text-[11px] text-muted">
                  {chopped && !over ? `${stillIn.length} of ${loaded.teams.length} teams left` : <span className="max-sm:hidden">{loaded.teams.length} teams</span>}
                  {scoringLabel(loaded.league.scoring_settings)}
                  {over ? `${loaded.league.season}, finished` : waiting ? `${loaded.league.season}, not started` : loaded.league.replay ? `Week ${loaded.currentWeek} of ${loaded.league.season}, replayed` : `Week ${loaded.currentWeek}`}
                  <LiveNote live={live} />
                </Dots>
              </span>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Switch leagues" className="shrink-0 text-muted">
                <path d="M2.5 4.5L6 8l3.5-3.5" />
              </svg>
            </button>
          )}
          {(loaded || account) && (
            <button
              type="button"
              onClick={() => setSheet('guide')}
              aria-label="How it works"
              className={`flex size-10 shrink-0 items-center justify-center rounded-full bg-panel-2 text-[15px] font-bold text-muted transition hover:bg-panel-3 hover:text-ink ${loaded ? '' : install.installed ? 'ml-auto' : 'max-sm:ml-auto'}`}
            >
              ?
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 pb-16">
        {loaded && <h1 className="sr-only">{loaded.league.name}</h1>}
        {error && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-down/10 px-4 py-3 text-[13px] text-down ring-1 ring-down/30">
            <span className="mr-auto">{error}</span>
            <button type="button" onClick={retry} className="rounded-full bg-brand px-4 py-1.5 font-semibold text-bg hover:brightness-110">
              Retry
            </button>
            {leagueParam && !loaded && (
              <button type="button" onClick={leave} className="rounded-full bg-panel-3 px-4 py-1.5 font-semibold text-ink hover:bg-line">
                Choose another league
              </button>
            )}
          </div>
        )}
        {error && !loaded ? null : loading || !state || (leagueParam && !loaded) ? (
          <div className="flex justify-center pt-24">
            <Spinner label={loading ?? 'Connecting to Sleeper…'} />
          </div>
        ) : loaded && loaded.mine === null ? (
          <WhichTeam teams={loaded.teams} onPick={claim} />
        ) : loaded && loaded.mine !== null ? (
          <>
            <TabBar tabs={VIEWS} current={view} onPick={show} />
            {/* Views mount on first visit and then stay, so a trade in progress survives a look elsewhere. */}
            {/* The Players tab shows My team's pickups, so My team runs whenever either has been opened. */}
            {(over || out) && view !== 'history' && (
              <SeasonOver
                key={`over:${loaded.league.league_id}`}
                league={loaded.league}
                teams={loaded.teams}
                players={loaded.players}
                meRosterId={loaded.mine}
                over={over}
                userId={accountId}
                onRenewal={(id) => pick(id)}
                view={view}
                refresh={refresh}
              />
            )}
            {standIn && (
              <NotStarted
                league={loaded.league}
                team={me!}
                players={loaded.players}
                why={waiting}
                view={view}
                title={VIEWS.find((v) => v.id === view)!.label}
                onPlayers={loaded.noProjections ? undefined : () => show('players')}
              />
            )}
            {!over && !out && !waiting && (visited.has('team') || visited.has('players')) && (
              <div className={view === 'team' ? '' : 'hidden'}>
                <MyTeam
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={stillIn}
                  everyone={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  mode={mode}
                  onMode={chooseMode}
                  onNavigate={show}
                  active={view === 'team'}
                  onMyPickups={shareMyPickups}
                  live={live}
                  refresh={refresh}
                />
              </div>
            )}
            {!waiting && visited.has('matchup') && (
              <div className={view === 'matchup' ? '' : 'hidden'}>
                <Matchup
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={over ? finalWeek(loaded.league) : loaded.currentWeek}
                  over={over}
                  meRosterId={loaded.mine}
                  mode={mode}
                  onMode={chooseMode}
                  active={view === 'matchup'}
                  live={live}
                  refresh={refresh}
                />
              </div>
            )}
            {!over && !out && !waiting && visited.has('trade') && (
              <div className={view === 'trade' ? '' : 'hidden'}>
                <Lab
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={asSet}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  initial={loaded.initial}
                  mode={mode}
                  onMode={chooseMode}
                  onStateChange={syncUrl}
                  live={live}
                  refresh={refresh}
                />
              </div>
            )}
            {!over && !loaded.noProjections && visited.has('players') && (
              <div className={view === 'players' ? '' : 'hidden'}>
                <Players
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={stillIn}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  mode={mode}
                  onMode={chooseMode}
                  live={live}
                  refresh={refresh}
                  undrafted={waiting === 'draft'}
                  pickups={myPickups && myPickups.leagueId === loaded.league.league_id ? myPickups : null}
                />
              </div>
            )}
            {!over && !waiting && visited.has('power') && (
              <div className={view === 'power' ? '' : 'hidden'}>
                <Rankings
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={asSet}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  active={view === 'power'}
                  live={live}
                  refresh={refresh}
                />
              </div>
            )}
            {!loaded.noProjections && visited.has('history') && (
              <div className={view === 'history' ? '' : 'hidden'}>
                <TradeHistory
                  key={loaded.league.league_id}
                  league={loaded.league}
                  nflSeason={state.season}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  seasonStart={loaded.league.season === state.season ? state.season_start_date : undefined}
                  meRosterId={loaded.mine}
                  live={live}
                  refresh={refresh}
                />
              </div>
            )}
          </>
        ) : (
          account ? (
            <Setup
              key={account.id}
              state={state}
              account={account}
              leagues={leagues}
              error={mineError}
              onRetry={refreshLeagues}
              onRecheck={recheckLeagues}
              mode={safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'}
              onPick={(id) => pick(id)}
              onSignOut={signOut}
              onInstall={install.installed ? undefined : () => setSheet('install')}
            />
          ) : (
            <SignIn onSignIn={signIn} onLeague={(id) => pick(id)} onDemo={() => pick(DEMO_ID)} onGuide={() => setSheet('guide')} />
          )
        )}
      </main>

      <footer className={`mx-auto max-w-6xl px-4 ${loaded && loaded.mine !== null ? 'pb-[calc(env(safe-area-inset-bottom)+6.5rem)] sm:pb-10' : 'pb-[calc(env(safe-area-inset-bottom)+2.5rem)]'} text-[11px] leading-relaxed text-faint`}>
        {!over && !standIn && <>Scored with your league's exact settings.</>} Not affiliated with Sleeper. {VERSION && <span className="whitespace-nowrap">{VERSION}</span>}
        {loaded && !install.installed && (
          <button type="button" onClick={() => setSheet('install')} className="mt-1.5 block py-2.5 text-[12px] font-semibold text-brand sm:hidden">
            Get the app
          </button>
        )}
      </footer>
      <UpdateNote />
      {sheet === 'install' && <InstallSheet onClose={closeSheet} />}
      {sheet === 'guide' && <Guide onClose={closeSheet} onTour={canTour ? () => setSheet('tour') : undefined} />}
      {sheet === 'leagues' && loaded && (
        <LeagueSheet
          account={account}
          current={loaded.league}
          leagues={leagues}
          error={mineError}
          onRetry={refreshLeagues}
          onPick={(id) => {
            closeSheet()
            pick(id, view)
          }}
          onHome={() => {
            closeSheet()
            leave()
          }}
          onSignOut={signOut}
          onClose={closeSheet}
        />
      )}
      {sheet === 'tour' && loaded && (
        <Tour
          league={{ name: loaded.league.name, chopped, bestBall: loaded.league.settings.best_ball === 1 }}
          onView={turnTo}
          onInstall={
            install.installed
              ? undefined
              : () => {
                  markTourSeen()
                  setSheet('install')
                }
          }
          onClose={endTour}
        />
      )}
    </div>
  )
}

/** Projections and sportsbook lines are fetched again this often. */
const SLOW_BEAT = 5 * 60_000
/** Injury tags and practice reports, this often. */
const INJURY_BEAT = 3 * 60_000

/** In the header: the game that's on right now, or that the week's scores are all in. */
function LiveNote({ live }: { live: LiveWeek | null }) {
  if (!live) return null
  const games = [...new Set(live.games.values())]
  const on = games.filter((g) => g.state === 'live')
  if (on.length)
    return (
      <span className="font-semibold text-up" title={`Scores updated ${new Date(live.at).toLocaleTimeString()}`}>
        Live: {on.length === 1 ? [`${on[0].away} ${on[0].awayScore},`, `${on[0].home} ${on[0].homeScore},`, gameLabel(on[0])].map(solid).join(' ') : solid(`${on.length} games`)}
      </span>
    )
  if (games.length && live.finals === games.length) return <span>all games final</span>
  return null
}

function safeGet(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Null forgets the key. */
function safeSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* non-essential */
  }
}

function Logo() {
  return <LogoMark size={34} />
}
