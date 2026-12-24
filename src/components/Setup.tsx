import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { LogoMark } from './LogoMark'
import { Who } from './MyTeam'
import { chopLabel, chopTone } from '../lib/chopped'
import { inPlayoffs, myLeagueStatus, TONE_CLASS, type MyLeagueStatus } from '../lib/bracket'
import { getBrackets, getLeague, getLeagues, getLeagueUsers, getRosters, getUser, leagueAvatar, NoProjections, scoringLabel } from '../lib/sleeper'
import { leagueChecker, type LeagueCheck, type LeagueChecker, type LeagueChop, type LeagueLine, type LeagueScore } from '../lib/leagueCheck'
import { winLabel } from '../lib/liveMatchup'
import { plainError, readEntry } from '../lib/links'
import type { ProjectionMode } from '../lib/scoring'
import { beforeSeason, seasonOver, weekFor } from '../lib/season'
import type { League, LeagueUser, NflState, Player, Roster } from '../lib/types'
import { fmt1, gainOf, kickLabel, Spinner, TeamAvatar } from './ui'

interface Props {
  /** Where the NFL is, to tell which season to list and where each league's playoffs are. */
  state: NflState
  /** The projections your leagues open with: their lines here use the same ones. */
  mode: ProjectionMode
  onPick: (leagueId: string, userId: string | null) => void
  /** Shown when not already running as the installed app */
  onInstall?: () => void
  /** Looks up Sleeper's week again, in case it has moved on. */
  onRecheck: () => Promise<void>
}

const USER_KEY = 'sleeper:username'
const ALIVE_KEY = 'setup:aliveOnly'

/** Coming back to the picker after this long, the leagues are checked again. */
const RECHECK = 5 * 60_000

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const STARTED = new Set(['in_season', 'post_season', 'complete'])
/** Leagues with games played: the ones worth a record and a playoff status. A drafted one is 'in_season' weeks before kickoff. */
const hasStarted = (l: League, state: NflState) => STARTED.has(l.status ?? '') && !beforeSeason(l, state)

/** This season's league with games still to come: the ones worth setting a lineup in. */
const playing = (l: League, state: NflState) =>
  hasStarted(l, state) && state.season_type === 'regular' && l.season === state.season && !seasonOver(l, state)

export function Setup({ state, mode, onPick, onInstall, onRecheck }: Props) {
  /** A league was opened: one still being looked up mustn't replace it. */
  const opened = useRef(false)
  const pick = (leagueId: string, user: string | null) => {
    opened.current = true
    onPick(leagueId, user)
  }
  const { season } = state
  const week = weekFor(state, season)
  const [entry, setEntry] = useState(() => {
    try {
      return localStorage.getItem(USER_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [leagues, setLeagues] = useState<League[] | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statuses, setStatuses] = useState<Record<string, MyLeagueStatus | 'failed' | null>>({})
  /** The first thing to do in each league still being played; missing while it's being worked out. */
  const [lines, setLines] = useState<Record<string, LeagueLine | 'failed' | 'no projections'>>({})
  /** Each league's last check that went through: its score stays up while the next one runs, or if that fails. */
  const [last, setLast] = useState<Record<string, LeagueCheck>>({})
  const [players, setPlayers] = useState<Map<string, Player>>(new Map())
  const [turn, setTurn] = useState(0)
  const [aliveOnly, setAliveOnly] = useState(() => {
    try {
      return localStorage.getItem(ALIVE_KEY) === '1'
    } catch {
      return false
    }
  })

  // Each league's standing for this user, a few at a time, filling in as they land; then what to
  // do in the ones still alive.
  useEffect(() => {
    if (!leagues || !userId) return
    let live = true
    let checker: LeagueChecker | null = null
    const checks: (() => Promise<void>)[] = []
    setLines({})
    const check = async (l: League, rosters: Roster[], users: LeagueUser[]) => {
      let line: LeagueLine | 'failed' | 'no projections' = 'failed'
      try {
        if (!checker) {
          checker = leagueChecker(state, mode)
          checker.players.then((p) => live && setPlayers(p), () => undefined)
        }
        const got = await checker.check(l, userId, rosters, users)
        line = got.line
        if (live) setLast((prev) => ({ ...prev, [l.league_id]: got }))
      } catch (e) {
        // Said as it is: a check that didn't finish is not "nothing to do".
        if (e instanceof NoProjections) line = 'no projections'
      }
      if (live) setLines((prev) => ({ ...prev, [l.league_id]: line }))
    }
    const queue = leagues.filter((l) => hasStarted(l, state))
    const worker = async () => {
      for (let l = queue.shift(); l && live; l = queue.shift()) {
        const id = l.league_id
        try {
          const rosters = getRosters(id)
          const users = getLeagueUsers(id)
          const s = await myLeagueStatus(l, userId, week, seasonOver(l, state), { getRosters: () => rosters, getLeagueUsers: () => users, getBrackets })
          if (!live) return
          setStatuses((prev) => ({ ...prev, [id]: s }))
          if (s && s.alive !== false && playing(l, state)) {
            const [r, u] = await Promise.all([rosters, users])
            checks.push(() => check(l, r, u))
          }
        } catch {
          // The row just goes without a status, and is never filtered out.
          if (live) setStatuses((prev) => ({ ...prev, [id]: 'failed' }))
          if (live && playing(l, state)) setLines((prev) => ({ ...prev, [id]: 'failed' }))
        }
      }
      for (let c = checks.shift(); c && live; c = checks.shift()) await c()
    }
    Promise.all(Array.from({ length: 4 }, worker))
    return () => {
      live = false
      checker?.stop()
    }
  }, [leagues, userId, week, state, mode, turn])

  // A picker left in the background would go on showing an old list.
  useEffect(() => {
    let last = Date.now()
    const back = () => {
      if (document.hidden || Date.now() - last < RECHECK) return
      last = Date.now()
      void onRecheck().then(() => setTurn((t) => t + 1))
    }
    const timer = window.setInterval(back, 60_000)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [onRecheck])

  const lookup = async (text: string) => {
    if (!text.trim()) return
    const found = readEntry(text)
    if ('problem' in found) return setError(found.problem)
    setBusy(true)
    setError(null)
    opened.current = false
    try {
      if ('league' in found) {
        // Checked here, so a mistyped ID can be fixed in the box.
        await getLeague(found.league)
        if (!opened.current) pick(found.league, userId)
        return
      }
      const name = found.user
      const u = await getUser(name)
      const ls = await getLeagues(u.user_id, season)
      // Until the new season kicks off, last season's leagues that haven't been renewed yet are listed too.
      if (state.previous_season && state.previous_season !== season && ['off', 'pre'].includes(state.season_type)) {
        const renewed = new Set(ls.map((l) => l.previous_league_id))
        const last = await getLeagues(u.user_id, state.previous_season).catch((e) => {
          // This season's leagues are still worth showing without last season's.
          if (ls.length) return []
          throw e
        })
        ls.push(...last.filter((l) => !renewed.has(l.league_id)))
      }
      if (u.user_id !== userId) {
        setStatuses({})
        setLast({})
      }
      setUserId(u.user_id)
      setLeagues(ls)
      try {
        localStorage.setItem(USER_KEY, name)
        localStorage.setItem('sleeper:userId', u.user_id)
      } catch {
        /* non-essential */
      }
    } catch (e) {
      setError(plainError(e))
      if ('user' in found) setLeagues(null)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (entry) lookup(entry)
    // Only auto-run for the remembered username on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    lookup(entry)
  }

  const pickAlive = (on: boolean) => {
    setAliveOnly(on)
    try {
      localStorage.setItem(ALIVE_KEY, on ? '1' : '0')
    } catch {
      /* non-essential */
    }
  }

  // The filter only means something while some league is in its playoffs.
  const all = leagues ?? []
  const started = all.filter((l) => hasStarted(l, state))
  const canFilter = started.some((l) => inPlayoffs(l.settings, week))
  const checking = started.some((l) => statuses[l.league_id] === undefined)
  // One whose status couldn't be read stays in: better shown than wrongly hidden.
  const alive = started.filter((l) => {
    const s = statuses[l.league_id]
    return s === 'failed' || (s && s.alive !== false)
  })
  const filtering = canFilter && aliveOnly
  /** Your team is still in it, so the row says what to do. */
  const toCheck = (l: League) => {
    const s = statuses[l.league_id]
    return !!s && (s === 'failed' || s.alive !== false) && playing(l, state)
  }
  // Once every status is in, so rows don't keep moving: the leagues you can still win go first.
  const shown = filtering ? alive : checking ? all : [...all.filter(toCheck), ...all.filter((l) => !toCheck(l))]
  // The oldest of the scores below; one whose newest check failed gives its own time.
  const scored = shown.flatMap((l) => {
    const s = last[l.league_id]?.score
    return s && s.week === week && toCheck(l) && lines[l.league_id] !== 'failed' ? [s.at] : []
  })

  return (
    <div className="mx-auto max-w-xl pt-6 sm:pt-14">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
        See the trade <span className="text-teal">in your lineup.</span>
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        Lineup Lab helps you decide who to start, who to pick up, and whether a trade helps, using your Sleeper league's
        own rosters and scoring.
      </p>

      <form onSubmit={submit} className="mt-8 flex gap-2">
        <input
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          placeholder="Sleeper username"
          aria-label="Sleeper username, league ID or league link"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          className="min-w-0 flex-1 rounded-xl bg-panel px-4 py-3 text-[15px] outline-none ring-1 ring-line placeholder:text-faint focus:ring-teal"
        />
        <button
          type="submit"
          disabled={busy || !entry.trim()}
          className="rounded-xl bg-teal px-5 py-3 text-[15px] font-semibold text-bg transition hover:brightness-110 disabled:opacity-40"
        >
          Go
        </button>
      </form>

      <p className="mt-2 px-1 text-[12px] text-muted">Or paste a league link or ID.</p>

      {error && <p role="alert" className="mt-3 text-[13px] text-down">{error}</p>}
      {busy && (
        <div className="mt-6">
          <Spinner label="Looking it up…" />
        </div>
      )}

      {leagues && !busy && (
        <div className="mt-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{leagues[0]?.season ?? season} leagues</div>
              {scored.length > 0 && <div className="tabular text-[11.5px] text-muted">Scores as of {clock(Math.min(...scored))}</div>}
            </div>
            {canFilter && (
              <div className="flex rounded-full bg-panel-2 p-1 ring-1 ring-line">
                {[false, true].map((on) => (
                  <button
                    key={String(on)}
                    type="button"
                    onClick={() => pickAlive(on)}
                    aria-pressed={aliveOnly === on}
                    className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition ${
                      aliveOnly === on ? 'bg-teal text-bg' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {on ? 'Still alive' : 'All'} <span className="tabular">{on ? (checking ? '…' : alive.length) : all.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {leagues.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-line">
              No NFL leagues for {season} on this account.
            </p>
          )}
          {filtering && checking && <Spinner label="Checking your playoff brackets…" />}
          {filtering && !checking && alive.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-line">
              None of your teams are still in the title race.
            </p>
          )}
          {shown.map((l, i) => (
            <Fragment key={l.league_id}>
            {i > 0 && l.season !== shown[i - 1].season && (
              <div className="pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{l.season} leagues, not renewed yet</div>
            )}
            <button
              type="button"
              onClick={() => pick(l.league_id, userId)}
              className="pop-in flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-line transition hover:bg-panel-2 hover:ring-teal"
            >
              <TeamAvatar url={leagueAvatar(l.avatar)} name={l.name} />
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-semibold">{l.name}</div>
                <div className="break-words text-[12px] text-muted">
                  {l.total_rosters} teams · {scoringLabel(l.scoring_settings)}
                  {l.roster_positions.includes('SUPER_FLEX') && ' · Superflex'}
                </div>
                {!hasStarted(l, state) && <div className="mt-1 text-[11.5px] text-muted">{STARTED.has(l.status ?? '') ? "Season hasn't started" : 'Not drafted yet'}</div>}
                <StatusLine s={statuses[l.league_id]} />
                {toCheck(l) && <WeekLines line={lines[l.league_id]} last={last[l.league_id]} week={week} players={players} />}
              </div>
              <span className="text-muted">›</span>
            </button>
            </Fragment>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => pick('demo', null)}
        className="mt-10 w-full rounded-xl bg-panel px-4 py-3 text-[13px] font-semibold text-teal ring-1 ring-line transition hover:bg-panel-2"
      >
        Try a demo league →
      </button>

      {onInstall && (
        <button
          type="button"
          onClick={onInstall}
          className="mt-3 flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-line transition hover:bg-panel-2 active:scale-[0.99]"
        >
          <LogoMark size={36} />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold">Add Lineup Lab to your home screen</div>
            <div className="text-[12px] text-muted">Free, no app store. Opens full-screen like an app.</div>
          </div>
          <span className="text-muted">›</span>
        </button>
      )}
    </div>
  )
}

function StatusLine({ s }: { s: MyLeagueStatus | 'failed' | null | undefined }) {
  if (!s || s === 'failed') return null
  const record = s.record && `${s.record.wins}-${s.record.losses}${s.record.ties ? `-${s.record.ties}` : ''}`
  const regular = s.status.kind === 'regular' && !!record
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px]">
      {!regular && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${TONE_CLASS[s.text.tone]}`}>{s.text.pill}</span>}
      <span className="min-w-0 break-words text-muted">
        <span className="tabular">{record}</span>
        {regular ? ` · ${ordinal(s.rank)} of ${s.teams}` : s.text.detail ? `${record ? ' · ' : ''}${s.text.detail}` : ''}
      </span>
    </div>
  )
}

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** What to do in the league, then how this week's game stands; the game goes first when there's nothing to do. */
function WeekLines({ line, last, week, players }: { line: LeagueLine | 'failed' | 'no projections' | undefined; last: LeagueCheck | undefined; week: number; players: Map<string, Player> }) {
  const todo = <TodoLine line={line} players={players} />
  const score = last?.score
  if (!score || score.week !== week) return todo
  const old = typeof line === 'string'
  const game = 'chance' in score ? <ChopLine s={score} old={old} /> : <ScoreLine s={score} old={old} />
  if (!line || typeof line === 'string' || line.first) return <>{todo}{game}</>
  // Under a result, "Nothing to do" goes without saying.
  return <>{game}{(!score.over || line.later) && todo}</>
}

/** This week's game: the projected final, the score once there is one, then the result. `old`: a newer look failed, so it says when this one was. */
function ScoreLine({ s, old }: { s: LeagueScore; old: boolean }) {
  const to = ([us, them]: [number, number]) => `${fmt1(us)} to ${fmt1(them)}`
  const result = s.win > 0.5 ? 'Won' : s.win < 0.5 ? 'Lost' : 'Tied'
  const tone = s.win >= 0.55 ? 'text-up' : s.win <= 0.45 ? 'text-te' : 'text-ink'
  // Behind and still the favourite, or the other way round: the projection says why.
  const turns = (s.now[0] - s.now[1]) * (s.win - 0.5) < 0
  const chance = <span className={`font-semibold ${tone}`}>{s.over ? result : `${winLabel(s.win)} to win`}</span>
  return (
    <div className="tabular mt-1.5 text-[12px] leading-snug text-muted">
      {s.over ? (
        <>{chance} {to(s.now)}</>
      ) : s.now[0] || s.now[1] ? (
        <><span className="font-semibold text-ink">{to(s.now)}</span> · {chance}{turns && <> · {to(s.final)} projected</>}</>
      ) : (
        <>{chance} · {to(s.final)} projected</>
      )}
      {s.twoWeeks && ' over two weeks'}
      {old && <span className="text-warn"> · as of {clock(s.at)}</span>}
    </div>
  )
}

/** The same in a chopped league: your chance of the lowest score, then whether you're out. */
function ChopLine({ s, old }: { s: LeagueChop; old: boolean }) {
  const word = chopLabel(s.chance, s.over, s.of)
  const chance = <span className={`font-semibold ${chopTone(s.chance, s.of)}`}>{s.over ? word : `${word} chance of the lowest score`}</span>
  return (
    <div className="tabular mt-1.5 text-[12px] leading-snug text-muted">
      {s.over ? (
        <>{chance} {s.chance ? 'for the lowest score' : 'this week'} · {fmt1(s.now)}</>
      ) : s.now ? (
        <><span className="font-semibold text-ink">{fmt1(s.now)}</span> · {chance}</>
      ) : (
        <>{chance} · {fmt1(s.final)} projected</>
      )}
      {old && <span className="text-warn"> · as of {clock(s.at)}</span>}
    </div>
  )
}

/** The first thing on the league's My team list, the points at stake and the first lock. */
function TodoLine({ line, players }: { line: LeagueLine | 'failed' | 'no projections' | undefined; players: Map<string, Player> }) {
  const said = 'mt-1.5 text-[12px] text-muted'
  if (!line) return <div className={said}>Checking your lineup…</div>
  if (line === 'no projections') return <div className="mt-1.5 text-[12px] text-warn">Couldn't check your lineup: Sleeper's projections are missing or incomplete</div>
  if (line === 'failed') return <div className="mt-1.5 text-[12px] text-warn">Couldn't check your lineup</div>
  if (!line.first) return <div className={said}>{line.later ? "Nothing to do until this week's games are over" : line.forWeek ? `Nothing to do for Week ${line.forWeek} yet` : 'Nothing to do'}</div>
  const notes = [
    line.count > 1 && `${line.count} moves`,
    line.gain > 0.005 && (
      <span key="gain" className={`tabular font-semibold ${line.tossUp ? '' : 'text-up'}`}>
        {gainOf(line.gain)} {line.expected ? 'exp. pts' : 'pts'}
      </span>
    ),
    line.forWeek && `for Week ${line.forWeek}`,
    line.lock && `${line.claim ? 'claim by' : 'first lock'} ${kickLabel(line.lock)}`,
  ].filter(Boolean)
  return (
    <div className="mt-1.5 text-[12.5px] leading-6">
      {line.first.map((x, i) => (
        <Fragment key={i}>
          {i > 0 && x !== ',' && ' '}
          {typeof x === 'string' ? x : <Who id={x.id} players={players} />}
        </Fragment>
      ))}
      <div className="text-[11.5px] leading-snug text-muted">
        {notes.map((n, i) => (
          <Fragment key={i}>
            {i > 0 && ' · '}
            {n}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
