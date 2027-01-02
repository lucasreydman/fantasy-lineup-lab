import { Arrow, Picker } from './Picker'
import { teamChoice } from './teamChoice'
import { FieldBar } from './FieldBar'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { lineupAt, SLOT_LABEL, starterSlots } from '../lib/lineup'
import { describeStatus, playoffSeeds, seasonStatus, standingOrder, TONE_CLASS, unofficialNote } from '../lib/bracket'
import { playerFlags, unsaid } from '../lib/flags'
import { gameLabel, type LiveWeek } from '../lib/live'
import { chopFor, chopLabel, chopTone } from '../lib/chopped'
import { useSubPicks } from '../lib/autoSubs'
import { gameFor, winLabel, withLineups } from '../lib/liveMatchup'
import { shownGain, tossUp, type RosterStep, type Swap } from '../lib/moves'
import { keepWorth } from '../lib/dynasty'
import { useLongTerm } from '../lib/useLongTerm'
import { firstLock, INACTIVES_MS, leagueNumbers, newsLate, sharedTeam, sitsOut, teamNow, tooClose } from '../lib/myTeam'
import type { Plan } from '../lib/plan'
import { weekNumbers, withNews, type ProjectionMode } from '../lib/scoring'
import { isChopped, playoffWeeks, tradesOpen } from '../lib/season'
import { carryPairs, getMatchupRows, pairRows } from '../lib/sleeper'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { pointsSoFar, roundWeeksOf, useDrops, useLiveWeek } from '../lib/useLiveWeek'
import { useLeagueBoard } from '../lib/useProjections'
import type { SharedPickups } from '../lib/trade'
import { BEST_BALL_LOW, Card, Empty, LostForGood, WeekNav, Who } from './bits'
import { NumberKeyButton } from './NumberKey'
import { weatherAt } from '../lib/lazer'
import { BoardSheet, opponentOf } from './BoardSheet'
import { WeatherMark } from './Weather'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { WhyButton } from './PlayerPicks'
import { shortName } from './PlayerRow'
import { CompareSwitch, VsSleeper } from './Compare'
import { NoNumbers, PlainRoster } from './NoNumbers'
import { ProjectionNote } from './ProjectionNote'
import { plainError } from '../lib/links'
import { Dots, fmt1, gainOf, glue, GradeChip, InjuryTag, kickLabel, PlayerAvatar, PosText, PracticeNote, signed, SlotBadge, solid, TeamAvatar, tierColor } from './ui'

interface Props {
  league: League
  teams: Team[]
  /** The whole league: a chopped one's `teams` are only those still in. */
  everyone: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  onNavigate: (view: 'trade' | 'players' | 'power' | 'matchup') => void
  /** The tab is on screen: only then does it keep refreshing the week's matchups during games. */
  active: boolean
  /** Hands your own pickups to the rest of the app, so every tab shows the same list. */
  onMyPickups?: (p: SharedPickups) => void
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, lines) should be fetched again. */
  refresh?: number
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
/** Where a team's points put it in the league, said so it can't be taken for the standings. */
const placeOf = (rank: number, n: number) => `${rank === 1 ? '' : `${ordinal(rank)} `}highest of ${n} teams`
/** A share of the weeks left: 100% only when it's certain. */
const pct = (x: number) => (x >= 1 ? '100%' : x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

export function MyTeam({ league, teams: rostered, everyone, players, currentWeek, meRosterId, mode, onNavigate, live, refresh, active, onMyPickups }: Props) {
  const [teamId, setTeamId] = useState(meRosterId)
  const [card, setCard] = useState<string | null>(null)
  // The week the lineup and bench show, when it isn't the one the page opens on: earlier ones as played, later ones projected.
  const [picked, setPicked] = useState<number | null>(null)
  const [pastRows, setPastRows] = useState<{ week: number; rows: MatchupRow[] | null; also: Map<number, number>; roundOver: boolean } | null>(null)
  useEffect(() => {
    if (picked === null || picked >= currentWeek) return
    const viewWeek = picked
    let gone = false
    // A two-week playoff round is one game: its other week's points count too, and Sleeper only pairs the first.
    const round = roundWeeksOf(league.settings, viewWeek)
    const others = round.filter((w) => w !== viewWeek && w < currentWeek)
    Promise.all([viewWeek, ...others].map((w) => getMatchupRows(league.league_id, w))).then(
      ([rows, ...rest]) =>
        !gone && setPastRows({ week: viewWeek, rows: carryPairs(rows, others[0] < viewWeek ? rest[0] : undefined), also: pointsSoFar(rest), roundOver: round.every((w) => w < currentWeek) }),
      () => !gone && setPastRows({ week: viewWeek, rows: null, also: new Map(), roundOver: true }),
    )
    return () => {
      gone = true
    }
  }, [picked, currentWeek, league.league_id, league.settings])
  const closeCard = useCallback(() => setCard(null), [])

  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const firstWeek = Math.min(currentWeek, Number(league.settings.start_week) || 1)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  // Rankings rate everyone on the same games (see rankPlayers' `left`): a rate per game from what's
  // still to be played, over every game from this week on.
  const rankWeeks = rosWeeks
  const { board, error, gap, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode, live, refresh)
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])
  const bestBall = league.settings.best_ball === 1

  const shownId = (rostered.find((t) => t.rosterId === teamId) ?? rostered[0]).rosterId

  // The week's matchups from Sleeper (pairings, the playoff brackets, the earlier week of a
  // two-week round) and in-game news for this team and whoever it plays.
  const teamOf = useCallback((id: string) => players.get(id)?.team, [players])
  const focusOf = useCallback(
    (r: MatchupRow[]) => pairRows(r).find((p) => p.includes(shownId)) ?? [shownId],
    [shownId],
  )
  const week = useLiveWeek(league, currentWeek, active, focusOf, teamOf, live)
  const { dropped, failed: dropsFailed } = useDrops(league.league_id, currentWeek, week.updated)
  const subs = useSubPicks(league.league_id, currentWeek)
  // The lineups everyone has set, as the Matchup tab reads them.
  const teams = useMemo(() => withLineups(rostered, week.rows), [rostered, week.rows])
  /** Before they're in, the list would open on last week's lineup. */
  const lineupsIn = !!week.rows || !!week.error
  const team = teams.find((t) => t.rosterId === shownId)!
  const isMe = shownId === meRosterId
  const { brackets } = week
  const pairings = useMemo(() => (week.rows ? pairRows(week.rows) : []), [week.rows])

  const status = brackets ? seasonStatus(team.rosterId, brackets, league.settings, currentWeek) : null
  const nameOf = (id: number) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`
  const statusText = status && status.kind !== 'regular' ? describeStatus(status, nameOf, brackets ?? undefined) : null
  // On a bye, knocked out, or done: this week's lineup doesn't count for anything.
  const noGame = sitsOut(status)
  const seeds = useMemo(() => (brackets ? playoffSeeds(brackets.winners, standingOrder(teams)) : null), [brackets, teams])

  // League-wide numbers: every team's best lineup each week, position strength, and player ranks.
  const leagueView = useMemo(
    () => board && leagueNumbers({ league, teams, players, currentWeek, rosWeeks, rankWeeks, slots, bestBall, board, live }),
    [board, players, slots, teams, currentWeek, rosWeeks, rankWeeks, bestBall, league, live],
  )

  // A chopped league has no game: the chance of being the lowest score, as the Matchup tab has it.
  const chop = useMemo(
    () => (isChopped(league) && board && week.rows ? chopFor(everyone, { ...week, league, players, week: currentWeek, board, rows: week.rows, subs }) : null),
    [board, week, everyone, league, players, currentWeek, subs],
  )
  const chopped = chop?.teams.find((x) => x.side.team.rosterId === team.rosterId)?.chance ?? null
  const field = chop?.teams.length ?? null

  // Dynasty: who to drop depends on what he's worth later, so the list waits for that.
  const future = useLongTerm()
  const keep = useMemo(() => (future.data ? keepWorth(future.data.snap, league.roster_positions) : undefined), [future.data, league.roster_positions])
  const mine = useMemo(
    () =>
      board && leagueView && future.settled
        ? teamNow({ league, team, teams, players, currentWeek, rosWeeks, slots, bestBall, board, leagueView, pairings, week, brackets, status, seeds, noGame, live, chopped, field, keep, dropped })
        : null,
    [board, leagueView, team, teams, players, currentWeek, rosWeeks, slots, league, pairings, week, brackets, status, seeds, noGame, live, bestBall, chopped, field, keep, dropped, future.settled],
  )

  // Once the week is final the page opens on the next one.
  const openWeek = mine?.todo.forWeek ?? currentWeek
  const viewWeek = picked ?? openWeek
  const setViewWeek = (w: number) => setPicked(w === openWeek ? null : w)

  // This week's game as the Matchup tab has it: both lineups as set in Sleeper.
  const game = useMemo(() => {
    const pair = pairings.find((p) => p.includes(team.rosterId))
    const opp = pair && teams.find((t) => t.rosterId !== team.rosterId && pair.includes(t.rosterId))
    return board && week.rows && opp ? gameFor([team, opp], { ...week, league, players, week: currentWeek, board, rows: week.rows, subs }) : null
  }, [board, week, pairings, team, teams, league, players, currentWeek, subs])

  // Another week's lineup: what was started and scored for one already played, the best projected one for one to come.
  const other = useMemo(() => {
    if (!board || !leagueView || viewWeek === currentWeek) return null
    if (viewWeek > currentWeek) {
      // Players due back from the IR slot by then are in, and the cut that makes room for each is out.
      const back = (mine?.ir.returns ?? []).filter((r) => r.week <= viewWeek)
      const cut = new Set(back.flatMap((r) => (r.drop ? [r.drop] : [])))
      const ids = [...(mine?.laterRoster ?? team.active).filter((id) => !cut.has(id)), ...back.map((r) => r.id)]
      const lu = lineupAt(ids, viewWeek, { slots, points: board.scorer.points, positionsOf: leagueView.positionsOf, lock: null })
      return { kind: 'future' as const, lineup: lu, back }
    }
    if (!pastRows || pastRows.week !== viewWeek) return { kind: 'loading' as const }
    if (!pastRows.rows) return { kind: 'error' as const }
    const row = pastRows.rows.find((r) => r.roster_id === team.rosterId)
    const starters = row?.starters ?? []
    if (!row || !starters.some((id) => id && id !== '0')) return { kind: 'none' as const }
    const pts = row.players_points ?? {}
    const scored = (id: string) => pts[id] ?? 0
    const started = new Set(starters)
    // Taxi players can't be started. Sleeper keeps only today's taxi list, so that's the one used.
    const could = (row.players ?? []).filter((id) => started.has(id) || !team.taxi.includes(id))
    const bench = could.filter((id) => !started.has(id)).sort((a, b) => scored(b) - scored(a))
    const total = row.points ?? starters.reduce((sum, id) => sum + scored(id), 0)
    const oppRow = row.matchup_id != null ? pastRows.rows.find((r) => r.matchup_id === row.matchup_id && r.roster_id !== row.roster_id) : undefined
    const oppTeam = oppRow ? teams.find((t) => t.rosterId === oppRow.roster_id) : undefined
    // The best lineup the roster had, knowing the scores: what the bench left behind.
    const best = lineupAt(could, viewWeek, { slots, points: scored, positionsOf: leagueView.positionsOf, lock: null }).total
    return {
      kind: 'past' as const,
      slots: slots.map((slot, i) => ({ slot, playerId: starters[i] && starters[i] !== '0' ? starters[i] : null })),
      bench,
      scored,
      total,
      best,
      noTaxi: could.length < (row.players ?? []).length,
      opp: oppTeam && oppRow
        ? {
            team: oppTeam,
            ours: total + (pastRows.also.get(row.roster_id) ?? 0),
            theirs: (oppRow.points ?? 0) + (pastRows.also.get(oppRow.roster_id) ?? 0),
            over: pastRows.roundOver,
            twoWeeks: pastRows.also.size > 0,
          }
        : null,
    }
  }, [board, leagueView, viewWeek, currentWeek, team, teams, slots, pastRows, mine])

  // Who's ahead of a player at his position on his NFL team and hurt: cut him and you may cut the next man up.
  const depth = useMemo(() => {
    const out = new Map<string, Player[]>()
    for (const p of players.values()) {
      if (!p.team || !['Out', 'Doubtful', 'Questionable'].includes(p.injury ?? '')) continue
      const key = `${p.team}-${p.pos}`
      out.set(key, [...(out.get(key) ?? []), p])
    }
    return out
  }, [players])
  const cutRisk = useCallback(
    (id: string, week: number): Player[] => {
      const p = players.get(id)
      if (!p?.team || !board) return []
      // Healthy projections: the question is whose job it is when everyone's fit.
      const healthy = (x: string) => {
        const a = board.scorer.availability?.(x, week)
        const raw = board.scorer.proj(x, week)
        return a && a.plays * a.kept > 0.01 && a.plays < 1 ? raw / (a.plays * a.kept) : raw
      }
      const his = board.scorer.proj(id, week)
      return (depth.get(`${p.team}-${p.pos}`) ?? []).filter((x) => x.id !== id && healthy(x.id) > his)
    },
    [players, depth, board],
  )

  /** Who's inactive in the cut's game is only named after `by`, when the cut has to be made. */
  const cutBlind = useCallback((id: string, by: number | null) => newsLate(board?.scorer.live(id)?.game.kickoff, by), [board])

  // Your own list (not another team's you're looking at) goes to the Players tab too.
  useEffect(() => {
    if (!mine || !lineupsIn || !onMyPickups || team.rosterId !== meRosterId) return
    onMyPickups({
      leagueId: league.league_id,
      rosterId: meRosterId,
      weeks: mine.liveWeeks,
      weights: Object.fromEntries(mine.weights),
      weighted: mine.weighted,
      anyway: mine.anyway,
      note: [mine.note, mine.either].filter(Boolean).join(' '),
      forGood: mine.lastGame ? { game: mine.lastGame, ids: [...(mine.anyway?.drops ?? []), ...mine.pickups.flatMap((x) => x.drops)].filter(mine.forGood) } : null,
      list: mine.pickups.map((x) => ({
        id: x.id, net: x.net, drops: x.drops, toIr: x.toIr,
        wait: [...new Set(x.drops.flatMap((id) => cutRisk(id, mine.liveWeeks[0]).map((p) => p.id)))], late: x.drops.some((id) => cutBlind(id, x.by)),
      })),
      team: sharedTeam(mine, team, { noGame, bestBall, factorOf: week.factorOf, points: (id) => board!.scorer.points(id, currentWeek) }),
    })
  }, [mine, lineupsIn, cutRisk, cutBlind, onMyPickups, team, meRosterId, league.league_id, noGame, bestBall, week.factorOf, board, currentWeek])

  const ready = !!board && !!leagueView && !!mine && lineupsIn
  const arrived = useArrived(ready)
  if (gap)
    return (
      <div className="space-y-4">
        <NoNumbers gap={gap} without="Your best lineup, pickups and win chance need projections. Your lineup and live scores are below." retry={retry} />
        <PlainRoster league={league} team={team} players={players} live={live} row={week.rows?.find((r) => r.roster_id === team.rosterId)} earlier={week.earlier.get(team.rosterId)} me={isMe} />
      </div>
    )
  if (error)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        <p className="text-[13px] text-down">Couldn't load your team. {plainError(error)}</p>
        <button type="button" onClick={retry} className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
          Try again
        </button>
      </div>
    )
  if (!board || !leagueView || !mine || !arrived)
    return (
      <Loader
        id="team"
        done={ready}
        bones={6}
        steps={[
          { says: [`Loading Week ${currentWeek} projections…`, 'Scoring every player your league’s way…', 'Looking ahead to the rest of the season…'], done: !!board },
          { says: ['Checking the lineup you set in Sleeper…', 'Finding your best lineup…', 'Searching free agents for upgrades…'], done: lineupsIn },
        ]}
      />
    )

  const n = teams.length
  const { restWeeks } = leagueView
  const weeksLabel = restWeeks.length > 1 ? `Weeks ${restWeeks[0]}–${restWeeks[restWeeks.length - 1]}` : `Week ${restWeeks[0]}`
  /** This week is all that's left, so the rest of the season would only repeat it. */
  const lastOne = restWeeks.length === 1 && restWeeks[0] === currentWeek
  const rankTone = (rank: number) => (rank <= Math.max(1, Math.round(n / 3)) ? 'text-up' : rank > n - Math.max(1, Math.round(n / 3)) ? 'text-warn' : 'text-ink')
  const playedThisSeason = team.record.wins + team.record.losses + team.record.ties > 0
  const [us, them] = game?.sides ?? []
  const usThem = (a: number, b: number) => `${isMe ? 'you' : 'this team'} ${fmt1(a)}, opponent ${fmt1(b)}`
  const chopAt = chop ? chop.teams.findIndex((x) => x.side.team.rosterId === team.rosterId) : -1
  const atRisk = chop?.teams[chopAt]
  // Every starter's game is over: the number on the board is the week's score.
  const weekDone = mine.now.started && mine.now.toPlay === 0 && mine.now.playing === 0
  const leftNote = (s: { toPlay: number; playing: number }) =>
    [s.playing ? `${s.playing} playing now` : '', s.toPlay ? `${s.toPlay} still to play` : ''].filter(Boolean).join(', ') || 'everyone has played'

  /** His chance to play a later week, when it's short of certain. */
  const playOdds = (id: string, w: number) => {
    const plays = w > currentWeek ? board.scorer.availability?.(id, w).plays : undefined
    return plays !== undefined && plays < 0.995 ? plays : null
  }

  /** A player's line for `w`: `actual` is what he scored, for a week already played. */
  const row = (id: string, slot: string, w = currentWeek, actual?: number) => {
    const p = players.get(id)
    const pos = p?.pos ?? '?'
    const pts = actual ?? board.scorer.points(id, w)
    const opp = actual === undefined ? opponentOf(board.projections.get(id), w) : null
    const r = leagueView.ranks.byId.get(id)
    const at = w === currentWeek ? board.scorer.live(id) : null
    const lv = at && withNews(at, week.factorOf(id))
    const odds = actual === undefined ? playOdds(id, w) : null
    const sleeper = actual === undefined && opp !== 'BYE' ? board.scorer.detail(id, w)?.sleeper : undefined
    const when = lv ? gameLabel(lv.game) : ''
    const flags = actual === undefined ? unsaid(playerFlags(p, { currentWeek, rosWeeks, points: board.scorer.proj, proj: board.projections.get(id) }), p) : []
    return (
      <button
        key={id}
        type="button"
        onClick={() => setCard(id)}
        className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_3.5rem] items-center gap-x-2.5 border-b border-line/60 px-3 py-2 text-left transition last:border-b-0 hover:bg-panel-2 sm:px-4 md:grid-cols-[auto_auto_minmax(0,1fr)_6.75rem_3rem_4rem_3.5rem]"
      >
        <SlotBadge slot={slot} />
        <PlayerAvatar id={id} pos={pos} size={32} />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-1.5 text-[13.5px] font-semibold">
            <span className="min-w-0">
              {shortName(p, id)}
              <InjuryTag player={p} />
            </span>
            {r && <span className="flex md:hidden"><GradeChip pos={r.pos} grade={r.grade} shade={r.shade} compact /></span>}
          </span>
          <Dots className="text-[11px] text-muted">
            <span>
              <PosText pos={pos} />
              {r && <span className="tabular md:hidden">{r.posRank}</span>} {p?.team ?? 'FA'}
            </span>
            {opp && (
              <span className="text-faint">
                {opp === 'BYE' ? 'bye' : opp}
                {opp !== 'BYE' && (!lv || lv.state === 'pre') && <WeatherMark weather={weatherAt(board.lazer, p, w)} pos={pos} />}
              </span>
            )}
            {when && <span className={lv?.state === 'live' ? 'font-semibold text-up' : 'text-faint'}>{when}</span>}
            {odds !== null && <span className="font-semibold text-warn">{pctOf(odds)} to play</span>}
            {w === currentWeek && actual === undefined && (!lv || lv.state === 'pre') && <PracticeNote player={p} plays={lv?.plays} />}
            {flags.map((f) => (
              <span key={f.label} className={`font-semibold ${f.level === 'danger' ? 'text-down' : 'text-warn'}`}>{f.label}</span>
            ))}
          </Dots>
        </span>
        <span className="hidden md:flex">{r && <GradeChip pos={r.pos} grade={r.grade} shade={r.shade} />}</span>
        <span className="tabular hidden text-[12.5px] font-semibold md:block" title="Rank at his position, rest of season">
          {r && (
            <>
              <PosText pos={r.pos} />
              {r.posRank}
            </>
          )}
        </span>
        <span className="tabular hidden text-right text-[11.5px] text-muted md:block" title="Points over replacement, rest of season">
          {r ? signed(r.vor, 1) : '–'}
          {r && <span className="block text-[10.5px] text-faint">value</span>}
        </span>
        {lv && lv.state !== 'pre' ? (
          <span className="tabular text-right leading-tight">
            <span className="block text-[14px] font-semibold">{fmt1(weekNumbers(lv.state, lv).main)}</span>
            <span
              className="block text-[10.5px] whitespace-nowrap text-faint"
              title={lv.state === 'live' ? 'On pace for: points so far plus the projection for the time left' : 'What he was projected for before the game'}
            >
              {weekNumbers(lv.state, lv).note}
            </span>
            <VsSleeper ours={lv.state === 'final' && !lv.late ? lv.before : null} sleeper={sleeper} />
          </span>
        ) : odds !== null ? (
          // He plays or he doesn't: what he'd score if he does, and the odds, not an average of the two.
          <span className="tabular text-right leading-tight" title={`Expected ${fmt1(pts)}: ${fmt1(pts / odds)} if he plays, ${pctOf(odds)} chance he does`}>
            <span className="block text-[14px] font-semibold text-muted">{fmt1(pts / odds)}</span>
            <span className="block text-[10.5px] whitespace-nowrap text-warn">if he plays</span>
            <VsSleeper ours={pts / odds} sleeper={sleeper} />
          </span>
        ) : (
          <span
            className="tabular text-right text-[14px] leading-tight font-semibold"
            style={{ color: actual !== undefined ? 'var(--color-ink)' : tierColor(pos, pts, opp === 'BYE') }}
          >
            {fmt1(pts)}
            {actual === undefined && opp !== 'BYE' && <span className="block text-[10.5px] font-normal text-faint">proj</span>}
            <VsSleeper ours={pts} sleeper={sleeper} />
          </span>
        )}
      </button>
    )
  }

  // The best pickup is in the list at the top when it can be made now; the rest stay below.
  const { todo } = mine
  const others = mine.pickups.filter((x) => x !== todo.add)
  const noteUp = !!mine.note && (todo.moves.some((m) => m.step?.to === 'cut') || !!todo.add?.drops.length)
  const below = [noteUp ? '' : mine.note, mine.either].filter(Boolean).join(' ')
  const waiting = todo.after
    ? [
        ...todo.after.activations.map((id) => ({ id, verb: 'activate' })),
        ...todo.after.toIr.map((id) => ({ id, verb: 'move to IR' })),
        ...todo.after.drops.map((id) => ({ id, verb: 'drop' })),
      ]
    : []
  const nextLock = firstLock(todo)
  // Who the projection counts that a plan has on the bench until it's known.
  const instead = mine.lineup.slots.flatMap((s) => (s.playerId && mine.bench.includes(s.playerId) ? [s.playerId] : []))
  /** The total of the lineup listed below, which a plan can leave short of the projection. */
  const shownTotal = instead.length ? mine.shown.reduce((sum, s) => sum + s.points, 0) : mine.lineup.total
  const swapsLeft = todo.moves.flatMap((m) => (m.swap ? [m.swap] : []))
  /** The chance with the swaps above made, and the other team as it is. */
  const swapped = swapsLeft.length && game && !game.over ? game.ifBest[0] : null
  const best = swapped === null ? null : `${winLabel(swapped)} to win if ${isMe ? 'you' : 'they'} ${todo.joined ? 'set the best lineup without the pickup' : 'make the swaps above'}`
  const notAsSet = swapsLeft.length > 0 || todo.close.length > 0
  /** When a step has to be done by, marked when it's the first to lock. `claim`: it's a waiver run. */
  const lockNote = (by: number | null, claim = false) =>
    by && (
      <span className={by === nextLock ? 'font-semibold text-warn' : 'text-muted'}>
        {by === nextLock && !claim && 'locks next, '}
        {claim && 'claim '}
        <span className="whitespace-nowrap">by {kickLabel(by)}</span>
      </span>
    )

  /** A cut a dynasty or keeper team out of the title race would make for one game. */
  const forGood = (id: string, him?: ReactNode) =>
    mine.forGood(id) && <LostForGood game={mine.lastGame!}>{him}</LostForGood>

  /** What a swap adds, as the two numbers on screen have it. */
  const shown = (x: Swap) => shownGain(x, (id) => board.scorer.points(id, currentWeek))
  /** Your own team: the comparison speaks of your lineup. */
  const own = team.rosterId === meRosterId

  /** A waiver target: who he'd start over and when, and who makes way. */
  const pickupRow = (pick: (typeof mine.pickups)[number]) => {
    const p = players.get(pick.id)
    const r = leagueView.ranks.byId.get(pick.id)
    const span = mine.liveWeeks.length > 1 ? `Weeks ${mine.liveWeeks[0]}–${mine.liveWeeks[mine.liveWeeks.length - 1]}` : `Week ${mine.liveWeeks[0]}`
    return (
      <div key={pick.id} className="relative border-b border-line/60 last:border-b-0">
      <button
        type="button"
        onClick={() => setCard(pick.id)}
        className={`flex w-full items-start gap-3 px-4 pt-3 text-left transition hover:bg-panel-2 ${own ? 'pb-10' : 'pb-3'}`}
      >
        <PlayerAvatar id={pick.id} pos={p?.pos ?? '?'} size={32} />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-center gap-x-1.5">
            <span className="min-w-0 text-[13.5px] font-semibold">{shortName(p, pick.id)}</span>
            <InjuryTag player={p} />
            {r && <GradeChip pos={r.pos} grade={r.grade} compact />}
          </span>
          <Dots className="text-[11px] text-muted">
            <span>
              <PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}
            </span>
            {r && `${r.pos}${r.posRank} rest of season`}
          </Dots>
          {pick.weeks.length > 0 ? (
            pick.weeks.slice(0, 3).map((x) => (
              <span key={x.week} className="tabular block text-[11.5px] text-ink/90">
                <span className="text-muted">W{x.week}</span>{' '}
                {x.over ? (
                  <>
                    {x.overProj > x.proj + 0.05 ? 'would fill in for' : 'would start over'} <Who id={x.over} players={players} />, {solid(`${fmt1(x.proj)} vs ${fmt1(x.overProj)}`)} proj
                  </>
                ) : (
                  <>would start in an empty slot, {solid(`${fmt1(x.proj)} proj`)}</>
                )}
              </span>
            ))
          ) : (
            <span className="block text-[11.5px] text-muted">For your bench: he wouldn't start on these projections</span>
          )}
          {(p?.pos === 'K' || p?.pos === 'DEF') && pick.weeks.length > 0 && (
            <span className="block text-[11.5px] text-muted">{p.pos === 'K' ? 'Kicker' : 'Defense'} gaps rarely hold up, so they add less than they look</span>
          )}
          {pick.toIr.map((id) => (
            <span key={id} className="block text-[11.5px] text-muted">
              Move <Who id={id} players={players} /> ({players.get(id)?.injury ?? 'out'}) to
              your open IR slot, freeing his bench spot
            </span>
          ))}
          {pick.returns.map((r) => (
            <span key={r.id} className="block text-[11.5px] text-muted">
              W{r.week}: <Who id={r.id} players={players} /> back
              {players.get(r.id)?.injury ? ` (${players.get(r.id)!.injury} now)` : ''}, off the IR slot
              {r.drop ? (
                <>
                  , drop <Who id={r.drop} players={players} tone="text-down" />
                </>
              ) : (
                ''
              )}
            </span>
          ))}
          {pick.drops.map((id, i) => (
            <span key={id} className="block text-[11.5px] text-muted">
              Drop <Who id={id} players={players} tone="text-down" />
              {` (${players.get(id)?.pos ?? '?'}, ${fmt1(pick.dropProj[i])}\u00a0proj ${mine.liveWeeks.length > 1 ? 'left' : `W${mine.liveWeeks[0]}`})`}
              {pick.full && players.get(id)?.pos === p?.pos && `, this league allows no more at\u00a0${p?.pos}`}
              {forGood(id)}
              <CutRisk drop={id} week={mine.liveWeeks[0]} risk={cutRisk} players={players} late={cutBlind(id, pick.by)} />
            </span>
          ))}
          {pick.drops.length === 0 && (
            <span className="block text-[11.5px] text-muted">
              {pick.toIr.length ? 'No drop needed now' : 'Open roster spot, no drop needed'}
            </span>
          )}
        </span>
        <span
          className="shrink-0 text-right"
          title={`Lineup points added over ${span}${mine.weighted ? ', each week counted at your chance of still playing' : ''}`}
        >
          <span className={`tabular block text-[16px] leading-tight font-bold ${tossUp(pick.net, p?.pos ?? '?') ? 'text-muted' : 'text-up'}`}>
            {pick.net > 0 ? `+${fmt1(pick.net)}` : '±0'}
          </span>
          <span className="block text-[10.5px] text-muted">{mine.weighted ? 'exp. pts' : 'pts'}</span>
        </span>
      </button>
      {own && <WhyButton ids={[pick.id, pick.weeks[0]?.over, ...pick.drops]} className="!absolute bottom-3 left-[60px]" />}
      </div>
    )
  }

  /** A roster step as a line of the list at the top. */
  const irStep = (s: RosterStep, by: number | null) => (
    <Step key={`ir${s.in ?? s.out}`} badge="IR" note={lockNote(by)}>
      {s.in && (
        <>
          Activate <Who id={s.in} players={players} onOpen={setCard} />
        </>
      )}
      {s.out && (
        <>
          {s.in ? ', ' : ''}
          {s.to === 'ir' ? (s.in ? 'move ' : 'Move ') : s.in ? 'drop ' : 'Drop '}
          <Who id={s.out} players={players} onOpen={setCard} />
          {s.to === 'ir' ? ' to IR' : s.fromIr ? ' from IR' : ''}
        </>
      )}
      {s.out && s.to === 'cut' && forGood(s.out, <Who id={s.out} players={players} tone="text-warn" />)}
      {s.out && s.to === 'cut' && <CutRisk drop={s.out} week={mine.liveWeeks[0]} risk={cutRisk} players={players} late={cutBlind(s.out, by)} />}
    </Step>
  )

  const shiftsOf = (list: Swap['shifts']) =>
    list.map((m) => (
      <span key={m.id}>
        , <Who id={m.id} players={players} onOpen={setCard} /> to{'\u00a0'}{SLOT_LABEL[m.slot] ?? m.slot}
      </span>
    ))

  /** He's in a line to start or add, and Sleeper has just tagged him worse than his projection knows. */
  const newTag = (id: string) => players.get(id)?.week?.newer && <span className="block text-[11.5px] leading-snug"><PracticeNote player={players.get(id)} /></span>

  /** Who to start, over whom, and for a doubtful player who takes his place if he's out. */
  const startStep = (x: Swap | undefined, plan: Plan | undefined, by: number | null) => {
    const id = x?.in ?? plan!.id
    return (
      <Step
        key={id}
        badge={x?.slot ?? plan!.slot}
        gain={
          <>
            {x && !plan?.sitsNow && x.in !== todo.add?.id && (
              <span className={`tabular text-[14px] font-bold ${x.tossUp ? 'text-muted' : x.gain < 0 ? 'text-down' : 'text-up'}`}>
                {gainOf(shown(x))}
                {x.tossUp && x.gain >= 1 && <span className="text-[11px] font-medium"> kickers vary a lot</span>}
              </span>
            )}
            {x && x.in === todo.add?.id && (todo.addRest > 0.05
              ? <span className="tabular text-[14px] font-bold text-up">{gainOf(todo.addRest)}<span className="text-[11px] font-medium"> on top of the pickup's points</span></span>
              : !plan && <span className="text-[11px] font-medium text-muted">points counted in the pickup above</span>)}
            {plan && (
              <span className="tabular text-[14px] font-bold text-warn">
                {gainOf(plan.gain)}
                <span className="text-[11px] font-medium"> if you check</span>
              </span>
            )}
          </>
        }
        note={lockNote(by)}
        why={own ? [id, x?.out, plan?.backup] : undefined}
      >
        {x && x.in === todo.add?.id ? (todo.claim ? 'If you get him, start' : 'Once added, start') : x ? 'Start' : 'Keep'} <Who id={id} players={players} onOpen={setCard} />
        {!x && ' in'}
        {x?.out && (
          <>
            {' '}
            over <Who id={x.out} players={players} onOpen={setCard} />
          </>
        )}
        {x && shiftsOf(x.shifts)}
        {newTag(id)}
        {plan && (
          <>
            ; if he's out {dayLabel(plan.by)}, start <Who id={plan.backup} players={players} onOpen={setCard} />
            {shiftsOf(plan.shifts)}
            <span className="block text-[11.5px] leading-snug text-muted">
              He's {pctOf(plan.odds)} to play. Check the news from {kickLabel(plan.by - INACTIVES_MS)}
            </span>
          </>
        )}
      </Step>
    )
  }

  /** The best pickup as a line of the list at the top. */
  const addStep = (pick: (typeof mine.pickups)[number]) => {
    const over = pick.weeks[0]?.over
    return (
      <Step
        badge="ADD"
        gain={
          <span className="tabular text-[14px] font-bold text-up">
            {gainOf(pick.net)}
            <span className="text-[11px] font-medium"> {mine.weighted ? 'exp. pts' : 'pts'}</span>
          </span>
        }
        note={lockNote(todo.addBy, todo.claim)}
        // The one the list has him start over, where it has: that's the lineup set in Sleeper, and `over` is the best one.
        why={own ? [pick.id, todo.moves.find((m) => m.swap?.in === pick.id)?.swap?.out ?? over, ...pick.drops] : undefined}
      >
        {todo.claim ? 'Claim' : 'Add'} <Who id={pick.id} players={players} onOpen={setCard} />
        {pick.toIr.map((id) => (
          <span key={id}>
            , move <Who id={id} players={players} onOpen={setCard} /> to IR
          </span>
        ))}
        {todo.roomBy && <span className="text-[12px]"> ({lockNote(todo.roomBy)})</span>}
        {pick.drops.map((id) => (
          <span key={id}>
            , drop <Who id={id} players={players} onOpen={setCard} />
          </span>
        ))}
        {todo.claim && (
          <span className="block text-[11.5px] leading-snug text-muted">
            He isn't on your team yet. You only get him{pick.drops.length > 0 && ', and only drop anyone,'} if the claim goes through.
            <span className="block">Already claimed him? Then this step is done: Sleeper doesn't show us pending claims.</span>
          </span>
        )}
        {pick.weeks.length > 0 && !todo.joined && (
          <span className="block text-[11.5px] text-muted">
            Starts {pick.weeks.map((x) => `W${x.week}`).join(', ')}
            {over && (
              <>
                {' '}
                over <Who id={over} players={players} />
              </>
            )}
          </span>
        )}
        {pick.returns.map((r) => (
          <span key={r.id} className="block text-[11.5px] text-muted">
            W{r.week}: <Who id={r.id} players={players} /> back off IR
            {r.drop && (
              <>
                , drop <Who id={r.drop} players={players} />
              </>
            )}
          </span>
        ))}
        {pick.drops.map((id) => (
          <CutRisk key={id} drop={id} week={mine.liveWeeks[0]} risk={cutRisk} players={players} late={cutBlind(id, todo.addBy)} />
        ))}
        {newTag(pick.id)}
      </Step>
    )
  }

  /** Beside the pickups, or above the one in the list. */
  const blocked = mine.ir.blocking.map((id) => (
    <p key={id} className="border-b border-line/60 px-4 py-2 text-[12.5px] text-muted">
      <Who id={id} players={players} onOpen={setCard} /> can't stay on IR ({players.get(id)?.injury ?? 'healthy'}): Sleeper blocks adds until you activate or drop him.
    </p>
  ))

  const listed = todo.moves.map((m) => (m.step ? irStep(m.step, m.by) : startStep(m.swap, m.plan, m.by)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl bg-panel px-4 py-3 max-sm:w-full ring-1 ring-transparent transition hover:ring-faint">
          <TeamAvatar url={team.avatarUrl} name={team.name} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 break-words text-[18px] font-bold">{team.name}</h2>
              {isMe && <span className="shrink-0 rounded bg-brand/20 px-1.5 text-[10px] font-bold text-brand">YOU</span>}
              {statusText && (
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${TONE_CLASS[statusText.tone]}`}>{statusText.pill}</span>
              )}
            </div>
            {playedThisSeason ? (
              <Dots className="text-[12px] text-muted">
                {`${team.record.wins}-${team.record.losses}${team.record.ties ? `-${team.record.ties}` : ''}`}
                {mine.seed ? `${ordinal(mine.seed)} seed` : `${ordinal(mine.standing)} of ${n}`}
                {`${fmt1(team.record.pf)} points for`}
              </Dots>
            ) : (
              <div className="break-words text-[12px] text-muted">@{team.ownerName}</div>
            )}
            {statusText?.unofficial && <p className="mt-1 text-[11px] leading-snug text-muted">{unofficialNote(statusText.unofficial)}</p>}
          </div>
          <Arrow className="ml-1 text-muted" />
          <Picker
            label="Team to view"
            className="absolute inset-0 rounded-2xl"
            value={team.rosterId}
            onChange={setTeamId}
            choices={teams.map((t) => teamChoice(t, t.rosterId === meRosterId))}
          >
            {null}
          </Picker>
        </div>
        <ProjectionNote mode={mode} replay={league.replay} />
      </div>

      {(todo.moves.length > 0 || todo.add || waiting.length > 0 || todo.forWeek || (!noGame && !weekDone)) && (
        <Card
          tour="moves"
          title={todo.moves.length || todo.add || waiting.length ? 'Do this in Sleeper, in\u00a0order' : todo.forWeek ? 'Next week' : 'This week'}
          aside={
            todo.gain > 0.005 && (
              <span className={`tabular text-[13px] font-bold ${tooClose(todo) ? 'text-muted' : 'text-up'}`}>{solid(`${gainOf(todo.gain)} pts`)} from lineup swaps</span>
            )
          }
        >
          {listed.slice(0, todo.addAt)}
          {todo.add && blocked}
          {todo.add && addStep(todo.add)}
          {listed.slice(todo.addAt)}
          {todo.unread && (
            <p className={`border-b border-line/60 px-4 py-2.5 text-[12.5px] last:border-b-0 ${dropsFailed ? 'text-warn' : 'text-muted'}`}>
              {dropsFailed ? "Couldn't read this league's recent moves, so no pickup is listed here: someone just dropped would have to clear waivers first." : 'Checking who has to clear waivers before a pickup is listed here…'}
            </p>
          )}
          {todo.noLineup && <Empty>No lineup set in Sleeper yet. The best one is below.</Empty>}
          {todo.forWeek && (
            <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] text-muted last:border-b-0">
              Week {currentWeek} is final{listed.length || todo.add ? `, so this is for Week ${todo.forWeek}` : `. Nothing to do for Week ${todo.forWeek} yet`}.{' '}
              {bestBall ? 'Best ball sets your lineup for you.' : 'Its best lineup is below.'}
            </p>
          )}
          {!todo.forWeek && !noGame && !bestBall && !todo.noLineup && !swapsLeft.length && (
            <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] text-muted last:border-b-0">{todo.moves.some((m) => m.plan) ? 'Nothing else to change in your Sleeper lineup.' : todo.close.length ? 'Nothing you need to change. The choice below is too close to call.' : 'Your Sleeper lineup is the best one.'}</p>
          )}
          {bestBall && !noGame && !todo.forWeek && (
            <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] text-muted last:border-b-0">Best ball: your best lineup counts on its own, so there's none to set.</p>
          )}
          {waiting.length > 0 && (
            <p className="border-b border-line/60 px-4 py-2 text-[12.5px] leading-6 text-muted last:border-b-0">
              After this week's games:{' '}
              {waiting.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ', '}
                  {x.verb} <Who id={x.id} players={players} onOpen={setCard} />
                </span>
              ))}
              {!shortName(players.get(waiting[waiting.length - 1].id), '').endsWith('.') && '.'}
              {mine.pickups.length > 0 && ' Any pickup waits for that too.'}
            </p>
          )}
          {noteUp && <p className="px-4 py-2 text-[11.5px] text-warn">{mine.note}</p>}
        </Card>
      )}

      {todo.close.length > 0 && (
        <Card title="Toss-up: start either one">
          {todo.close.map((x) => (
            <Step key={x.in} badge={x.slot} why={own ? [x.in, x.out] : undefined}>
              <Who id={x.out!} players={players} onOpen={setCard} /> is in the Sleeper lineup now. <Who id={x.in} players={players} onOpen={setCard} /> is projected {shown(x) < 0.05 ? 'about the same' : `${fmt1(shown(x))} higher`}.
            </Step>
          ))}
        </Card>
      )}

      <div className={`grid grid-cols-2 gap-2.5 ${lastOne ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}`}>
        {noGame ? (
          <Tile
            wide={lastOne}
            label={`Week ${currentWeek} ${weekDone ? 'final' : mine.now.started ? 'so far' : 'projection'}`}
            value={fmt1(mine.now.started ? mine.now.scored : mine.lineup.total)}
            note={`${placeOf(mine.weekRank, n)} · no game this week, doesn't count`}
            tone="text-muted"
          />
        ) : !mine.now.started ? (
          <Tile wide={lastOne} label={`Week ${currentWeek} projection`} value={fmt1(mine.lineup.total)} unit={notAsSet ? `if ${isMe ? 'you start your' : 'they start their'} best lineup` : undefined} note={placeOf(mine.weekRank, n)} tone={rankTone(mine.weekRank)} />
        ) : weekDone ? (
          <Tile wide={lastOne} label={`Week ${currentWeek} final`} value={fmt1(mine.now.scored)} note={placeOf(mine.weekRank, n)} tone={rankTone(mine.weekRank)} />
        ) : (
          <Tile
            wide={lastOne}
            label={`Week ${currentWeek} so far`}
            value={fmt1(mine.now.scored)}
            unit={`on pace for ${fmt1(mine.lineup.total)}${notAsSet ? ` if ${isMe ? 'you start your' : 'they start their'} best lineup` : ''}`}
            note={`${leftNote(mine.now)} · pace is ${placeOf(mine.weekRank, n)}`}
            tone={rankTone(mine.weekRank)}
          />
        )}
        {!lastOne && <Tile
          label="Rest of season"
          value={fmt1(mine.rosAvg)}
          unit="projected a week"
          note={`${placeOf(mine.rosRank, n)} · ${weeksLabel}`}
          tone={rankTone(mine.rosRank)}
        />}
        {status && noGame && statusText ? (
          <Tile
            wide
            label={`Week ${currentWeek}`}
            value={status.kind === 'bye' ? 'Bye' : status.kind === 'finished' ? statusText.pill : 'Out'}
            note={status.kind === 'bye' ? `Next: ${statusText.detail}` : status.kind === 'missed' ? `Missed the playoffs · ${status.next ? `next: ${status.next}` : 'season over'}` : statusText.detail}
            tone={status.kind === 'bye' ? 'text-brand' : status.kind === 'finished' && status.place === 1 ? 'text-warn' : 'text-muted'}
            onClick={() => onNavigate('matchup')}
          />
        ) : chop && atRisk ? (
          <Tile
            wide
            label={chop.over ? 'This week' : 'Est. chance of the lowest score'}
            value={chopLabel(atRisk.chance, chop.over, chop.teams.length)}
            unit={`the lowest of ${chop.teams.length} is out`}
            note={`${chop.over ? `${fmt1(atRisk.side.total.actual)} final` : `${atRisk.side.total.actual ? `${fmt1(atRisk.side.total.actual)} so far · on pace for ` : 'projected '}${fmt1(atRisk.side.total.live)} with the lineups set in Sleeper now`}, ${!chopAt ? 'lowest' : chopAt === chop.teams.length - 1 ? 'highest' : `${ordinal(chopAt + 1)} lowest`} →`}
            tone={chopTone(atRisk.chance, chop.teams.length)}
            onClick={() => onNavigate('matchup')}
          />
        ) : (
          <Tile
            wide
            label={
              them
                ? `${status?.kind === 'game' ? (status.title || status.bracket !== 'losers' ? `${status.label} · ` : 'Consolation · ') : ''}vs “${them.team.name}”`
                : 'This week'
            }
            value={!game ? '–' : game.over ? (game.win > 0.5 ? 'Won' : game.win < 0.5 ? 'Lost' : 'Tied') : winLabel(game.win)}
            unit={game && !game.over ? 'to win' : undefined}
            note={
              !us || !them
                ? week.rows
                  ? 'No matchup on the schedule'
                  : week.error
                    ? "Couldn't load the matchup"
                    : 'Loading the matchup…'
                : game?.over
                  ? `${usThem(us.total.actual, them.total.actual)}`
                  : `${us.total.actual || them.total.actual ? `now: ${usThem(us.total.actual, them.total.actual)} · on pace for: ` : 'projected: '}${usThem(us.total.live, them.total.live)}${week.roundWeeks.length > 1 ? ', over two weeks' : ''}${bestBall ? '' : ' · with the lineups set in Sleeper now'}${best ? ` · ${best}` : ''} →`
            }
            win={game && !game.over ? game.win : undefined}
            tone={game ? (game.win >= 0.55 ? 'text-up' : game.win <= 0.45 ? 'text-warn' : 'text-ink') : 'text-muted'}
            onClick={game ? () => onNavigate('matchup') : undefined}
          />
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card
            tour="lineup"
            title={
              <>
                {viewWeek < currentWeek ? 'Lineup' : viewWeek > currentWeek || !weekDone ? 'Best lineup' : 'Lineup'} <WeekNav week={viewWeek} now={openWeek} first={firstWeek} last={lastWeek} onWeek={setViewWeek} />
              </>
            }
            aside={
              !other ? (
                <span className="tabular text-[15px] font-bold">
                  {mine.now.started && !weekDone && <span className="mr-2 text-[11.5px] font-medium text-muted">{fmt1(mine.now.scored)} so far, on pace for</span>}
                  {!mine.now.started && <span className="mr-2 text-[11.5px] font-medium text-muted">projected</span>}
                  {fmt1(shownTotal)}
                </span>
              ) : other.kind === 'future' ? (
                <span className="tabular text-[15px] font-bold">
                  <span className="mr-2 text-[11.5px] font-medium text-muted">projected</span>
                  {fmt1(other.lineup.total)}
                </span>
              ) : other.kind === 'past' ? (
                <span className="tabular text-[15px] font-bold">{fmt1(other.total)}</span>
              ) : null
            }
          >
            {viewWeek >= currentWeek && <CompareSwitch lab={board.lab} className="border-b border-line/60 px-4" />}
            {bestBall && (viewWeek > currentWeek || (viewWeek === currentWeek && !weekDone)) && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-muted">{BEST_BALL_LOW}</p>
            )}
            {!other ? (
              <>
            {!todo.forWeek && todo.moves.some((m) => m.step?.in) && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">With the IR moves above made.</p>
            )}
            {isMe && notAsSet && !bestBall && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">Lineup Lab's pick, not the lineup you have in Sleeper now.</p>
            )}
            {todo.joined && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">Without the pickup above. If you don't get him, start these.</p>
            )}
            {instead.length > 0 && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">
                With the plan above. If you had to settle it now, {fmt1(mine.lineup.total)} with{' '}
                {instead.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ', '}
                    <Who id={id} players={players} />
                  </span>
                ))}{' '}
                in, which is the projection at the top.
              </p>
            )}
            {mine.shown.map((s, i) =>
              s.playerId ? (
                row(s.playerId, s.slot)
              ) : (
                <div key={`empty${i}`} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2.5 text-[12.5px] text-down sm:px-4">
                  <SlotBadge slot={s.slot} /> Nobody to start here this week
                </div>
              ),
            )}
              </>
            ) : other.kind === 'loading' ? (
              <Empty>Loading Week {viewWeek}…</Empty>
            ) : other.kind === 'error' ? (
              <Empty>Couldn't load Week {viewWeek} from Sleeper.</Empty>
            ) : other.kind === 'none' ? (
              <Empty>No game in Week {viewWeek}.</Empty>
            ) : other.kind === 'future' ? (
              <>
                <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">
                  The best lineup from {todo.moves.some((m) => m.step) || waiting.length ? 'your roster after the moves above' : "today's roster"}{todo.forWeek && todo.add ? ', before the pickup,' : ''} on Week {viewWeek}'s projections, with anyone hurt now counted at his chance to play
                  {other.back.length > 0 && (
                    <>
                      , with <Names ids={other.back.map((r) => r.id)} players={players} /> back from the IR slot
                      {other.back.some((r) => r.drop) && (
                        <>
                          {' '}
                          and <Names ids={other.back.flatMap((r) => (r.drop ? [r.drop] : []))} players={players} /> cut to make room
                        </>
                      )}
                    </>
                  )}
                  . Injuries and news can still change it.
                </p>
                {other.lineup.slots.map((s, i) =>
                  s.playerId ? (
                    row(s.playerId, s.slot, viewWeek)
                  ) : (
                    <div key={`empty${i}`} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2.5 text-[12.5px] text-down sm:px-4">
                      <SlotBadge slot={s.slot} /> Nobody to start here that week
                    </div>
                  ),
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/60 px-4 py-2.5 text-[12.5px]">
                  {other.opp ? (
                    <>
                      {other.opp.over ? (
                        <span className={`font-bold ${other.opp.ours > other.opp.theirs ? 'text-up' : other.opp.ours < other.opp.theirs ? 'text-down' : 'text-muted'}`}>
                          {other.opp.ours > other.opp.theirs ? 'Won' : other.opp.ours < other.opp.theirs ? 'Lost' : 'Tied'}
                        </span>
                      ) : (
                        <span className="font-bold text-muted">After one week of two</span>
                      )}
                      <span className="tabular">
                        {fmt1(other.opp.ours)} – {fmt1(other.opp.theirs)}
                        {other.opp.twoWeeks && ' over two weeks'}
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-muted">
                        vs <TeamAvatar url={other.opp.team.avatarUrl} name={other.opp.team.name} size={18} /> <span className="min-w-0 break-words font-semibold text-ink">{other.opp.team.name}</span>
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">No opponent that week</span>
                  )}
                  {other.best - other.total > 0.05 && (
                    <span className="basis-full text-[11.5px] text-faint">
                      Best possible from that roster: {fmt1(other.best)} ({fmt1(other.best - other.total)} left on the bench){other.noTaxi ? ", leaving out today's taxi players" : ''}
                    </span>
                  )}
                </div>
                {other.slots.map((s, i) =>
                  s.playerId ? (
                    row(s.playerId, s.slot, viewWeek, other.scored(s.playerId))
                  ) : (
                    <div key={`empty${i}`} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2.5 text-[12.5px] text-down sm:px-4">
                      <SlotBadge slot={s.slot} /> Empty slot
                    </div>
                  ),
                )}
              </>
            )}
            {viewWeek >= currentWeek && (
              <div className="flex justify-end px-3 py-2.5 sm:px-4">
                <NumberKeyButton lab={board.lab} />
              </div>
            )}
          </Card>

          <Card
            title={`Bench, Week\u00a0${viewWeek}`}
            aside={
              <Dots className="text-[11.5px] text-muted">
                grade
                <span>position rank</span>
                <span className="max-md:hidden">value rest of season</span>
                <span>{viewWeek < currentWeek ? 'scored' : viewWeek > currentWeek ? 'projected' : 'points'}</span>
              </Dots>
            }
          >
            {!other ? (
              <>
            {mine.bench.length === 0 && <Empty>No one on the bench.</Empty>}
            {[...mine.bench, ...team.active.filter((id) => !mine.roster.includes(id))].map((id) => row(id, 'BN'))}
            {team.reserve.filter((id) => !mine.roster.includes(id)).map((id) => row(id, 'IR'))}
            {team.taxi.map((id) => row(id, 'TAXI'))}
              </>
            ) : other.kind === 'future' ? (
              other.lineup.bench.length ? other.lineup.bench.map((id) => row(id, 'BN', viewWeek)) : <Empty>No one on the bench.</Empty>
            ) : other.kind === 'past' ? (
              other.bench.length ? other.bench.map((id) => row(id, 'BN', viewWeek, other.scored(id))) : <Empty>No one on the bench.</Empty>
            ) : null}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Where you're strong" aside={<LinkButton onClick={() => onNavigate('power')}>Power rankings</LinkButton>}>
            <ul className="space-y-2.5 px-4 py-3.5">
              {mine.strength.map((s) => (
                <li key={s.pos} className="flex items-center gap-2.5 text-[13px]">
                  <span className="w-7 text-[12px]"><PosText pos={s.pos} /></span>
                  <span className="relative h-2 flex-1 rounded-full bg-panel-3">
                    <span
                      className={`block h-full rounded-full ${s.rank <= Math.max(1, Math.round(n / 3)) ? 'bg-up' : s.rank > n - Math.max(1, Math.round(n / 3)) ? 'bg-warn' : 'bg-muted'}`}
                      style={{ width: `${s.best > 0 ? (100 * s.value) / s.best : 0}%` }}
                    />
                    <span
                      className="absolute -top-1 h-4 w-px bg-ink/50"
                      style={{ left: `${s.best > 0 ? (100 * s.avg) / s.best : 0}%` }}
                      title={`League average: ${fmt1(s.avg)}`}
                    />
                  </span>
                  <span className="tabular w-11 text-right font-semibold">{fmt1(s.value)}</span>
                  <span className={`tabular w-9 text-right text-[12px] font-semibold ${rankTone(s.rank)}`}>{ordinal(s.rank)}</span>
                </li>
              ))}
            </ul>
            <p className="border-t border-line/60 px-4 py-2.5 text-[11.5px] text-faint">
              Projected points a week from the players each position starts, rest of season, and your rank in the league. The tick is the league average.
            </p>
          </Card>

          <Card title="Suggested pickups" aside={<LinkButton onClick={() => onNavigate('players')}>All players</LinkButton>}>
            {mine.weighted && mine.liveWeeks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line/60 px-4 py-2.5 text-[11.5px] text-muted">
                <span>Each week's points count at your chance of still playing then</span>
                {mine.liveWeeks.map((w) => (
                  <span key={w} className="tabular rounded-md bg-panel-3 px-1.5 py-0.5 text-[10.5px] font-semibold text-ink">
                    W{w} {pct(mine.weights.get(w) ?? 0)}
                  </span>
                ))}
              </div>
            )}
            {mine.liveWeeks.length > 0 && mine.ir.slots > 0 && (mine.ir.comingBack.length > 0 || mine.ir.staying.length > 0 || (mine.ir.open > 0 && mine.ir.stashable.length > 0)) && (
              <div className="border-b border-line/60 py-1.5">
                <div className="px-4 pt-1 pb-1.5 text-[12px] font-semibold text-faint">
                  <Dots>{`${mine.ir.slots - mine.ir.open} of ${mine.ir.slots} IR slots used · this league takes ${mine.ir.tags.join(', ')}`}</Dots>
                </div>
                {mine.ir.comingBack.map((r) => (
                  <IrRow key={r.id} id={r.id} players={players} onOpen={setCard}>
                    {playOdds(r.id, r.week) !== null ? `${pctOf(playOdds(r.id, r.week)!)} to play W${r.week}` : `Projected back W${r.week}`}. Once he's cleared
                    {players.get(r.id)?.injury ? ` (no longer ${players.get(r.id)!.injury})` : ''}
                    {r.drop ? (
                      <>
                        , drop <Who id={r.drop} players={players} tone="text-down" /> to activate him.
                        <CutRisk drop={r.drop} week={r.week} risk={cutRisk} players={players} returning={r.id} />
                      </>
                    ) : (
                      ", there's room to activate him."
                    )}
                  </IrRow>
                ))}
                {mine.ir.staying.map((r) => (
                  <IrRow key={r.id} id={r.id} players={players} onOpen={setCard}>
                    {playOdds(r.id, r.week) !== null ? `${pctOf(playOdds(r.id, r.week)!)} to play W${r.week}` : `Projected back W${r.week}`}. Not worth the
                    drop it takes to activate him, so leave him on IR.
                  </IrRow>
                ))}
                {mine.ir.open > 0 &&
                  mine.ir.stashable.map((id) => (
                    <IrRow key={id} id={id} players={players} onOpen={setCard}>
                      Fits the open IR slot, freeing a bench spot
                    </IrRow>
                  ))}
              </div>
            )}
            {!todo.add && blocked}
            {below && <p className="border-b border-line/60 px-4 py-2.5 text-[11.5px] text-warn">{below}</p>}
            {mine.liveWeeks.length === 0 && <Empty>No games left that count, so no pickup can help now.</Empty>}
            {mine.liveWeeks.length > 0 && mine.pickups.length === 0 && (
              <Empty>
                No free agent would improve this team
                {mine.ir.comingBack.length ? ' once the players above are back' : ' right now'}.
              </Empty>
            )}
            {todo.add && (
              <p className="border-b border-line/60 px-4 py-2 text-[12.5px] text-muted">
                Best pickup: <Who id={todo.add.id} players={players} onOpen={setCard} />, in the list at the top.
              </p>
            )}
            {others.map(pickupRow)}
            {tradesOpen(league, currentWeek) ? (
              <div className="border-t border-line/60 px-4 py-3">
                <button
                  type="button"
                  onClick={() => onNavigate('trade')}
                  className="w-full rounded-full bg-brand px-4 py-2.5 text-[13px] font-semibold text-bg transition hover:brightness-110 active:scale-[0.99]"
                >
                  Try a trade in the Trade lab
                </button>
              </div>
            ) : (
              <p className="border-t border-line/60 px-4 py-3 text-[11.5px] text-faint">
                {league.settings.disable_trades === 1
                  ? 'Trades are switched off in this league.'
                  : `Trade deadline passed (Week ${league.settings.trade_deadline}): free agents are the only players you can add now.`}
              </p>
            )}
          </Card>
        </div>
      </div>

      {card && (
        <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={rosWeeks} onClose={closeCard} />
      )}
    </div>
  )
}

function Tile({ label, value, unit, note, tone, onClick, wide, win }: { label: string; value: string; unit?: string; note: string; tone: string; onClick?: () => void; wide?: boolean; win?: number }) {
  const Box = onClick ? 'button' : 'div'
  return (
    <Box
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`min-w-0 rounded-2xl bg-panel px-4 py-3 text-left ring-1 ring-transparent ${wide ? 'col-span-2 lg:col-span-1' : ''} ${onClick ? 'transition hover:ring-brand' : ''}`}
    >
      <Dots className="text-[12px] font-semibold text-muted">{label}</Dots>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className={`tabular display text-[32px] leading-none ${tone}`}>{value}</span>
        {unit && <span className="min-w-0 text-[11.5px] text-muted">{glue(unit)}</span>}
      </div>
      {win !== undefined && (
        <div className="mt-3 mb-2.5">
          <FieldBar win={win} slim />
        </div>
      )}
      <Dots className="mt-1.5 text-[11.5px] leading-snug text-muted">{note}</Dots>
    </Box>
  )
}

/** A cut whose role hangs on a hurt teammate ahead of him: say so, and to wait for that news if it comes in time. */
function CutRisk({
  drop,
  week,
  risk,
  players,
  returning,
  late,
}: {
  drop: string
  week: number
  risk: (id: string, week: number) => Player[]
  players: Map<string, Player>
  /** The player the cut makes room for, when it's his return. */
  returning?: string
  /** The cut has to be made before that news. */
  late?: boolean
}) {
  const all = risk(drop, week)
  const who = players.get(drop)
  // The cut is the returning player's own backup: if he isn't cleared, the backup starts.
  if (returning && all.some((x) => x.id === returning))
    return (
      <span className="mt-0.5 block text-[11.5px] leading-relaxed text-warn">
        Careful: <Who id={drop} players={players} tone="text-warn" /> is his {who?.team} backup. If <Who id={returning} players={players} tone="text-warn" /> isn't cleared,{' '}
        <Who id={drop} players={players} tone="text-warn" /> gets the work, so hold the cut until he is.
      </span>
    )
  const ahead = all.filter((x) => x.id !== returning)
  if (!ahead.length) return null
  return (
    <span className="mt-0.5 block text-[11.5px] leading-relaxed text-warn">
      Careful:{' '}
      {ahead.map((x, i) => (
        <span key={x.id}>
          {i > 0 && ', '}
          <Who id={x.id} players={players} tone="text-warn" /> ({x.injury}
          {x.bodyPart ? `, ${x.bodyPart.toLowerCase()}` : ''})
        </span>
      ))}{' '}
      {ahead.length === 1 ? 'is' : 'are'} ahead of him in {who?.team}. {late && "You won't know before this locks. "}If {ahead.length === 1 ? 'he sits' : 'they sit'}, <Who id={drop} players={players} tone="text-warn" />{' '}
      gets the work{!late && ", so hold the cut until that's known"}.
    </span>
  )
}

/** The day a game is played, in the words of a sentence. */
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'long' })
const pctOf = (x: number) => `${Math.max(1, Math.min(99, Math.round(x * 100)))}%`

/** One move in the list at the top: its slot, what to do, what it adds and when it has to be done by. */
function Step({ badge, gain, note, why, children }: { badge: string; gain?: ReactNode; note?: ReactNode; /** The players the line is about, to compare. */ why?: (string | null | undefined)[]; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 border-b border-line/60 px-3 py-2 last:border-b-0 sm:items-center sm:px-4 sm:py-1.5">
      <SlotBadge slot={badge} />
      {/* On a phone the points and the deadline go under the move, so the move has the width. */}
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <div className="min-w-0 flex-1 text-[13px] leading-6">{children}</div>
        <div className="flex flex-wrap items-baseline gap-x-3 text-[11.5px] sm:max-w-[45%] sm:shrink-0 sm:flex-row-reverse sm:text-right sm:text-[11px] sm:leading-tight">
          {gain}
          {note}
        </div>
        {why && <WhyButton ids={why} className="mt-1 sm:mt-0 sm:shrink-0" />}
      </div>
    </div>
  )
}

/** A player in the IR-slot list: headshot, name and tag, and what happens with him. */
function IrRow({ id, players, onOpen, children }: { id: string; players: Map<string, Player>; onOpen: (id: string) => void; children: ReactNode }) {
  const p = players.get(id)
  return (
    <button type="button" onClick={() => onOpen(id)} className="flex w-full items-center gap-2.5 px-4 py-1.5 text-left transition hover:bg-panel-2">
      <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={30} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] font-semibold">
          {shortName(p, id)}
          <InjuryTag player={p} />
          <Dots className="text-[11px] font-normal text-muted">
            <span>
              <PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}
            </span>
            {p?.bodyPart}
          </Dots>
        </span>
        <span className="block text-[11.5px] leading-relaxed text-muted">{children}</span>
      </span>
    </button>
  )
}

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="-my-1.5 py-1.5 text-[11.5px] font-semibold text-brand hover:underline">
      {children}{'\u00a0'}→
    </button>
  )
}

function Names({ ids, players }: { ids: string[]; players: Map<string, Player> }) {
  return ids.map((id, i) => (
    <span key={id}>
      {i > 0 && ', '}
      <Who id={id} players={players} />
    </span>
  ))
}
