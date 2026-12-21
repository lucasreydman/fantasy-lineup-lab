import { useCallback, useEffect, useRef, useState } from 'react'
import { LogoMark } from './components/LogoMark'
import { InstallButton, InstallSheet, useInstall } from './components/InstallApp'
import { Lab, type LabState } from './components/Lab'
import { Matchup } from './components/Matchup'
import { MyTeam } from './components/MyTeam'
import { Players } from './components/Players'
import { Rankings } from './components/Rankings'
import { Setup } from './components/Setup'
import { TradeHistory } from './components/TradeHistory'
import { Spinner, TeamAvatar } from './components/ui'
import { buildDemo, DEMO_ID } from './lib/demo'
import { buildTeams, getLeague, getLeagueUsers, getPlayers, getRosters, getState, leagueAvatar, scoringLabel, withLiveInjuries } from './lib/sleeper'
import type { ProjectionMode } from './lib/scoring'
import type { League, NflState, Player, Team } from './lib/types'

interface Loaded {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  initial: LabState
}

type View = 'team' | 'matchup' | 'trade' | 'players' | 'power' | 'history'
/** `short` is the label on a phone, where six tabs share the width. */
const VIEWS: { id: View; label: string; short?: string }[] = [
  { id: 'team', label: 'My team', short: 'Team' },
  { id: 'matchup', label: 'Matchup' },
  { id: 'trade', label: 'Trade lab', short: 'Trade' },
  { id: 'players', label: 'Player rankings', short: 'Players' },
  { id: 'power', label: 'Power rankings', short: 'Power' },
  { id: 'history', label: 'Trade history', short: 'History' },
]

/** Lineup Lab projections unless Sleeper's were chosen. (A new key: the old one recorded Sleeper as everyone's default.) */
const MODE_KEY = 'projMode:v2'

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

function weekFor(state: NflState, season: string) {
  if (season !== state.season) return 1
  if (state.season_type === 'pre') return 1
  if (state.season_type === 'post') return 18
  return Math.min(18, Math.max(1, state.week || 1))
}

export default function App() {
  const [state, setState] = useState<NflState | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [leagueParam, setLeagueParam] = useState(() => readParams().league)
  const [showInstall, setShowInstall] = useState(false)
  const [view, setView] = useState<View>(() => readParams().view)
  const [visited, setVisited] = useState<Set<View>>(() => new Set<View>([readParams().view]))
  const [mode, setMode] = useState<ProjectionMode>('lab')
  const labState = useRef<LabState | null>(null)
  const install = useInstall()

  useEffect(() => {
    getState().then(setState, (e) => setError(e.message))
  }, [])

  const open = useCallback(
    async (leagueId: string, userId: string | null) => {
      if (!state) return
      setLoading('Loading league…')
      setError(null)
      try {
        const params = readParams()
        const knownUser = userId ?? safeGet('sleeper:userId')
        const [{ league, users, rosters, meId }, players] = await Promise.all([
          leagueId === DEMO_ID
            ? buildDemo(state.season, weekFor(state, state.season))
            : Promise.all([getLeague(leagueId), getRosters(leagueId), getLeagueUsers(leagueId)]).then(
                ([league, rosters, users]) => ({ league, rosters, users, meId: knownUser }),
              ),
          getPlayers().then((all) => withLiveInjuries(all, state.season, weekFor(state, state.season))),
        ])
        const teams = buildTeams(rosters, users)
        if (teams.length < 2) throw new Error('This league needs at least two rosters.')
        const sameLeague = params.league === leagueId
        const me =
          (sameLeague && teams.find((t) => t.rosterId === params.me)) ||
          teams.find((t) => meId && t.ownerIds.includes(meId)) ||
          teams[0]
        const partner =
          (sameLeague && teams.find((t) => t.rosterId === params.vs && t.rosterId !== me.rosterId)) ||
          teams.find((t) => t.rosterId !== me.rosterId)!
        const currentWeek = weekFor(state, league.season)
        const from = sameLeague && params.from ? params.from : currentWeek
        const to = sameLeague && params.to ? Math.max(from, params.to) : from
        const initial: LabState = {
          me: me.rosterId,
          partner: partner.rosterId,
          send: sameLeague ? params.send : [],
          receive: sameLeague ? params.recv : [],
          horizon: { start: from, end: to },
        }
        labState.current = initial
        setMode(params.mode ?? (safeGet(MODE_KEY) === 'sleeper' ? 'sleeper' : 'lab'))
        setLoaded({ league, teams, players, currentWeek, initial })
        setLeagueParam(leagueId)
      } catch (e) {
        setError((e as Error).message)
        setLeagueParam(null)
        history.replaceState(null, '', location.pathname)
      } finally {
        setLoading(null)
      }
    },
    [state],
  )

  useEffect(() => {
    const id = readParams().league
    if (state && id && !loaded) open(id, null)
  }, [state, open, loaded])

  // The URL always carries the league, the view and the trade in progress, so a refresh or a shared link lands in the same place.
  const writeUrl = useCallback(
    (s: LabState, v: View, m: ProjectionMode) => {
      if (!loaded) return
      const q = new URLSearchParams({ league: loaded.league.league_id, me: String(s.me), vs: String(s.partner) })
      if (v !== 'team') q.set('view', v)
      if (s.send.length) q.set('send', s.send.join(','))
      if (s.receive.length) q.set('recv', s.receive.join(','))
      q.set('from', String(s.horizon.start))
      q.set('to', String(s.horizon.end))
      q.set('proj', m)
      try {
        localStorage.setItem(MODE_KEY, m)
      } catch {
        /* non-essential */
      }
      history.replaceState(null, '', `${location.pathname}?${q}`)
    },
    [loaded],
  )

  useEffect(() => {
    if (loaded) writeUrl(labState.current ?? loaded.initial, view, mode)
  }, [loaded, view, mode, writeUrl])

  const syncUrl = useCallback(
    (s: LabState) => {
      labState.current = s
      writeUrl(s, view, mode)
    },
    [writeUrl, view, mode],
  )

  const show = (v: View) => {
    setView(v)
    setVisited((prev) => (prev.has(v) ? prev : new Set(prev).add(v)))
  }

  const leave = () => {
    setLoaded(null)
    setView('team')
    setVisited(new Set<View>(['team']))
    labState.current = null
    setLeagueParam(null)
    history.replaceState(null, '', location.pathname)
  }

  return (
    <div className="min-h-screen">
      <header className="safe-top sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <button type="button" onClick={leave} className="flex shrink-0 items-center gap-2.5" aria-label="Lineup Lab home">
            <Logo />
            <span className={`text-[16px] font-bold tracking-tight ${loaded ? 'hidden sm:inline' : ''}`}>Lineup Lab</span>
          </button>
          {!install.installed && (
            <div className={loaded ? 'order-last' : 'ml-auto'}>
              <InstallButton onClick={() => setShowInstall(true)} />
            </div>
          )}
          {loaded && (
            <div className="ml-auto flex min-w-0 items-center gap-2.5">
              <TeamAvatar url={leagueAvatar(loaded.league.avatar)} name={loaded.league.name} size={28} />
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[13px] font-semibold">{loaded.league.name}</div>
                <div className="truncate text-[11px] text-muted">
                  {loaded.teams.length} teams · {scoringLabel(loaded.league.scoring_settings)} · Week {loaded.currentWeek}
                </div>
              </div>
              <button
                type="button"
                onClick={leave}
                className="ml-1 shrink-0 rounded-full bg-panel-3 px-3 py-1.5 text-[12px] font-medium text-muted hover:text-ink"
              >
                Switch
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 pb-16">
        {error && (
          <div className="mb-4 rounded-xl bg-down/10 px-4 py-3 text-[13px] text-down ring-1 ring-down/30">{error}</div>
        )}
        {loading || !state || (leagueParam && !loaded && !error) ? (
          <div className="flex justify-center pt-24">
            <Spinner label={loading ?? 'Connecting to Sleeper…'} />
          </div>
        ) : loaded ? (
          <>
            <nav className="mb-5 flex gap-1 overflow-x-auto rounded-full bg-panel-2 p-1 ring-1 ring-line sm:inline-flex" aria-label="Views">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => show(v.id)}
                  aria-current={view === v.id ? 'page' : undefined}
                  className={`flex-1 rounded-full px-2 py-2 text-[12px] font-semibold whitespace-nowrap sm:px-4 sm:text-[13px] transition sm:flex-none ${
                    view === v.id ? 'bg-teal text-bg' : 'text-muted hover:text-ink'
                  }`}
                >
                  <span className="sm:hidden">{v.short ?? v.label}</span>
                  <span className="hidden sm:inline">{v.label}</span>
                </button>
              ))}
            </nav>
            {/* Views mount on first visit and then stay, so a trade in progress survives a look elsewhere. */}
            {visited.has('team') && (
              <div className={view === 'team' ? '' : 'hidden'}>
                <MyTeam
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.initial.me}
                  mode={mode}
                  onMode={setMode}
                  onNavigate={show}
                  active={view === 'team'}
                />
              </div>
            )}
            {visited.has('matchup') && (
              <div className={view === 'matchup' ? '' : 'hidden'}>
                <Matchup
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.initial.me}
                  mode={mode}
                  onMode={setMode}
                  active={view === 'matchup'}
                />
              </div>
            )}
            {visited.has('trade') && (
              <div className={view === 'trade' ? '' : 'hidden'}>
                <Lab key={loaded.league.league_id} {...loaded} mode={mode} onMode={setMode} onStateChange={syncUrl} />
              </div>
            )}
            {visited.has('players') && (
              <div className={view === 'players' ? '' : 'hidden'}>
                <Players
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.initial.me}
                  mode={mode}
                  onMode={setMode}
                />
              </div>
            )}
            {visited.has('power') && (
              <div className={view === 'power' ? '' : 'hidden'}>
                <Rankings
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  meRosterId={loaded.initial.me}
                />
              </div>
            )}
            {visited.has('history') && (
              <div className={view === 'history' ? '' : 'hidden'}>
                <TradeHistory
                  key={loaded.league.league_id}
                  league={loaded.league}
                  teams={loaded.teams}
                  players={loaded.players}
                  currentWeek={loaded.currentWeek}
                  seasonStart={loaded.league.season === state.season ? state.season_start_date : undefined}
                  meRosterId={loaded.initial.me}
                />
              </div>
            )}
          </>
        ) : (
          <Setup season={state.season} week={weekFor(state, state.season)} onPick={open} onInstall={install.installed ? undefined : () => setShowInstall(true)} />
        )}
      </main>

      <footer className="safe-bottom mx-auto max-w-6xl px-4 pb-10 text-[11px] leading-relaxed text-faint">
        Projections from Sleeper, or Lineup Lab's (sportsbook props, game lines, ESPN, matchup, health), scored with your league's exact scoring settings. Lineups are the optimal
        projected lineup for each week; full-week projections include games already played. Not affiliated with Sleeper.
      </footer>
      {showInstall && <InstallSheet onClose={() => setShowInstall(false)} />}
    </div>
  )
}

function safeGet(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function Logo() {
  return <LogoMark size={28} />
}
