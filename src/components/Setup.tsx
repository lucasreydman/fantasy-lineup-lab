import { Fragment, useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import type { Account } from '../lib/account'
import { arranged, type Arrangement, type Standings } from '../lib/arrange'
import { ArrangeButton, ArrangeLeagues, Pin } from './ArrangeLeagues'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { page } from '../lib/scroller'
import { LogoMark } from './LogoMark'
import { Who } from './bits'
import { chopLabel, chopTone } from '../lib/chopped'
import { inPlayoffs, TONE_CLASS, type MyLeagueStatus } from '../lib/bracket'
import { drafted, hasStarted, statusNow } from '../lib/standing'
import { getLeague, leagueAvatar, NoProjections, leagueLabel } from '../lib/sleeper'
import { leagueChecker, type LeagueCheck, type LeagueChecker, type LeagueChop, type LeagueLine, type LeagueScore } from '../lib/leagueCheck'
import { winLabel } from '../lib/liveMatchup'
import { plainError, readEntry } from '../lib/links'
import type { ProjectionMode } from '../lib/scoring'
import { seasonOver, weekFor } from '../lib/season'
import { useFlip } from '../lib/useFlip'
import type { League, LeagueUser, NflState, Player, Roster } from '../lib/types'
import { ProjectionNote } from './ProjectionNote'
import { Dots, fmt1, gainOf, glue, kickLabel, solid, TeamAvatar } from './ui'

interface Props {
  /** Where the NFL is, to tell which season to list and where each league's playoffs are. */
  state: NflState
  /** The projections your leagues open with: their lines here use the same ones. */
  mode: ProjectionMode
  account: Account
  /** Null while they load. */
  leagues: League[] | null
  arrangement: Arrangement
  onArrange: (a: Arrangement) => void
  /** How your teams stood when last looked at, and where the newest goes. */
  standings: Standings
  onStandings: (s: Standings) => void
  error: string | null
  onRetry: () => void
  onPick: (leagueId: string) => void
  /** Shown when not already running as the installed app */
  onInstall?: () => void
  /** Looks up Sleeper's week again, in case it has moved on. */
  onRecheck: () => Promise<void>
}

const ALIVE_KEY = 'setup:aliveOnly'

/** Coming back to the picker after this long, the leagues are checked again. */
const RECHECK = 5 * 60_000

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
/** This season's league with games still to come: the ones worth setting a lineup in. */
const playing = (l: League, state: NflState) =>
  hasStarted(l, state) && state.season_type === 'regular' && l.season === state.season && !seasonOver(l, state)

/** Your leagues, each with where you stand in it and the first thing to do. */
export function Setup({ state, account, leagues, arrangement, onArrange, standings, onStandings, error, onRetry, mode, onPick, onInstall, onRecheck }: Props) {
  const { season } = state
  const week = weekFor(state, season)
  const userId = account.id
  const [statuses, setStatuses] = useState<Record<string, MyLeagueStatus | 'failed' | null>>({})
  /** The first thing to do in each league still being played; missing while it's being worked out. */
  const [lines, setLines] = useState<Record<string, LeagueLine | 'failed' | 'no projections'>>({})
  /** Each league's last check that went through: its score stays up while the next one runs, or if that fails. */
  const [last, setLast] = useState<Record<string, LeagueCheck>>({})
  const [players, setPlayers] = useState<Map<string, Player>>(new Map())
  const [turn, setTurn] = useState(0)
  const [arranging, setArranging] = useState(false)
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
    if (!leagues) return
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
          const { status: s, rosters, users } = await statusNow(l, userId, state)
          if (!live) return
          setStatuses((prev) => ({ ...prev, [id]: s }))
          if (s && s.alive !== false && playing(l, state)) checks.push(() => check(l, rosters, users))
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

  const pickAlive = (on: boolean) => {
    setAliveOnly(on)
    try {
      localStorage.setItem(ALIVE_KEY, on ? '1' : '0')
    } catch {
      /* non-essential */
    }
  }

  const arrived = useArrived(!!leagues)
  // The filter only means something while some league is in its playoffs.
  const all = leagues ?? []
  const started = all.filter((l) => hasStarted(l, state))
  const canFilter = started.some((l) => inPlayoffs(l.settings, week))
  const checking = started.some((l) => statuses[l.league_id] === undefined)
  // Once they're all in, so rows don't keep moving.
  useEffect(() => {
    if (checking || !leagues) return
    onStandings(Object.fromEntries(Object.entries(statuses).flatMap(([id, s]) => (s && s !== 'failed' && s.standing ? [[id, s.standing]] : []))))
  }, [checking, leagues, statuses, onStandings])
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
  // Once every status is in, so rows don't keep moving: the leagues you can still win go first, unless you've arranged them yourself or smart order does it.
  const shown = arranged(filtering ? alive : checking ? all : [...all.filter(toCheck), ...all.filter((l) => !toCheck(l))], arrangement, standings)
  const isPinned = (l: League) => arrangement.pins.includes(l.league_id)
  // The oldest of the scores below; one whose newest check failed gives its own time.
  const scored = shown.flatMap((l) => {
    const s = last[l.league_id]?.score
    return s && s.week === week && toCheck(l) && lines[l.league_id] !== 'failed' ? [s.at] : []
  })

  const list = useFlip<HTMLDivElement>(shown.map((l) => l.league_id).join())
  const due = all.filter(toCheck)
  const checked = due.filter((l) => lines[l.league_id]).length

  return (
    <div className="mx-auto max-w-xl pt-6 sm:pt-14">
      <div className="flex flex-wrap items-center gap-3">
        <TeamAvatar key={account.avatar} url={leagueAvatar(account.avatar)} name={account.name} size={48} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] leading-tight sm:text-[32px]">Your leagues</h1>
          <p className="break-words text-[13px] text-muted">
            Signed in as <span className="font-semibold text-ink">{account.name}</span>
          </p>
        </div>
      </div>

      {error && !leagues && (
        <div role="alert" className="mt-6 rounded-xl bg-panel px-4 py-5 text-center">
          <p className="text-[13px] text-down">{error}</p>
          <button type="button" onClick={onRetry} className="mt-3 rounded-full bg-brand px-5 py-2.5 text-[13px] font-semibold text-bg hover:brightness-110">
            Try again
          </button>
        </div>
      )}
      {!(error && !leagues) && !arrived && (
        <div className="mt-6">
          <Loader id="leagues" done={!!leagues} bones={3} steps={[{ says: ['Finding your leagues…', "Reading this season's rosters…"], done: false }]} />
        </div>
      )}

      {leagues && arrived && arranging && (
        <div className="mt-6">
          <ArrangeLeagues
            leagues={leagues}
            arrangement={arrangement}
            standings={standings}
            onArrange={onArrange}
            onDone={() => {
              setArranging(false)
              page().scrollTo(0, 0)
            }}
          />
        </div>
      )}
      {leagues && arrived && !arranging && due.length > 0 && (
        <div className="mt-4">
          <ProjectionNote mode={mode} onNew={() => setTurn((t) => t + 1)} />
        </div>
      )}
      {leagues && arrived && !arranging && (
        <div ref={list} className="mt-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[12px] font-semibold text-muted">{leagues[0]?.season ?? season} leagues</div>
              {checked < due.length ? (
                <div role="status" className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted">
                  {`Checking your lineups: ${checked} of ${due.length}`}
                  <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-panel-3">
                    <span className="block h-full origin-left rounded-full bg-brand transition-transform duration-500" style={{ transform: `scaleX(${(checked + 0.3) / due.length})` }} />
                  </span>
                </div>
              ) : scored.length > 0 && <div className="tabular text-[11.5px] text-muted">Scores as of {clock(Math.min(...scored))}</div>}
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
                      aliveOnly === on ? 'bg-brand text-bg' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {on ? 'Still alive' : 'All'} <span className="tabular">{on ? (checking ? '…' : alive.length) : all.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {all.length > 1 && <ArrangeButton smart={!!arrangement.smart} onClick={() => setArranging(true)} />}
          {leagues.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-transparent">
              No {season} NFL leagues on this Sleeper account. If that's wrong, sign out in Settings (the gear at the top) and check the username. If you're new to Sleeper, join a league there first.
            </p>
          )}
          {filtering && checking && (
            <Loader id="brackets" steps={[{ says: ['Checking your playoff brackets…', 'Seeing where you can still win it…'], done: started.filter((l) => statuses[l.league_id] !== undefined).length / started.length }]} />
          )}
          {filtering && !checking && alive.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-transparent">
              None of your teams are still in the title race.
            </p>
          )}
          {shown.map((l, i) => (
            <Fragment key={l.league_id}>
            {i > 0 && !isPinned(l) && l.season !== all[0].season && (isPinned(shown[i - 1]) || l.season !== shown[i - 1].season) && (
              <div className="pt-3 text-[12px] font-semibold text-muted">{l.season} leagues, not renewed yet</div>
            )}
            <button
              type="button"
              onClick={() => onPick(l.league_id)}
              data-flip={l.league_id}
              style={{ '--i': Math.min(i, 8) } as CSSProperties}
              className="rise flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-transparent transition hover:bg-panel-2 hover:ring-brand"
            >
              <TeamAvatar url={leagueAvatar(l.avatar)} name={l.name} />
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-semibold">{l.name}</div>
                <Dots className="text-[12px] text-muted">
                  {`${l.total_rosters}\u00a0teams`}
                  {leagueLabel(l)}
                  {l.roster_positions.includes('SUPER_FLEX') && 'Superflex'}
                </Dots>
                {!hasStarted(l, state) && <div className="mt-1 text-[11.5px] text-muted">{drafted(l) ? "Season hasn't started" : 'Not drafted yet'}</div>}
                <StatusLine s={statuses[l.league_id]} />
                {toCheck(l) && <WeekLines line={lines[l.league_id]} last={last[l.league_id]} week={week} players={players} />}
              </div>
              {isPinned(l) && (
                <span role="img" aria-label="Pinned" className="text-brand">
                  <Pin size={16} />
                </span>
              )}
              <span className="text-muted">›</span>
            </button>
            </Fragment>
          ))}
        </div>
      )}

      <ByLink onOpen={onPick} />

      <button
        type="button"
        onClick={() => onPick('demo')}
        className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-[13px] font-semibold text-brand ring-1 ring-transparent transition hover:bg-panel-2"
      >
        Try a demo league →
      </button>

      {onInstall && (
        <button
          type="button"
          onClick={onInstall}
          className="mt-6 flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-transparent transition hover:bg-panel-2 active:scale-[0.99]"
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

/** A league you're not in, from its link. */
function ByLink({ onOpen }: { onOpen: (leagueId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-8 w-full rounded-xl bg-panel px-4 py-3 text-[13px] font-semibold text-brand transition hover:bg-panel-2">
        Open another league with a link
      </button>
    )
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    const found = readEntry(text)
    if (!('league' in found)) return setProblem("That isn't a league link. In Sleeper, copy your league's link and paste it here.")
    setBusy(true)
    setProblem(null)
    try {
      await getLeague(found.league)
      onOpen(found.league)
    } catch (e) {
      setProblem(plainError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="mt-8 rounded-xl bg-panel p-4">
      <label htmlFor="league-link" className="text-[13.5px] font-semibold">
        League link or ID
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="league-link"
          autoComplete="off"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-xl bg-bg px-4 py-3 text-[16px] outline-none ring-1 ring-line focus:ring-2 focus:ring-brand"
        />
        <button type="submit" disabled={busy || !text.trim()} className="rounded-xl bg-brand px-5 py-3 text-[14px] font-semibold text-bg hover:brightness-110 disabled:opacity-40">
          Open
        </button>
      </div>
      {problem && <p role="alert" className="mt-2 text-[13px] text-down">{problem}</p>}
    </form>
  )
}

function StatusLine({ s }: { s: MyLeagueStatus | 'failed' | null | undefined }) {
  if (!s || s === 'failed') return null
  const record = s.record && `${s.record.wins}-${s.record.losses}${s.record.ties ? `-${s.record.ties}` : ''}`
  const regular = s.status.kind === 'regular' && !!record
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px]">
      {!regular && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${TONE_CLASS[s.text.tone]}`}>{s.text.pill}</span>}
      <Dots className="tabular text-muted">
        {record}
        {regular ? `${ordinal(s.rank)} of ${s.teams}` : s.text.detail}
        {!regular && s.text.unofficial && '* not official on Sleeper yet'}
      </Dots>
    </div>
  )
}

const clock = (at: number) => solid(new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))

/** What to do in the league, then how this week's game stands; the game goes first when there's nothing to do. */
function WeekLines({ line, last, week, players }: { line: LeagueLine | 'failed' | 'no projections' | undefined; last: LeagueCheck | undefined; week: number; players: Map<string, Player> }) {
  const todo = <TodoLine line={line} players={players} />
  const score = last?.score
  if (!score || score.week !== week) return todo
  const old = typeof line === 'string'
  const game = 'chance' in score ? <ChopLine s={score} old={old} /> : <ScoreLine s={score} old={old} />
  if (!line || typeof line === 'string' || line.first) return <>{todo}{game}</>
  // Under a result, "Nothing to do" goes without saying.
  return <>{game}{(!score.over || line.later || line.unread) && todo}</>
}

/** This week's game: the projected final, the score once there is one, then the result. `old`: a newer look failed, so it says when this one was. */
function ScoreLine({ s, old }: { s: LeagueScore; old: boolean }) {
  const to = ([us, them]: [number, number]) => `${fmt1(us)} to ${fmt1(them)}`
  const sides = ([us, them]: [number, number]) => `you ${fmt1(us)}, them ${fmt1(them)}`
  const result = s.win > 0.5 ? 'Won' : s.win < 0.5 ? 'Lost' : 'Tied'
  const tone = s.win >= 0.55 ? 'text-up' : s.win <= 0.45 ? 'text-warn' : 'text-ink'
  // Behind and still the favourite, or the other way round: the projection says why.
  const turns = (s.now[0] - s.now[1]) * (s.win - 0.5) < 0
  const chance = <span className={`font-semibold ${tone}`}>{s.over ? result : `${winLabel(s.win)} to win`}</span>
  return (
    <Dots className="tabular mt-1.5 text-[12px] leading-snug text-muted">
      {s.over ? <span>{chance} {glue(to(s.now))}</span> : (s.now[0] || s.now[1]) ? <span className="font-semibold text-ink">{glue(sides(s.now))}</span> : null}
      {!s.over && chance}
      {!s.over && (turns || !(s.now[0] || s.now[1])) && `projected: ${sides(s.final)}`}
      {s.twoWeeks && 'over two weeks'}
      {old && <span className="text-warn">as of {clock(s.at)}</span>}
    </Dots>
  )
}

/** The same in a chopped league: your chance of the lowest score, then whether you're out. */
function ChopLine({ s, old }: { s: LeagueChop; old: boolean }) {
  const word = chopLabel(s.chance, s.over, s.of)
  const chance = <span className={`font-semibold ${chopTone(s.chance, s.of)}`}>{s.over ? word : `${word} chance of the lowest score`}</span>
  return (
    <Dots className="tabular mt-1.5 text-[12px] leading-snug text-muted">
      {!s.over && !!s.now && <span className="font-semibold text-ink">{fmt1(s.now)}</span>}
      {s.over ? <span>{chance} {s.chance ? 'for the lowest score' : 'this week'}</span> : chance}
      {s.over ? fmt1(s.now) : !s.now && `${fmt1(s.final)} projected`}
      {old && <span className="text-warn">as of {clock(s.at)}</span>}
    </Dots>
  )
}

/** The first thing on the league's My team list, the points at stake and the first lock. */
function TodoLine({ line, players }: { line: LeagueLine | 'failed' | 'no projections' | undefined; players: Map<string, Player> }) {
  const said = 'mt-1.5 text-[12px] text-muted'
  if (!line) return <div className={said}>Checking your lineup…</div>
  if (line === 'no projections') return <div className="mt-1.5 text-[12px] text-warn">Couldn't check your lineup: Sleeper's projections are missing or incomplete</div>
  if (line === 'failed') return <div className="mt-1.5 text-[12px] text-warn">Couldn't check your lineup</div>
  const unread = <span key="unread" className="text-warn">couldn't check pickups</span>
  if (!line.first && line.unread) return <Dots className={said}>{'Lineup is fine'}{unread}</Dots>
  if (!line.first) return <div className={said}>{line.later ? "Nothing to do until this week's games are over" : line.forWeek ? `Nothing to do for Week ${line.forWeek} yet` : 'Nothing to do'}</div>
  const notes = [
    line.count > 1 && `${line.count} moves`,
    line.gain > 0.005 && (
      <span key="gain" className={`tabular font-semibold ${line.tossUp ? '' : 'text-up'}`}>
        {solid(`${gainOf(line.gain)} ${line.expected ? 'exp. pts' : 'pts'}`)}
      </span>
    ),
    line.forWeek && `for Week ${line.forWeek}`,
    line.lock && `${line.claim ? 'claim by' : 'first lock'} ${kickLabel(line.lock)}`,
    line.unread && unread,
  ].filter(Boolean)
  return (
    <div className="mt-1.5 text-[12.5px] leading-6">
      {line.first.map((x, i) => (
        <Fragment key={i}>
          {i > 0 && x !== ',' && ' '}
          {typeof x === 'string' ? x : <Who id={x.id} players={players} />}
        </Fragment>
      ))}
      <Dots className="text-[11.5px] leading-snug text-muted">{notes}</Dots>
    </div>
  )
}
