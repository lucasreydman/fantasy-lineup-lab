import { useEffect, useMemo, useRef, useState } from 'react'
import { injuryStart, outlook, type Availability } from '../lib/availability'
import { playoffSeeds, roundOfWeek, standingOrder, unofficialNote, unofficialWeek, type Brackets } from '../lib/bracket'
import { lineupAt, starterSlots } from '../lib/lineup'
import type { LiveWeek } from '../lib/live'
import { lazerGap, useLazer, withOpponents } from '../lib/lazer'
import {
  finalPlaces, fromTables, hashSeed, playoffRounds, powerRankings, replacementLevels, scoreSd, toTables,
  type PowerInput, type PowerResult, type TeamPower,
} from '../lib/power'
import type { PowerJob, PowerNews } from '../lib/power.worker'
import { makeScorer, weekLock, withLive, type ProjectionMode } from '../lib/scoring'
import { isChopped, LAST_NFL_WEEK, playoffWeeks, roundRobin, weeksAhead } from '../lib/season'
import { availabilityOn, getAbsences, missedOf } from '../lib/useProjections'
import { loadBrackets } from '../lib/settle'
import { getMatchupRows, getPairings, getWeekProjections, startsDefenders } from '../lib/sleeper'
import type { BracketMatch, League, Player, Team } from '../lib/types'
import { useLongTerm } from '../lib/useLongTerm'
import { LongTermTeams } from './LongTerm'
import { GamePreview, type PreviewGame } from './GamePreview'
import { FinishedSeason, Outlook } from './Outlook'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { NoNumbers } from './NoNumbers'
import { ProjectionNote } from './ProjectionNote'
import { shortName } from './PlayerRow'
import { plainError } from '../lib/links'
import { Dots, fmt1, PlayerAvatar, PosText, signed, TeamAvatar } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  /** Which projections the bracket's previews run on. */
  mode: ProjectionMode
  /** Shows a game of this week's on the Matchup tab. */
  onOpenGame: (key: string) => void
  /** On screen: nothing is fetched or simulated while it isn't. */
  active: boolean
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, lines) should be fetched again. */
  refresh?: number
}

/**
 * Seasons to simulate: enough that sampling moves a 25% chance by under half a point
 * (one standard error; measured), well inside what the projections themselves can tell.
 */
const SIMS = 10_000
/** A slow phone, or best ball early in the season, settles for the seasons it gets through in this long. */
const BUDGET_MS = 8000
/** Without a worker the page has to wait for the run, so it's a short one. */
const FALLBACK_SIMS = 2000

/** One run on a worker (passed to `hold` so it can be stopped), or on the page where workers fail. */
function simulate(job: PowerJob, hold: (w: Worker) => void, onShare: (share: number) => void): Promise<PowerResult> {
  return new Promise((resolve, reject) => {
    const here = () => {
      try {
        resolve(powerRankings(fromTables(job.tables, FALLBACK_SIMS, job.seed)))
      } catch (e) {
        reject(e)
      }
    }
    try {
      const worker = new Worker(new URL('../lib/power.worker.ts', import.meta.url), { type: 'module' })
      hold(worker)
      worker.onmessage = (e: MessageEvent<PowerNews>) => {
        if ('share' in e.data) return onShare(e.data.share)
        worker.terminate()
        resolve(e.data.result)
      }
      worker.onerror = () => {
        worker.terminate()
        here()
      }
      worker.postMessage(job)
    } catch {
      here()
    }
  })
}

interface Loaded {
  result: PowerResult
  /** The week whose results Sleeper has yet to post, if any. */
  unofficial: number | null
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
/** His odds week by week. On a bye (null) they stand where they were: a hurt player doesn't come back in a week without a game. */
function oddsAhead(weeks: number[], at: (week: number) => Availability | null): Availability[] {
  const all = weeks.map(at)
  const hurt = all.some((a) => a && a.plays < 1)
  const out: Availability[] = []
  for (const a of all) out.push(a ?? (hurt ? (out.at(-1) ?? { plays: 0, kept: 1 }) : { plays: 1, kept: 1 }))
  return out
}
const pct = (x: number) => (x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

const TIER_COLOR: Record<TeamPower['tier'], string> = {
  Favorite: 'var(--color-up)',
  Contender: 'color-mix(in srgb, var(--color-up) 45%, var(--color-ink))',
  Bubble: 'var(--color-warn)',
  Longshot: 'var(--color-muted)',
  Eliminated: 'var(--color-faint)',
}

export function Rankings({ league, teams, players, currentWeek, meRosterId, mode, onOpenGame, active, live: liveWeek, refresh = 0 }: Props) {
  // The seasons are simulated again when a game goes final (and on the slow beat), not on
  // every tick of a game in progress; each run reads the scores as they stand right then.
  const liveRef = useRef(liveWeek)
  useEffect(() => {
    liveRef.current = liveWeek
  }, [liveWeek])
  const finals = liveWeek?.finals ?? 0
  const haveLive = !!liveWeek
  const shown = useRef(false)
  /** What the result on screen was simulated from: the same inputs again aren't run again. */
  const ranOn = useRef('')
  const [data, setData] = useState<Loaded | null>(null)
  /** The winners bracket, once the season is over and there's nothing left to simulate. */
  const [over, setOver] = useState<BracketMatch[] | null>(null)
  /** How much of the first run is done; null while it's still loading. */
  const [share, setShare] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState<number | null>(meRosterId)
  const { dynasty } = useLongTerm()
  const [preview, setPreview] = useState<PreviewGame | null>(null)
  const [tab, setTab] = useState<'power' | 'outlook' | 'future'>('power')

  const playoffs = useMemo(() => playoffWeeks(league.settings), [league.settings])
  // No games, no playoffs: only strength to rank.
  const chopped = isChopped(league)
  // Sleeper posts a week's results (records, points for) a little before it moves on to the
  // next week. Once it has, the week is in the standings already and isn't played again here.
  const ahead = useMemo(() => weeksAhead(league.settings, currentWeek), [league.settings, currentWeek])
  const { first: firstWeek, ask, played } = ahead
  const weeks = useMemo(() => range(ahead.first, ahead.last), [ahead])

  // Always LAZER's numbers, which know who'll be back when. Only the demo's replay has none.
  const lab = !league.replay
  const { lazer, settled, retry } = useLazer(refresh)
  const gap = lab && settled ? lazerGap(lazer, league.season, ask) : null

  useEffect(() => {
    // A league with every game played needs its bracket, not projections.
    if (!active || (gap && !played) || (lab && !settled)) return
    let live = true
    let worker: Worker | null = null
    const regular = chopped ? [] : weeks.filter((w) => w < playoffs.start)
    const round = roundOfWeek(league.settings, currentWeek)
    const load = (brackets: Brackets | null) =>
      Promise.all([
        // This week's too once it's scored: what a backup is projected without the starter is read from it.
        getWeekProjections(league.season, ask, startsDefenders(league), true),
        Promise.all(regular.map((w) => getPairings(league.league_id, w).catch(() => [] as [number, number][]))),
        brackets,
        // The round's weeks already scored: their points stand.
        Promise.all(
          (round > 0 ? (playoffRounds(league.settings)[round - 1] ?? []) : [])
            .filter((w) => w < firstWeek)
            .map((w) => getMatchupRows(league.league_id, w).catch(() => [])),
        ),
        // How long anyone hurt has been out.
        getAbsences(league.season, currentWeek).catch(() => null),
      ])
    // Once the playoffs start, the real bracket (optional).
    const started = round > 0 || league.status === 'complete'
    ;(started ? loadBrackets(league, firstWeek > playoffs.end ? firstWeek : currentWeek).catch(() => null) : Promise.resolve(null))
      .then((brackets) => {
        const winners = brackets?.winners ?? []
        // Decided, or played and waiting on Sleeper to post it: there's no season left to play.
        const finished = winners.length > 0 && (firstWeek > playoffs.end || finalPlaces(winners) !== null)
        // A bracket that didn't load says nothing new.
        if (live && brackets) setOver(finished ? winners : null)
        if (finished) return null
        if (gap || firstWeek > LAST_NFL_WEEK) throw new Error("The games are over, and the league's results aren't in yet.")
        return load(brackets)
      })
      .then(async (loaded) => {
        if (!loaded) return
        const [theirs, pairings, brackets, prior, absences] = loaded
        const earlier: Record<number, number> = {}
        for (const wk of prior) for (const r of wk) earlier[r.roster_id] = (earlier[r.roster_id] ?? 0) + (r.points ?? 0)
        if (!live) return
        const now = liveRef.current
        const projections = lab ? withOpponents(theirs, lazer!, ask) : theirs
        const scorer = withLive(
          makeScorer(projections, league.scoring_settings, { lazer, players, lab }),
          now && now.week === currentWeek && now.season === league.season ? now : null,
          players,
          league.scoring_settings,
        )
        const posOf = (id: string) => players.get(id)?.pos ?? '?'
        const positionsOf = (id: string) => players.get(id)?.positions ?? []
        const slots = starterSlots(league.roster_positions)
        const bestBall = league.settings.best_ball === 1
        const kickedOff = (id: string) => (scorer.live(id)?.state ?? 'pre') !== 'pre'
        // This week: what each team's locked starters have on the board, what the ones still
        // on the field are expected to add (and how wide that is), and the slots it can still fill.
        const liveWeekNow = scorer.liveWeek !== null && weeks.includes(currentWeek)
        const banked: Record<number, number> = {}
        const openSlots: Record<number, string[]> = {}
        const inPlay: Record<number, { mean: number; sd: number }[]> = {}
        if (liveWeekNow && !bestBall)
          for (const t of teams) {
            const lu = lineupAt(t.active, currentWeek, { slots, points: scorer.points, positionsOf, lock: weekLock(scorer, t) })
            const locked = lu.slots.filter((s) => s.playerId && kickedOff(s.playerId))
            banked[t.rosterId] = 0
            inPlay[t.rosterId] = []
            for (const s of locked) {
              const lv = scorer.live(s.playerId!)!
              // Still to come: the gap between where he stands and where he's on pace to finish.
              const toCome = lv.state === 'live' ? Math.max(0, s.points - lv.actual) : 0
              banked[t.rosterId] += s.points - toCome
              if (toCome > 0) inPlay[t.rosterId].push({ mean: toCome, sd: scoreSd(lv.proj, posOf(s.playerId!)) * Math.sqrt(lv.game.left) })
            }
            openSlots[t.rosterId] = lu.slots.filter((s) => !locked.includes(s)).map((s) => s.slot)
          }
        // Best ball has no locks, but a game that's been played is a fact: pin it.
        const fixed: Record<string, number> = {}
        if (liveWeekNow && bestBall)
          for (const id of teams.flatMap((t) => [...t.active, ...t.reserve])) if (kickedOff(id)) fixed[id] = scorer.points(id, currentWeek)
        // The same numbers as every other page, except that the sim plays out a hurt player's odds of a return itself:
        // it gets what he'd score at full health, and the odds apart, so they're counted once.
        const { covers } = lab ? scorer : availabilityOn(scorer, players, currentWeek, absences, now && now.week === currentWeek ? now : null)
        const points: typeof scorer.points = (id, w) => {
          const a = lab && !(w === currentWeek && kickedOff(id)) ? scorer.availability!(id, w) : null
          return a && a.plays * a.kept < 1 ? scorer.detail(id, w)!.healthy : scorer.points(id, w) + (covers?.(id, w) ?? 0)
        }
        // A streamer has to have a game left to play.
        const available: typeof scorer.points = (id, w) => (w === scorer.liveWeek && kickedOff(id) ? 0 : points(id, w))
        const rostered = new Set(teams.flatMap((t) => [...t.active, ...t.reserve, ...t.taxi]))
        const freeAgents = [...projections.keys()].filter((id) => !rostered.has(id) && players.get(id)?.team)
        const ids = teams.map((t) => t.rosterId)
        const scheduled = pairings.some((p) => p.length > 0)
        const schedule = new Map(regular.map((w, i) => [w, scheduled ? pairings[i] : roundRobin(ids, w)]))
        // Who's hurt now, and for how long: the sim brings each back at the measured rate.
        const liveStats = now && now.week === currentWeek ? now.stats : null
        const missed = missedOf(absences, players, currentWeek)
        const injured: NonNullable<PowerInput['injured']> = {}
        for (const id of rostered) {
          const start = injuryStart(players.get(id), missed(id), {
            started: kickedOff(id),
            played: kickedOff(id) && (liveStats?.get(id)?.gp ?? 0) > 0,
          })
          const carried = !!players.get(id)?.week?.carried
          const from = currentWeek + (carried ? 0 : 1)
          const last = weeks[weeks.length - 1]
          const ahead = lab ? oddsAhead(range(from, last), (w) => (projections.get(id)?.[w] === null ? null : scorer.availability!(id, w))) : start && outlook(start, posOf(id), last - from + 1)
          if (!ahead || (lab ? ahead.every((a) => a.plays >= 1 && a.kept >= 1) : !start)) continue
          injured[id] = { first: ahead[0]?.plays ?? start?.first ?? 1, missed: start?.missed ?? (kickedOff(id) ? 0 : 1), ir: !!start?.ir, ahead, carried, ...(lab && { known: true }) }
        }
        const input: PowerInput = {
          teams,
          slots,
          weeks,
          points,
          posOf,
          positionsOf,
          replacement: replacementLevels(weeks, freeAgents, available, posOf),
          schedule,
          playoffStart: chopped ? 0 : playoffs.start,
          playoffTeams: Number(league.settings.playoff_teams) || 6,
          playoffRounds: playoffRounds(league.settings),
          medianGame: league.settings.league_average_match === 1,
          bestBall,
          liveBracket: brackets?.winners.length
            ? { matches: brackets.winners, round, seeds: Object.fromEntries(playoffSeeds(brackets.winners, standingOrder(teams)) ?? []) }
            : null,
          roundBanked: earlier,
          live: !liveWeekNow
            ? null
            : bestBall
              ? { week: currentWeek, banked: {}, open: {}, started: [], fixed }
              : { week: currentWeek, banked, open: openSlots, inPlay, started: teams.flatMap((t) => [...t.active, ...t.reserve]).filter(kickedOff) },
          injured,
          scored: firstWeek > currentWeek,
        }
        const tables = toTables(input)
        const key = JSON.stringify(tables)
        if (key === ranOn.current) return
        const result = await simulate({ tables, sims: SIMS, seed: hashSeed(league.league_id), budget: BUDGET_MS }, (w) => (worker = w), (x) => live && !shown.current && setShare(x))
        if (!live) return
        ranOn.current = key
        shown.current = true
        setError(null)
        setData({ result, unofficial: unofficialWeek(brackets) })
      })
      // A re-run that fails leaves the rankings on screen alone.
      .catch((e: Error) => live && !shown.current && setError(e.message || 'Could not load projections'))
    return () => {
      live = false
      worker?.terminate()
    }
  }, [league, teams, players, weeks, firstWeek, currentWeek, chopped, playoffs.start, playoffs.end, attempt, finals, haveLive, refresh, active, lab, lazer, gap, settled, ask, played])

  const arrived = useArrived(!!data || !!over)
  if (over && arrived)
    return (
      <div className="space-y-6">
        <FinishedSeason winners={over} teams={teams} meRosterId={meRosterId} />
        <LongTermTeams teams={teams} players={players} meRosterId={meRosterId} />
      </div>
    )
  if (gap && !played) return <NoNumbers gap={gap} without="Power rankings only work with LAZER's projections." retry={retry} sleeper={false} />
  if (error)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        <p className="text-[13px] text-down">Couldn't build the rankings. {plainError(error)}</p>
        <button
          type="button"
          onClick={() => {
            setError(null)
            setAttempt((a) => a + 1)
          }}
          className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line"
        >
          Try again
        </button>
      </div>
    )
  if (!data || !arrived)
    return (
      <Loader
        id="power"
        done={!!data || !!over}
        bones={8}
        steps={[
          { says: ["Loading every team's roster and schedule…", 'Projecting every week left…'], done: share !== null },
          {
            says: chopped
              ? ['Playing out the rest of the season…', 'Bringing hurt players back at the usual rate…', 'Ranking every team…']
              : ['Playing out the rest of the season, thousands of times…', 'Bringing hurt players back at the usual rate…', 'Playing the playoffs…', 'Counting the titles…'],
            done: share ?? 0,
          },
        ]}
      />
    )

  const { result } = data
  const byId = new Map(teams.map((t) => [t.rosterId, t]))
  const powers = result.teams.map((t) => t.power)
  const lo = Math.min(...powers)
  const hi = Math.max(...powers)
  const mine = result.teams.find((t) => t.rosterId === meRosterId)
  const hasOdds = result.teams[0]?.playoffPct != null
  const inPlayoffs = !!result.live
  // A phone has room for one chance: making the playoffs, then winning the title once they're on.
  const grid = `grid items-center gap-x-2 lg:gap-x-3 ${
    inPlayoffs
      ? 'grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_2.5rem] lg:grid-cols-[2rem_minmax(0,1fr)_9rem_minmax(0,11rem)_4rem_5.5rem]'
      : hasOdds
        ? 'grid-cols-[1.5rem_minmax(0,1fr)_3rem_3.25rem] lg:grid-cols-[2rem_minmax(0,1fr)_9rem_minmax(0,11rem)_4rem_4rem_5.5rem]'
        : 'grid-cols-[1.5rem_minmax(0,1fr)_3rem_3.25rem] lg:grid-cols-[2rem_minmax(0,1fr)_9rem_minmax(0,11rem)]'
  }`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="text-xl font-bold">Power rankings</h2>
          <p hidden={tab === 'future'} className="mt-0.5 text-[12.5px] text-muted">
            Rest of season, {result.ahead.length > 1 ? `Weeks\u00a0${result.ahead[0]}–${result.ahead[result.ahead.length - 1]}` : `Week\u00a0${result.ahead[0]}`}, from {result.sims.toLocaleString()} simulated seasons on{' '}
            {lab ? 'LAZER projections' : `Sleeper's projections from Week ${league.replay}`}
            {league.settings.best_ball === 1
              ? '. Whoever scores most counts each week, so points run higher than on My team.'
              : '. Injuries are played out too, so points run a little lower than on My team.'}
            {result.ahead.length < result.weeks.length && !chopped && ` Week\u00a0${currentWeek}'s points count toward the odds, not the rankings.`}
            {inPlayoffs && ' Win chances here are simulated, so they can differ from Matchup’s.'}
            {data.unofficial && ` ${unofficialNote(data.unofficial)}`}
          </p>
          {lab && <div className="mt-1"><ProjectionNote mode="lab" /></div>}
        </div>
        {mine && tab !== 'future' && (
          <div className="rounded-xl bg-panel px-4 py-2.5 text-[13px] ring-1 ring-transparent">
            You're <span className="font-bold text-brand">{ordinal(mine.rank)}</span> strongest of {result.teams.length} teams
            {inPlayoffs ? (
              mine.alive ? (
                <>
                  , <span className="tabular font-semibold">{pct(mine.titlePct ?? 0)}</span> to win the title
                </>
              ) : (
                <>, {mine.playoffPct ? 'eliminated from the playoffs' : 'missed the playoffs'}</>
              )
            ) : (
              mine.playoffPct != null && (
                <>
                  , <span className="tabular font-semibold">{pct(mine.playoffPct)}</span> to make the playoffs,{' '}
                  <span className="tabular font-semibold">{pct(mine.titlePct ?? 0)}</span> to win it
                </>
              )
            )}
          </div>
        )}
      </div>

      <div className={`max-w-full overflow-x-auto rounded-full bg-panel-2 p-1 ring-1 ring-line ${chopped && !dynasty ? 'hidden' : 'flex sm:inline-flex'}`} role="tablist">
        {(
          [
            ['power', 'Power rankings'],
            ['outlook', 'Standings & bracket'],
            ['future', 'Long-term'],
          ] as const
        ).filter(([id]) => (id === 'future' ? dynasty : id === 'power' || !chopped)).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex-1 rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition max-sm:px-2 sm:flex-none sm:whitespace-nowrap ${
              tab === id ? 'bg-panel-3 text-ink ring-1 ring-faint/60' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'future' && <LongTermTeams teams={teams} players={players} meRosterId={meRosterId} />}
      {tab === 'outlook' && <Outlook result={result} teams={byId} meRosterId={meRosterId} currentWeek={currentWeek} onOpenGame={onOpenGame} onPreview={setPreview} />}
      {preview && (
        <GamePreview game={preview} league={league} teams={teams} players={players} currentWeek={currentWeek} meRosterId={meRosterId} mode={mode} live={liveWeek} refresh={refresh} onClose={() => setPreview(null)} />
      )}

      <div data-tour="power" className={`overflow-hidden rounded-2xl bg-panel ${tab === 'power' ? '' : 'hidden'}`}>
        <div className={`${grid} border-b border-line px-3 py-2.5 text-[12px] font-semibold text-muted sm:px-4`}>
          <span>#</span>
          <span>Team</span>
          <span className="text-right whitespace-nowrap lg:text-left">Pts / wk</span>
          <span className="hidden lg:block">Position ranks</span>
          {hasOdds && (
            <>
              {!inPlayoffs && <span className="text-right">Playoffs</span>}
              <span className={`text-right ${inPlayoffs ? '' : 'hidden lg:block'}`}>Title</span>
              <span className="hidden text-right lg:block" title={inPlayoffs ? 'Chance of winning this round (a bye counts as through)' : undefined}>
                {inPlayoffs ? 'This round' : 'Proj. record'}
              </span>
            </>
          )}
          {!hasOdds && <span className="lg:hidden" />}
        </div>
        {result.teams.map((t) => {
          const team = byId.get(t.rosterId)!
          const isMe = t.rosterId === meRosterId
          const isOpen = open === t.rosterId
          const fill = hi > lo ? 18 + (82 * (t.power - lo)) / (hi - lo) : 100
          return (
            <div key={t.rosterId} className={`border-b border-line last:border-b-0 ${isMe ? 'bg-brand/[0.06]' : ''}`}>
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : t.rosterId)}
                aria-expanded={isOpen}
                className={`${grid} w-full px-3 py-3 text-left transition hover:bg-panel-2 sm:px-4`}
              >
                <span className="tabular text-[15px] font-bold" style={{ color: TIER_COLOR[t.tier] }}>
                  {t.rank}
                </span>
                <span className="flex min-w-0 items-center gap-2.5">
                  <TeamAvatar url={team.avatarUrl} name={team.name} size={32} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-1.5">
                      <span className="min-w-0 break-words text-[14px] font-semibold">{team.name}</span>
                      {isMe && <span className="shrink-0 rounded bg-brand/20 px-1.5 text-[10px] font-bold text-brand">YOU</span>}
                    </span>
                    <Dots className="text-[11.5px] text-muted">
                      {!chopped && `${team.record.wins}-${team.record.losses}${team.record.ties ? `-${team.record.ties}` : ''}`}
                      <span style={{ color: TIER_COLOR[t.tier] }}>{inPlayoffs && !t.playoffPct ? 'Missed playoffs' : t.tier}</span>
                    </Dots>
                  </span>
                </span>
                <span className="flex items-center justify-end gap-2.5 lg:justify-start">
                  <span className="tabular text-[14px] font-semibold">{fmt1(t.power)}</span>
                  <span className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3 lg:block">
                    <span className="block h-full rounded-full" style={{ width: `${fill}%`, background: TIER_COLOR[t.tier] }} />
                  </span>
                </span>
                <span className="hidden gap-1 lg:flex">
                  {result.positions.map((pos) => (
                    <RankChip key={pos} pos={pos} rank={t.positions[pos].rank} of={result.teams.length} />
                  ))}
                </span>
                {hasOdds ? (
                  <>
                    {!inPlayoffs && <span className="tabular text-right text-[13.5px] font-semibold">{pct(t.playoffPct ?? 0)}</span>}
                    <span className={`tabular text-right text-[13.5px] font-semibold ${!inPlayoffs ? 'hidden lg:block' : t.alive ? '' : 'text-faint'}`}>
                      {inPlayoffs && !t.alive ? '–' : pct(t.titlePct ?? 0)}
                    </span>
                    <span className="tabular hidden text-right text-[13px] text-muted lg:block">
                      {inPlayoffs
                        ? t.alive && t.advance
                          ? pct(t.advance[result.live!.round - 1] ?? 0)
                          : '–'
                        : t.projected
                          ? `${fmt1(t.projected.wins)}-${fmt1(t.projected.losses)}`
                          : '–'}
                    </span>
                  </>
                ) : (
                  <span className="lg:hidden" />
                )}
              </button>
              {isOpen && <TeamDetail t={t} result={result} players={players} />}
            </div>
          )
        })}
      </div>

      <p className="text-[11.5px] leading-relaxed text-faint">
        Each season is played out week by week: injuries knock players out (and keep them out) at the rates starters have
        actually missed games, every team starts its best available lineup with a free agent to fill in, and scores
        land around the projection with each position's real week-to-week swing. Points per week is the average of all
        of it, so depth counts.{' '}
        {inPlayoffs ? (
          <>
            Title odds play out the rest of Sleeper's bracket, with results so far standing and this week's points already
            on the board counted. Eliminated teams are out of the title race, whatever their strength.
          </>
        ) : chopped ? null : (
          <>
            Playoff and title odds add the record so far, the remaining schedule
            {league.settings.league_average_match === 1 ? ', the weekly median game' : ''} and the bracket.
          </>
        )}{' '}
        It always runs on LAZER projections, whichever you've picked in Settings.
      </p>
    </div>
  )
}

function RankChip({ pos, rank, of }: { pos: string; rank: number; of: number }) {
  const third = Math.max(1, Math.round(of / 3))
  const color = rank <= third ? 'var(--color-up)' : rank > of - third ? 'var(--color-warn)' : 'var(--color-muted)'
  return (
    <span
      className="tabular inline-flex items-baseline gap-1 rounded-md bg-panel-3 px-1.5 py-1 text-[11px] font-semibold"
      title={`${pos}: ${ordinal(rank)} of ${of}`}
    >
      <span className="text-[9.5px] text-faint">{pos}</span>
      <span style={{ color }}>{rank}</span>
    </span>
  )
}

function TeamDetail({ t, result, players }: { t: TeamPower; result: PowerResult; players: Map<string, Player> }) {
  const all = result.teams.flatMap((x) => x.weekly)
  const top = Math.max(...all)
  const floor = Math.min(...all) * 0.8
  return (
    <div className="pop-in grid gap-5 border-t border-line/60 bg-panel-2/50 px-4 py-4 md:grid-cols-3">
      <div>
        <div className="mb-2 text-[12px] font-semibold text-muted">Best players, expected pts / game</div>
        <ul className="space-y-1.5">
          {t.core.map((c) => {
            const p = players.get(c.id)
            return (
              <li key={c.id} className="flex items-center gap-2 text-[13px]">
                <PlayerAvatar id={c.id} pos={p?.pos ?? '?'} size={26} />
                <span className="min-w-0 flex-1 break-words">
                  {shortName(p, c.id)} <span className="text-[11px]"><PosText pos={p?.pos ?? '?'} /></span>
                </span>
                <span className="tabular font-semibold">{fmt1(c.avg)}</span>
              </li>
            )
          })}
        </ul>
      </div>
      <div>
        <div className="mb-2 text-[12px] font-semibold text-muted">Starters by position, pts / wk</div>
        <ul className="space-y-1.5">
          {result.positions.map((pos) => {
            const mine = t.positions[pos]
            const best = Math.max(...result.teams.map((x) => x.positions[pos].value))
            return (
              <li key={pos} className="flex items-center gap-2 text-[13px]">
                <span className="w-7 text-[11.5px]"><PosText pos={pos} /></span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3">
                  <span className="block h-full rounded-full bg-muted" style={{ width: `${best > 0 ? (100 * mine.value) / best : 0}%` }} />
                </span>
                <span className="tabular w-10 text-right font-semibold">{fmt1(mine.value)}</span>
                <span className="tabular w-9 text-right text-[11.5px] text-muted">{ordinal(mine.rank)}</span>
              </li>
            )
          })}
        </ul>
        <p className="mt-3 text-[12px] text-muted">
          <span className="tabular font-semibold text-ink">{signed(t.vsAvg, 1)}</span> pts a week against the league average
        </p>
      </div>
      <div>
        <div className="mb-2 text-[12px] font-semibold text-muted">Expected score by week</div>
        <div className="flex h-24 items-end gap-1.5">
          {result.weeks.map((w, i) => (
            <div key={w} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="tabular text-[10.5px] text-muted">{Math.round(t.weekly[i])}</span>
              <span
                className="w-full rounded-t bg-brand/70"
                style={{ height: `${Math.max(6, (100 * (t.weekly[i] - floor)) / Math.max(1, top - floor)) * 0.6}%` }}
              />
              <span className="tabular text-[10px] text-faint">W{w}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

