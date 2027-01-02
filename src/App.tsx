import { LongTermContext, useLoadLongTerm } from './lib/useLongTerm'
import { memo, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LogoMark, Wordmark } from './components/LogoMark'
import { UpdateNote } from './components/UpdateNote'
import { TabBar, type Tab } from './components/TabBar'
import { InstallButton, InstallSheet, inPhoneBrowser, useInstall } from './components/InstallApp'
import type { LabState } from './components/Lab'
import { FifthSheet, PickedBar } from './components/PlayerPicks'
import type { PlayersTab } from './components/Players'
import { openPicked, pickedNow, setPicks, usePicked } from './lib/picked'
import { ToolContext, type OpenTool } from './lib/tool'
import { Arrive, Loader } from './components/Loader'
import { wait } from './lib/arrive'
import { ArrangeLeagues } from './components/ArrangeLeagues'
import { Sheet } from './components/Sheet'
import { Dots, solid, TeamAvatar } from './components/ui'
import { forgetAccount, lastLeague, leaguesOf, readAccount, readArrangement, readStandings, rememberLeague, saveAccount, saveArrangement, saveStandings, updateAccount, type Account } from './lib/account'
import { DEMO_ID } from './lib/demoId'
import { UNARRANGED, type Arrangement, type Standings } from './lib/arrange'
import { firstState, firstUser, leagueBundle, openingLeague } from './lib/early'
import { lazily, whenIdle } from './lib/lazy'
import { labFromLink, plainError } from './lib/links'
import { gameLabel, useLive, type LiveWeek } from './lib/live'
import { withLineups } from './lib/liveMatchup'
import type { SharedPickups } from './lib/trade'
import { buildTeams, getLeague, getMatchupRows, getPlayers, getRosters, getState, getWeekProjections, leagueAvatar, NoProjections, olderPlayers, preloadAdvice, preloadProjections, leagueLabel, startsDefenders } from './lib/sleeper'
import { useLazer, withLazer } from './lib/lazer'
import { withCurrentInjuries } from './lib/reports'
import { ModeSwitch } from './lib/modeSwitch'
import type { ProjectionMode } from './lib/scoring'
import { markTourSeen, tourSeen } from './lib/tour'
import { onTabChange, VERSION } from './lib/update'
import { framed, page } from './lib/scroller'
import { useMedia } from './lib/useMedia'
import { useStable } from './lib/useStable'
import { beforeSeason, choppedWeek, finalWeek, isChopped, playoffWeeks, seasonOver, undrafted, weekFor } from './lib/season'
import type { League, LeagueUser, MatchupRow, NflState, Player, Roster, Team } from './lib/types'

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

// Each page's code comes on its own: the one you're opening first, the rest once the phone is idle.
const Guide = lazily(() => import('./components/Guide').then((m) => m.Guide))
const Lab = lazily(() => import('./components/Lab').then((m) => memo(m.Lab)))
const Settings = lazily(() => import('./components/Settings').then((m) => m.Settings))
const Colors = lazily(() => import('./components/Colors').then((m) => m.Colors))
const Landing = lazily(() => import('./components/Landing').then((m) => m.Landing))
const LeagueSheet = lazily(() => import('./components/LeagueSheet').then((m) => m.LeagueSheet))
const Matchup = lazily(() => import('./components/Matchup').then((m) => memo(m.Matchup)))
const MyTeam = lazily(() => import('./components/MyTeam').then((m) => memo(m.MyTeam)))
const NotStarted = lazily(() => import('./components/NotStarted').then((m) => m.NotStarted))
const Players = lazily(() => import('./components/Players').then((m) => memo(m.Players)))
const Rankings = lazily(() => import('./components/Rankings').then((m) => memo(m.Rankings)))
const SeasonOver = lazily(() => import('./components/SeasonOver').then((m) => m.SeasonOver))
const Setup = lazily(() => import('./components/Setup').then((m) => m.Setup))
const SignIn = lazily(() => import('./components/SignIn').then((m) => m.SignIn))
const Tour = lazily(() => import('./components/Tour').then((m) => m.Tour))
const TradeHistory = lazily(() => import('./components/TradeHistory').then((m) => memo(m.TradeHistory)))
const WhichTeam = lazily(() => import('./components/WhichTeam').then((m) => m.WhichTeam))
const PAGE: Record<View, { preload: () => void }> = { team: MyTeam, matchup: Matchup, trade: Lab, players: Players, power: Rankings, history: TradeHistory }

/** Lineup Lab projections unless Sleeper's were chosen. (A new key: the old one recorded Sleeper as everyone's default.) */
const MODE_KEY = 'projMode:v2'
/** Your answer to "Which team is yours?" in a league. */
const mineKey = (leagueId: string) => `myTeam:${leagueId}`

/** Set once you've chosen the browser over the app. */
const BROWSER_KEY = 'browser:ok'
const opensOnFront = () => {
  const q = new URLSearchParams(location.search)
  if (!inPhoneBrowser() || q.has('league')) return false
  return q.has('get') || (!safeGet(BROWSER_KEY) && !history.state?.pick)
}

function readParams() {
  const q = new URLSearchParams(location.search)
  const list = (k: string) => (q.get(k) ?? '').split(',').filter(Boolean)
  const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined)
  return {
    league: q.get('league'),
    // Links from before My team existed have no view and carry a trade: they open the lab.
    view: (VIEWS.find((v) => v.id === q.get('view'))?.id ?? (q.get('send') || q.get('recv') ? 'trade' : 'team')) as View,
    /** What the Players tab shows, and who's in its comparison. */
    tab: (['trends', 'compare'].find((t) => t === q.get('tab')) ?? 'ranks') as PlayersTab,
    cmp: list('cmp'),
    me: num('me'),
    vs: num('vs'),
    send: list('send'),
    recv: list('recv'),
    from: num('from'),
    to: num('to'),
  }
}

// Before React has drawn anything: the page this visit opens on.
if (typeof window !== 'undefined') {
  if (openingLeague()) PAGE[readParams().view].preload()
  else if (readAccount()) Setup.preload()
  else SignIn.preload()
}

const NO_TEAMS: Team[] = []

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
  const [loading, setLoading] = useState(false)
  /** What's in so far of the league being opened. */
  const [got, setGot] = useState<Got>(NOTHING)
  const [error, setError] = useState<string | null>(null)
  // `pick` marks the address "/" as the picker you asked for, so a refresh there stays there.
  // The page about the app comes first in a phone's browser, until you've said you'll use it there. Not for a link to a league.
  const [front, setFront] = useState(opensOnFront)
  const [leagueParam, setLeagueParam] = useState(() => (front ? null : openingLeague()))
  const [sheet, setSheet] = useState<'install' | 'leagues' | 'guide' | 'tour' | 'colors' | 'settings' | 'arrange' | null>(null)
  const closeSheet = () => setSheet(null)
  const [view, setView] = useState<View>(() => readParams().view)
  const [visited, setVisited] = useState<Set<View>>(() => new Set<View>([readParams().view]))
  const [tab, setTab] = useState<PlayersTab>(() => readParams().tab)
  const [mode, setMode] = useState<ProjectionMode>(() => (safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'))
  /** Counts up when the slow feeds should be fetched again. */
  const [refresh, setRefresh] = useState(0)
  const labState = useRef<LabState | null>(null)
  const install = useInstall()
  const narrow = useMedia('(width < 640px)')
  const onPhone = install.platform !== 'desktop' && !install.installed
  const landing = !install.installed && !leagueParam && !loaded && (onPhone ? front || (!account && !safeGet(BROWSER_KEY)) : !account)
  /** The browser it is, from now on: into the league you last had open, or the page before it. */
  const useBrowser = () => {
    safeSet(BROWSER_KEY, '1')
    setFront(false)
    const last = lastLeague()
    if (last) return pick(last)
    history.replaceState({ pick: true }, '', location.pathname)
    page().scrollTo(0, 0)
  }

  const loadState = () => firstState().then(setState, (e) => setError(plainError(e)))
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
      setLoading(true)
      setGot(NOTHING)
      const tick = (part: 'league' | 'players' | 'reports') => turn === opening.current && setGot((g) => ({ ...g, [part]: true }))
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
            ? import('./lib/demo').then((demo) => demo.buildDemo(state.season, state.season_type === 'regular' ? weekFor(state, state.season) : null, (weeks, of) => turn === opening.current && setGot((g) => ({ ...g, weeks, of }))))
            : leagueBundle(leagueId).then((all) => {
                // The lineup's own downloads, started while the players are still coming.
                if (!beforeSeason(all.league, state) && !seasonOver(all.league, state)) preloadProjections(all.league, weekFor(state, all.league.season)).catch(() => undefined)
                return { ...all, meId: accountId }
              }),
          (older ? Promise.resolve(older) : getPlayers()).then((all) => {
            tick('players')
            return withReports(all).finally(() => tick('reports'))
          }),
        ].map((p, i) => (i ? p : p.finally(() => tick('league')))) as [Promise<Opened>, Promise<Map<string, Player>>])
        // Someone on a roster is newer than the stored list: he'd be missing, so wait for the new one.
        const missing = !!older && rosters.some((r) => r.players?.some((id) => !older.has(id)))
        const today = missing ? await getPlayers().then(withReports) : known
        // The offseason demo is a past week: everyone as he was then, today's injuries left out.
        const asOf = (all: Map<string, Player>) => (league.replay ? import('./lib/demo').then((demo) => demo.asReplayed(all, league.season, league.replay!)) : Promise.resolve(all))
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
        if (turn === opening.current) setLoading(false)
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
  const [arrangement, setArrangement] = useState(readArrangement)
  const arrange = (a: Arrangement) => {
    setArrangement(a)
    saveArrangement(a)
  }
  const [standings, setStandings] = useState(readStandings)
  const standingsAt = useRef(0)
  /** Whose standings are being read right now. */
  const readingFor = useRef<string | null>(null)
  const keepStandings = useCallback((now: Standings) => {
    standingsAt.current = Date.now()
    // One that couldn't be read this time keeps its last.
    setStandings((cur) => {
      const next = { ...cur, ...now }
      saveStandings(next)
      return next
    })
  }, [])
  // Inside a league: read when the list is opened, or ahead of that for smart order. The picker sends its own.
  const smart = !!arrangement.smart
  const listing = sheet === 'leagues' || sheet === 'arrange'
  const inLeague = !!loaded
  useEffect(() => {
    if (!(smart || listing) || !inLeague || !leagues || !state || !accountId || Date.now() - standingsAt.current < 5 * 60_000) return
    const read = async () => {
      if (readingFor.current === accountId) return
      readingFor.current = accountId
      try {
        const now = await (await import('./lib/standing')).loadStandings(leagues, accountId, state)
        // Not if you've signed out since.
        if (readingFor.current === accountId) keepStandings(now)
      } catch {
        // The list keeps what it had.
      } finally {
        if (readingFor.current === accountId) readingFor.current = null
      }
    }
    const t = window.setTimeout(() => void read(), listing ? 0 : 4000)
    return () => window.clearTimeout(t)
  }, [smart, inLeague, listing, leagues, state, accountId, keepStandings])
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
    firstUser(accountId).then(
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
  // The league is in: how long that took is how long to expect next time.
  useEffect(() => {
    if (leagueId) wait.handedOver()
  }, [leagueId])
  const future = useLoadLongTerm(loaded?.league, loaded?.teams ?? NO_TEAMS, loaded?.players, refresh)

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

  // Who's being compared is kept for each league. An address that names them comes first, so it's read before it's written over.
  const pickedFor = loaded && loaded.mine !== null ? loaded.league.league_id : null
  useEffect(() => {
    const to = readParams()
    openPicked(pickedFor, to.view === 'players' && to.tab === 'compare' && to.league === pickedFor ? to.cmp.filter((id) => loaded?.players.has(id)) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedFor])
  const picked = usePicked()

  // The URL always carries the league, the view and the trade in progress, so a refresh or a shared link lands in the same place.
  const writeUrl = useCallback(
    (s: LabState, v: View, t: PlayersTab) => {
      if (!loaded || loaded.mine === null) return
      const q = new URLSearchParams({ league: loaded.league.league_id, me: String(s.me), vs: String(s.partner) })
      if (v !== 'team') q.set('view', v)
      if (v === 'players' && t !== 'ranks') q.set('tab', t)
      if (v === 'players' && t === 'compare' && pickedNow().ids.length) q.set('cmp', pickedNow().ids.join(','))
      if (s.send.length) q.set('send', s.send.join(','))
      if (s.receive.length) q.set('recv', s.receive.join(','))
      q.set('from', String(s.horizon.start))
      q.set('to', String(s.horizon.end))
      history.replaceState(history.state, '', `${location.pathname}?${q}`)
    },
    [loaded],
  )

  useEffect(() => {
    if (loaded) writeUrl(labState.current ?? loaded.initial, view, tab)
  }, [loaded, view, tab, picked.ids, writeUrl])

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
      writeUrl(s, view, tab)
    },
    [writeUrl, view, tab],
  )

  /** How far down each tab was left. */
  const places = useRef<Partial<Record<View, number>>>({})
  const turnTo = (v: View) => {
    if (v === view) return
    places.current[view] = page().scrollTop
    const at = (x: View) => VIEWS.findIndex((t) => t.id === x)
    document.documentElement.dataset.dir = at(v) > at(view) ? 'next' : 'back'
    PAGE[v].preload()
    // The bar has already moved: a page that takes a moment to draw mustn't hold it up.
    startTransition(() => {
      setView(v)
      setVisited((prev) => (prev.has(v) ? prev : new Set(prev).add(v)))
    })
  }
  useLayoutEffect(() => {
    page().scrollTo(0, places.current[view] ?? 0)
  }, [view])
  /** Each tab is its own history entry, so Back returns to the one before. */
  const show = (v: View) => {
    if (v === view) return
    history.pushState(null, '')
    turnTo(v)
  }
  /** The comparison is a page of its own to the Back button; the other two share one. */
  const showTab = useStable((t: PlayersTab) => {
    if (t === tab) return
    if (t === 'compare' || tab === 'compare') history.pushState(null, '')
    setTab(t)
  })
  const openTool: OpenTool = useStable((ids?: string[]) => {
    if (ids) setPicks(ids)
    if (view === 'players' && tab === 'compare') return page().scrollTo({ top: 0 })
    history.pushState(null, '')
    setTab('compare')
    places.current.players = 0
    if (view === 'players') page().scrollTo(0, 0)
    else turnTo('players')
  })

  /** Put down the league on screen, for the picker (null) or another one. */
  const goTo = (leagueId: string | null, v: View = 'team') => {
    setTab(readParams().tab)
    opening.current++
    places.current = {}
    delete document.documentElement.dataset.dir
    setLoading(false)
    setError(null)
    setLoaded(null)
    setView(v)
    setVisited(new Set<View>([v]))
    labState.current = null
    setLeagueParam(leagueId)
    page().scrollTo(0, 0)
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
    safeSet(BROWSER_KEY, '1')
    setFront(false)
    justSignedIn.current = true
    setAccount(a)
    page().scrollTo(0, 0)
  }
  useEffect(() => {
    if (!leagues || !justSignedIn.current) return
    justSignedIn.current = false
    if (!leagueParam && leagues.length === 1) pick(leagues[0].league_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagues])
  const signOut = () => {
    forgetAccount()
    setArrangement(UNARRANGED)
    setStandings({})
    standingsAt.current = 0
    readingFor.current = null
    setAccount(null)
    setMine(null)
    setSheet(null)
    leave()
    page().scrollTo(0, 0)
  }

  const onPop = useRef(() => {})
  useEffect(() => {
    onPop.current = () => {
      const to = readParams()
      if (to.league !== leagueParam) return goTo(to.league, to.view)
      turnTo(to.view)
      if (to.view === 'players') setTab(to.tab)
      // The trade, or who's being compared, may have changed since that entry was written.
      if (loaded) writeUrl(labState.current ?? loaded.initial, to.view, to.tab)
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

  // Who plays this week, by the same word as the numbers.
  const { lazer } = useLazer(refresh)
  const known = loaded?.players
  const players = useMemo(
    () => (known && lazer && !loaded.league.replay && String(lazer.week.season) === loaded.league.season ? withLazer(known, lazer, loaded.currentWeek) : (known ?? NOBODY)),
    [known, lazer, loaded?.league.replay, loaded?.league.season, loaded?.currentWeek],
  )
  // A replay and a finished season are past weeks, which only Sleeper still has numbers for.
  const shownMode: ProjectionMode = loaded?.league.replay || over ? 'sleeper' : mode

  const chooseMode = useStable((m: ProjectionMode) => {
    setMode(m)
    safeSet(MODE_KEY, m)
  })

  const onNavigate = useStable(show)
  /** The game picked on the Matchup tab, there or from the bracket. */
  const [game, setGame] = useState<{ leagueId: string; key: string } | null>(null)
  const pickGame = useStable((key: string) => setGame(loaded && { leagueId: loaded.league.league_id, key }))
  const openGame = useStable((key: string) => {
    pickGame(key)
    show('matchup')
  })
  const onLab = useStable(syncUrl)

  // With this page up, the code for everywhere else you might go next.
  const settledIn = !!loaded && loaded.mine !== null
  useEffect(() => {
    if (!settledIn) return
    return whenIdle([...VIEWS.map((v) => PAGE[v.id].preload), LeagueSheet.preload, Settings.preload, Colors.preload, Guide.preload, Tour.preload], 2500)
  }, [settledIn])
  useEffect(() => {
    if (account && !settledIn) return whenIdle([MyTeam.preload, WhichTeam.preload, Settings.preload, Colors.preload])
  }, [account, settledIn])

  // The first league you open comes with a look around. Not when a link brought you to a trade, or to someone else's league.
  const canTour = !!loaded && loaded.mine !== null && !over && !out && !waiting
  const demo = loaded?.league.league_id === DEMO_ID
  useEffect(() => {
    if (!canTour || !(account || demo) || tourSeen() || labState.current?.send.length || labState.current?.receive.length || (view === 'players' && tab === 'compare')) return
    // Once there's something to show: over a loading page it would be the first thing anyone saw.
    const timer = window.setInterval(() => {
      if (!document.querySelector('[data-tour="lineup"], [data-tour="trade"], [data-tour="players"], [data-tour="matchup"], [data-tour="power"], [data-tour="history"]')) return
      window.clearInterval(timer)
      setSheet((cur) => cur ?? 'tour')
    }, 300)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canTour, leagueId])
  const endTour = () => {
    markTourSeen()
    setSheet(null)
    page().scrollTo(0, 0)
  }

  const bar = !loading && loaded && state && loaded.mine !== null && !landing ? <TabBar tabs={VIEWS} current={view} onPick={show} /> : null
  // In the installed app the bar stands outside the part that scrolls.
  const barBelow = narrow && framed()
  /** There are players to compare and numbers to do it with. */
  const canCompare = !!loaded && !over && !waiting && !loaded.noProjections

  return (
    // Things slide in from the side: none of it may widen the page.
    <div className="app min-h-screen overflow-x-clip">
      <header className="safe-top sticky top-0 z-30 border-b border-line bg-bg">
        <div className="mx-auto flex min-h-14 max-w-6xl items-center gap-3 px-4 py-2">
          <button type="button" onClick={leave} className="flex shrink-0 items-center gap-2.5" aria-label="Lineup Lab home">
            <Logo />
            <Wordmark className={`h-[18px] w-auto ${loaded ? 'hidden sm:block' : ''}`} />
          </button>
          {!install.installed && !(landing && onPhone) && (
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
                  {leagueLabel(loaded.league)}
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
              onClick={() => setSheet('settings')}
              data-tour="settings"
              aria-label="Settings"
              aria-haspopup="dialog"
              className={`flex size-10 shrink-0 items-center justify-center rounded-full bg-panel-2 text-[15px] font-bold text-muted transition hover:bg-panel-3 hover:text-ink ${loaded ? '' : install.installed ? 'ml-auto' : 'max-sm:ml-auto'}`}
            >
              <Gear />
            </button>
          )}
        </div>
      </header>

      <div className="page">
      <ModeSwitch value={chooseMode}>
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
        {landing ? (
          <Suspense fallback={<Opening />}>
            <Landing onBrowser={useBrowser} onSignIn={signIn} onLeague={(id) => pick(id)} onDemo={() => pick(DEMO_ID)} onGuide={() => setSheet('guide')} />
          </Suspense>
        ) : error && !loaded && (account || leagueParam) ? null : loading || (!state && (account || leagueParam)) || (leagueParam && !loaded) ? (
          <Loader
            id={leagueParam === DEMO_ID ? 'demo' : leagueParam ? 'open' : 'page'}
            then={leagueParam ? view : 'leagues'}
            bones={leagueParam ? 6 : 0}
            steps={[
              { says: ['Connecting to Sleeper…'], done: !!state },
              ...(leagueParam
                ? [
                    leagueParam === DEMO_ID
                      ? {
                          says: [got.of && got.weeks < got.of ? `Loading real stats: week ${got.weeks} of ${got.of}` : got.of ? 'Drafting a demo league…' : 'Making a league from real players…'],
                          done: got.league || (got.of ? (got.weeks / got.of) * 0.9 : 0),
                        }
                      : { says: ["Reading your league's rules and rosters…"], done: got.league },
                    { says: ['Loading every NFL player…', 'The big one: next time today is quicker'], done: got.players },
                    { says: ["Checking who's hurt…", 'Reading the practice reports…'], done: got.reports },
                  ]
                : []),
            ]}
          />
        ) : loaded && loaded.mine === null ? (
          <Suspense fallback={<Opening />}>
            <Arrive>
              <WhichTeam teams={loaded.teams} onPick={claim} />
            </Arrive>
          </Suspense>
        ) : loaded && state && loaded.mine !== null ? (
          <LongTermContext value={future}>
          <ToolContext value={canCompare ? openTool : null}>
            {!barBelow && bar}
            {/* Views mount on first visit and then stay, so a trade in progress survives a look elsewhere. */}
            {/* The Players tab shows My team's pickups, so My team runs whenever either has been opened. */}
            {(over || out) && view !== 'history' && (
              <Pane on>
              <SeasonOver
                key={`over:${loaded.league.league_id}`}
                league={loaded.league}
                teams={loaded.teams}
                players={players}
                meRosterId={loaded.mine}
                over={over}
                userId={accountId}
                onRenewal={(id) => pick(id)}
                view={view}
                nflSeason={state.season}
                noProjections={loaded.noProjections}
                currentWeek={loaded.currentWeek}
                refresh={refresh}
              />
              </Pane>
            )}
            {standIn && (
              <Pane on>
              <Arrive>
              <NotStarted
                league={loaded.league}
                team={me!}
                players={players}
                why={waiting}
                view={view}
                title={VIEWS.find((v) => v.id === view)!.label}
                onPlayers={loaded.noProjections ? undefined : () => show('players')}
              />
              </Arrive>
              </Pane>
            )}
            {!over && !out && !waiting && (visited.has('team') || visited.has('players')) && (
              <Pane on={view === 'team'} id="team">
                <MyTeam
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={stillIn}
                  everyone={loaded.teams}
                  players={players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  mode={shownMode}
                  onNavigate={onNavigate}
                  active={view === 'team'}
                  onMyPickups={shareMyPickups}
                  live={live}
                  refresh={refresh}
                />
              </Pane>
            )}
            {!waiting && visited.has('matchup') && (
              <Pane on={view === 'matchup'} id="matchup">
                <Matchup
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={players}
                  currentWeek={over ? finalWeek(loaded.league) : loaded.currentWeek}
                  over={over}
                  meRosterId={loaded.mine}
                  mode={shownMode}
                  active={view === 'matchup'}
                  pick={game && game.leagueId === loaded.league.league_id ? game.key : null}
                  onPick={pickGame}
                  live={live}
                  refresh={refresh}
                />
              </Pane>
            )}
            {!over && !out && !waiting && visited.has('trade') && (
              <Pane on={view === 'trade'} id="trade">
                <Lab
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={asSet}
                  players={players}
                  currentWeek={loaded.currentWeek}
                  initial={loaded.initial}
                  mode={shownMode}
                  onStateChange={onLab}
                  live={live}
                  refresh={refresh}
                />
              </Pane>
            )}
            {!over && !loaded.noProjections && visited.has('players') && (
              <Pane on={view === 'players'} id="players">
                <Players
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={stillIn}
                  everyone={loaded.teams}
                  nflSeason={state.season}
                  tab={tab}
                  onTab={showTab}
                  active={view === 'players'}
                  players={players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  mode={shownMode}
                  live={live}
                  refresh={refresh}
                  undrafted={waiting === 'draft'}
                  pickups={myPickups && myPickups.leagueId === loaded.league.league_id ? myPickups : null}
                />
              </Pane>
            )}
            {!over && !waiting && visited.has('power') && (
              <Pane on={view === 'power'} id="power">
                <Rankings
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={asSet}
                  players={players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.mine}
                  mode={shownMode}
                  onOpenGame={openGame}
                  active={view === 'power'}
                  live={live}
                  refresh={refresh}
                />
              </Pane>
            )}
            {!loaded.noProjections && visited.has('history') && (
              <Pane on={view === 'history'} id="history">
                <TradeHistory
                  key={loaded.league.league_id}
                  league={loaded.league}
                  nflSeason={state.season}
                  teams={loaded.teams}
                  players={players}
                  currentWeek={loaded.currentWeek}
                  seasonStart={loaded.league.season === state.season ? state.season_start_date : undefined}
                  meRosterId={loaded.mine}
                  live={live}
                  refresh={refresh}
                />
              </Pane>
            )}
            <FifthSheet players={players} />
            {!barBelow && !(view === 'players' && tab === 'compare') && <PickedBar players={players} />}
          </ToolContext>
          </LongTermContext>
        ) : (
          <Suspense fallback={<Opening />}>
          {account && state ? (
            <Setup
              key={account.id}
              state={state}
              account={account}
              leagues={leagues}
              arrangement={arrangement}
              onArrange={arrange}
              standings={standings}
              onStandings={keepStandings}
              error={mineError}
              onRetry={refreshLeagues}
              onRecheck={recheckLeagues}
              mode={safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'}
              onPick={(id) => pick(id)}
              onInstall={install.installed ? undefined : () => setSheet('install')}
            />
          ) : (
            <SignIn
              onSignIn={signIn}
              onLeague={(id) => pick(id)}
              onDemo={() => pick(DEMO_ID)}
              onGuide={() => setSheet('guide')}
              onAbout={
                onPhone
                  ? () => {
                      setFront(true)
                      page().scrollTo(0, 0)
                    }
                  : undefined
              }
            />
          )}
          </Suspense>
        )}
      </main></ModeSwitch>

      <footer className={`mx-auto max-w-6xl px-4 ${loaded && loaded.mine !== null ? 'pb-[calc(var(--bar-h)+2rem+var(--picked-h,0px))] sm:pb-[calc(2.5rem+var(--picked-h,0px))]' : 'pb-[calc(env(safe-area-inset-bottom)+2.5rem)]'} text-[11px] leading-relaxed text-faint`}>
        {!over && !standIn && <>Scored with your league's exact settings.</>} Not affiliated with Sleeper. {VERSION && <span className="whitespace-nowrap">{VERSION}</span>}
        {loaded && !install.installed && (
          <button type="button" onClick={() => setSheet('install')} className="mt-1.5 block py-2.5 text-[12px] font-semibold text-brand sm:hidden">
            Get the app
          </button>
        )}
      </footer>
      </div>
      {barBelow && bar && (
        <ToolContext value={canCompare ? openTool : null}>{!(view === 'players' && tab === 'compare') && <PickedBar players={players} />}</ToolContext>
      )}
      {barBelow && bar}
      <UpdateNote />
      {sheet === 'install' && <InstallSheet onClose={closeSheet} />}
      <Suspense fallback={null}>
      {sheet === 'guide' && <Guide onClose={closeSheet} onTour={canTour ? () => setSheet('tour') : undefined} />}
      {sheet === 'colors' && <Colors onClose={closeSheet} onBack={() => setSheet('settings')} />}
      {sheet === 'settings' && (
        <Settings
          account={account}
          league={loaded?.league}
          team={me}
          mode={loaded ? mode : safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'}
          onMode={chooseMode}
          onColors={() => setSheet('colors')}
          onLeagues={account && leagues && leagues.length > 1 ? () => setSheet('arrange') : undefined}
          smart={arrangement.smart}
          onSmart={(by) => arrange({ ...arrangement, smart: by })}
          onTeam={() => {
            closeSheet()
            page().scrollTo(0, 0)
            setLoaded((cur) => cur && { ...cur, mine: null })
          }}
          onGuide={() => setSheet('guide')}
          onTour={canTour ? () => setSheet('tour') : undefined}
          onInstall={install.installed ? undefined : () => setSheet('install')}
          onSignIn={() => {
            closeSheet()
            leave()
          }}
          onSignOut={signOut}
          version={VERSION}
          onClose={closeSheet}
        />
      )}
      {sheet === 'arrange' && leagues && (
        <Sheet title={arrangement.smart ? 'Pin leagues' : 'Pin or reorder leagues'} onClose={closeSheet} onBack={() => setSheet('settings')}>
          <div className="p-4">
            <ArrangeLeagues leagues={leagues} arrangement={arrangement} standings={standings} onArrange={arrange} onDone={() => setSheet('settings')} />
          </div>
        </Sheet>
      )}
      {sheet === 'leagues' && loaded && (
        <LeagueSheet
          onSettings={() => setSheet('settings')}
          account={account}
          current={loaded.league}
          leagues={leagues}
          arrangement={arrangement}
          onArrange={arrange}
          standings={standings}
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
          onClose={closeSheet}
        />
      )}
      {sheet === 'tour' && loaded && (
        <Tour
          league={{ name: loaded.league.name, chopped, bestBall: loaded.league.settings.best_ball === 1 }}
          onView={turnTo}
          onAhead={(v) => setVisited((prev) => (prev.has(v) ? prev : new Set(prev).add(v)))}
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
      </Suspense>
    </div>
  )
}

interface Got {
  league: boolean
  players: boolean
  reports: boolean
  /** The demo's made from real games: weeks of stats in, of how many. */
  weeks: number
  of: number
}
const NOTHING: Got = { league: false, players: false, reports: false, weeks: 0, of: 0 }

type Opened = { league: League; rosters: Roster[]; users: LeagueUser[]; meId: string | null }

/** One tab's page: kept once visited, only shown while it's on. */
const Pane = ({ on, id, children }: { on: boolean; id?: string; children: ReactNode }) => (
  <div className={on ? 'view' : 'hidden'}>
    <Suspense fallback={<Opening then={id} />}>{children}</Suspense>
  </div>
)

const Opening = ({ then }: { then?: string }) => <Loader id="page" then={then} bones={6} steps={[{ says: ['Opening the page…'], done: false }]} />

/** Projections and sportsbook lines are fetched again this often. */
const SLOW_BEAT = 5 * 60_000
/** Injury tags and practice reports, this often. */
const NOBODY = new Map<string, Player>()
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
  if (games.length && live.finals === games.length) return <span>All games final</span>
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

const Gear = () => (
  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M10.3 3h3.4l.5 2.6 1.9 1.1 2.5-.9 1.7 3-2 1.7v2.2l2 1.7-1.7 3-2.5-.9-1.9 1.1-.5 2.6h-3.4l-.5-2.6-1.9-1.1-2.5.9-1.7-3 2-1.7v-2.2l-2-1.7 1.7-3 2.5.9 1.9-1.1z" />
  </svg>
)
