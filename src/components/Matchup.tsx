import { FieldBar } from './FieldBar'
import { useCallback, useMemo, useState } from 'react'
import { describeStatus, matchName, playoffSeeds, roundOfWeek, seasonStatus, sidesOf, standingOrder, TONE_CLASS, unofficialNote, type SeasonStatus } from '../lib/bracket'
import { chopFor, chopLabel, chopTone, type Chop } from '../lib/chopped'
import { pickSub, useSubPicks } from '../lib/autoSubs'
import type { GameWeather } from '../../shared/weather'
import { allPlayed, gameFor, lastPlayers, winLabel, type AutoSub, type LastPlayers, type LiveLine, type Side, type Starter } from '../lib/liveMatchup'
import { playoffRounds } from '../lib/power'
import { weekNumbers, type ProjectionMode } from '../lib/scoring'
import { isChopped } from '../lib/season'
import { ordinal } from '../lib/lines'
import { pairKey, pairRows } from '../lib/sleeper'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { useLeagueBoard } from '../lib/useProjections'
import { NumberKeyButton } from './NumberKey'
import { useLiveWeek } from '../lib/useLiveWeek'
import type { LiveWeek } from '../lib/live'
import { weatherAt } from '../lib/lazer'
import { BoardSheet, opponentOf } from './BoardSheet'
import { WeatherMark } from './Weather'
import { BEST_BALL_LOW } from './bits'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { Arrow, Picker } from './Picker'
import { nameWrap, shortName } from './PlayerRow'
import { CompareSwitch, VsSleeper } from './Compare'
import { NoNumbers, PlainRoster } from './NoNumbers'
import { ProjectionNote } from './ProjectionNote'
import { plainError } from '../lib/links'
import { Dots, fmt1, glue, InjuryTag, PlayerAvatar, PosText, PracticeNote, SlotBadge, solid, TeamAvatar } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  /** The season is finished: the final week as it was played, with nothing projected. */
  over?: boolean
  /** The tab is on screen: only then does it keep refreshing during games. */
  active: boolean
  /** The game picked to look at (`pairKey`); null for your own. */
  pick: string | null
  onPick: (key: string) => void
  /** The app's live week: game clocks, kept current. */
  live?: LiveWeek | null
  /** Changes when projections should be fetched again. */
  refresh?: number
}

const isTitle = (label: string) => label !== 'Consolation' && !label.includes('place')

/** You against this week's opponent, live: points so far, what's left, a projected final and a win chance. */
export function Matchup({ league, teams, players, currentWeek, over: seasonOver = false, meRosterId, mode, active, pick, onPick, live: appLive, refresh }: Props) {
  const round = roundOfWeek(league.settings, currentWeek)
  const lastRoundWeek = Math.max(currentWeek, ...(round > 0 ? (playoffRounds(league.settings)[round - 1] ?? []) : []))
  const { board, error, gap, retry } = useLeagueBoard(league, players, currentWeek, lastRoundWeek, mode, appLive, refresh)
  const [showBench, setShowBench] = useState(false)
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])
  const teamOf = useCallback((id: string) => players.get(id)?.team, [players])
  // In-game news for the game on screen: the one picked, else yours, else every game.
  const focusOf = useCallback(
    (r: MatchupRow[]) => {
      const pairs = pairRows(r)
      const chosen = (pick && pairs.find((p) => pairKey(p) === pick)) || pairs.find((p) => p.includes(meRosterId))
      return chosen ? [...chosen] : pairs.flat()
    },
    [pick, meRosterId],
  )
  const live = useLiveWeek(league, currentWeek, active && !seasonOver, focusOf, teamOf, appLive)
  const { rows, brackets, updated, anyLive } = live
  const subs = useSubPicks(league.league_id, currentWeek)
  // Rows already in hand outlive a failed refresh.
  const loadError = rows ? null : live.error

  const byId = useMemo(() => new Map(teams.map((t) => [t.rosterId, t])), [teams])
  const seeds = useMemo(() => (brackets ? playoffSeeds(brackets.winners, standingOrder(teams)) : null), [brackets, teams])
  const nameOf = useCallback((id: number) => byId.get(id)?.name ?? `Team ${id}`, [byId])
  const rawPairings = useMemo(() => (rows ? pairRows(rows) : []), [rows])
  const status = useMemo(
    (): SeasonStatus | null => (brackets ? seasonStatus(meRosterId, brackets, league.settings, currentWeek) : round > 0 ? null : { kind: 'regular' }),
    [brackets, meRosterId, league.settings, currentWeek, round],
  )

  // Each game's name: its playoff round (or consolation), or just the week.
  const labelOf = useCallback(
    (p: [number, number]) => {
      if (!brackets || round === 0) return `Week ${currentWeek}`
      for (const [list, kind] of [[brackets.winners, 'winners'], [brackets.losers, 'losers']] as const) {
        const byM = new Map(list.map((m) => [m.m, m]))
        const m = list.find((x) => x.r === round && pairKey(sidesOf(x, byM) as [number, number]) === pairKey(p))
        if (m) return matchName(m, brackets.winners, kind)
      }
      return `Week ${currentWeek}`
    },
    [brackets, round, currentWeek],
  )

  // Your game first, then the title games, placement games, and the consolation bracket.
  const pairings = useMemo(() => {
    const rank = (p: [number, number]) => {
      const label = labelOf(p)
      return p.includes(meRosterId) ? 0 : label === 'Consolation' ? 3 : !isTitle(label) ? 2 : 1
    }
    return [...rawPairings].sort((a, b) => rank(a) - rank(b))
  }, [rawPairings, labelOf, meRosterId])

  // The game on screen: yours; on a bye, the one whose winner you play next; otherwise the first.
  const selected = useMemo((): [number, number] | null => {
    if (!pairings.length) return null
    const chosen = pick && pairings.find((p) => pairKey(p) === pick)
    if (chosen) return chosen
    const mine = pairings.find((p) => p.includes(meRosterId))
    if (mine) return mine[0] === meRosterId ? mine : [mine[1], mine[0]]
    if (status?.kind === 'bye' && status.feeder != null && brackets) {
      const byW = new Map(brackets.winners.map((m) => [m.m, m]))
      const f = byW.get(status.feeder)
      const sides = f ? sidesOf(f, byW) : null
      const hit = sides && pairings.find((p) => pairKey(p) === pairKey(sides as [number, number]))
      if (hit) return hit
    }
    const title = brackets && pairings.find((p) => isTitle(labelOf(p)))
    return title || pairings[0]
  }, [pairings, pick, meRosterId, status, brackets, labelOf])

  const game = useMemo(() => {
    if (!board || !rows || !selected) return null
    const pair = selected.map((id) => byId.get(id)!) as [Team, Team]
    const ctx = { ...live, league, players, week: currentWeek, board, rows, subs }
    if (!seasonOver) return gameFor(pair, ctx)
    // Played: the rosters as they were that week, and what each player scored for a projection.
    const scores = new Map(rows.flatMap((r) => Object.entries(r.players_points ?? {})))
    const points = (id: string) => scores.get(id) ?? 0
    const asPlayed = (t: Team) => ({ ...t, active: rows.find((r) => r.roster_id === t.rosterId)?.players ?? [], reserve: [], taxi: [] })
    return gameFor([asPlayed(pair[0]), asPlayed(pair[1])], { ...ctx, board: { ...board, scorer: { ...board.scorer, points, proj: points } } })
  }, [board, rows, selected, byId, players, league, currentWeek, live, seasonOver, subs])
  const sides = game?.sides
  const chopped = isChopped(league) && !seasonOver
  const chop = useMemo(
    () => (chopped && board && rows ? chopFor(teams, { ...live, league, players, week: currentWeek, board, rows, subs }) : null),
    [chopped, board, rows, teams, live, league, players, currentWeek, subs],
  )

  const arrived = useArrived(!!board && !!rows)
  const pointsIn = (id: number) => (rows?.find((r) => r.roster_id === id)?.points ?? 0) + (live.earlier.get(id) ?? 0)
  const myStatus = status ? describeStatus(status, nameOf, brackets ?? undefined) : null
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-xl font-bold">
          Week {currentWeek} {seasonOver ? 'results' : chopped ? 'survival' : 'matchup'}
          {!seasonOver && myStatus && status?.kind !== 'regular' && (
            <span className={`ml-2 align-middle rounded-full px-2.5 py-0.5 text-[11px] font-bold ${TONE_CLASS[myStatus.tone]}`}>{myStatus.pill}</span>
          )}
        </h2>
        {!seasonOver && <Dots className="mt-0.5 text-[12.5px] text-muted">
          Live from Sleeper
          {updated && <span>updated {solid(new Date(updated).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</span>}
          {live.error ? <span className="text-down">couldn't refresh</span> : anyLive && active && <span>refreshes every minute while games are on</span>}
          <button type="button" onClick={live.refresh} className="relative font-semibold text-brand after:absolute after:-inset-3 after:content-[''] hover:underline">
            Refresh
          </button>
        </Dots>}
        {!seasonOver && myStatus?.unofficial && <p className="mt-0.5 text-[12px] text-muted">{unofficialNote(myStatus.unofficial)}</p>}
      </div>
      {!seasonOver && <ProjectionNote mode={mode} replay={league.replay} />}
    </div>
  )
  // Runs to the screen's edges, so a card cut off there reads as more to scroll to.
  const games = rows && (
    <div className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 py-1" role="tablist" aria-label="Games this week">
      {pairings.map((p) => {
        const on = !!selected && pairKey(p) === pairKey(selected)
        const mine = p.includes(meRosterId)
        const lead = pointsIn(p[0]) === pointsIn(p[1]) ? null : pointsIn(p[0]) > pointsIn(p[1]) ? p[0] : p[1]
        return (
          <button
            key={pairKey(p)}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(pairKey(p))}
            className={`w-52 shrink-0 snap-start rounded-xl px-3 py-2 text-left transition ${
              on ? 'bg-panel-2 ring-2 ring-brand' : 'bg-panel ring-1 ring-transparent hover:bg-panel-2'
            }`}
          >
            <Dots className={`mb-1.5 text-[10.5px] font-semibold ${mine ? 'text-brand' : 'text-muted'}`}>
              {mine ? `Your game · ${labelOf(p)}` : labelOf(p)}
            </Dots>
            {p.map((id) => (
              <div key={id} className="flex items-center gap-2 py-0.5">
                <TeamAvatar url={byId.get(id)?.avatarUrl ?? null} name={nameOf(id)} size={18} />
                <span
                  className={`min-w-0 flex-1 break-words text-[12.5px] ${id === lead ? 'font-semibold text-ink' : 'text-muted'} ${
                    id === meRosterId ? 'text-brand' : ''
                  }`}
                >
                  {nameOf(id)}
                </span>
                <span className={`tabular shrink-0 text-[12.5px] ${id === lead ? 'font-bold text-ink' : 'text-muted'}`}>{fmt1(pointsIn(id))}</span>
              </div>
            ))}
          </button>
        )
      })}
    </div>
  )
  if (gap && rows) {
    const shown = selected ?? [...teams].filter((t) => t.eliminated === undefined).sort((a, b) => pointsIn(a.rosterId) - pointsIn(b.rosterId)).map((t) => t.rosterId)
    return (
      <div className="space-y-4">
        {header}
        <NoNumbers gap={gap} without={`${chopped ? 'Each team’s chance of going out needs' : 'Win chances and projected scores need'} projections. Lineups and live scores are below.`} retry={retry} />
        {pairings.length > 0 && games}
        <div className="grid items-start gap-4 md:grid-cols-2">
          {shown.map((id) => (
            <PlainRoster key={id} league={league} team={byId.get(id)!} players={players} live={appLive} row={rows.find((r) => r.roster_id === id)} earlier={live.earlier.get(id)} me={id === meRosterId} />
          ))}
        </div>
      </div>
    )
  }
  if (error || loadError)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        <p className="text-[13px] text-down">Couldn't load the matchup. {plainError(error ?? loadError ?? '')}</p>
        <button
          type="button"
          onClick={() => {
            retry()
            live.refresh()
          }}
          className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line"
        >
          Try again
        </button>
      </div>
    )
  if (!board || !rows || !arrived)
    return (
      <Loader
        id="matchup"
        done={!!board && !!rows}
        bones={6}
        steps={[
          { says: ['Getting both lineups…', "Checking who's still to play…"], done: !!rows },
          { says: ['Projecting every starter…', 'Working out your chance of winning…'], done: !!board },
        ]}
      />
    )

  const playing = !!pairings.find((p) => p.includes(meRosterId))
  const win = game?.win ?? 0.5
  const over = !!game?.over
  const mySide = game ? game.sides.findIndex((s) => s.team.rosterId === meRosterId) : -1
  const best = over ? null : (game?.ifBest[mySide] ?? null)
  const last = game && lastPlayers(game, league.settings.best_ball === 1)

  const sleeperOf = (id: string) => board.scorer.detail(id, currentWeek)?.sleeper
  const opponent = (id: string) => opponentOf(board.projections.get(id), currentWeek)
  const weather = (id: string) => weatherAt(board.lazer, players.get(id), currentWeek)
  const starterCell = (s: Starter | undefined, right = false) => (
    <div className="min-w-0">
      <PlayerCell line={s?.line ?? null} players={players} sleeper={sleeperOf} opponent={opponent} weather={weather} onOpen={seasonOver ? undefined : setCard} right={right} />
      {!seasonOver && s?.line && s.sub && !!s.sub.options.length && (
        <SubRow starter={s.line.id} sub={s.sub} players={players} right={right} onPick={(id) => pickSub(league.league_id, currentWeek, s.line!.id, id)} />
      )}
    </div>
  )

  return (
    <div className="space-y-4">
      {header}

      {!seasonOver && status && status.kind !== 'regular' && !playing && myStatus && (
        <div className={`rounded-2xl px-4 py-3 text-[13px] ring-1 ${status.kind === 'bye' ? 'bg-brand/[0.07] ring-brand/30' : 'bg-panel ring-line'}`}>
          <div className="font-semibold">
            {status.kind === 'bye'
              ? `You're on a bye in Week ${currentWeek}.`
              : status.kind === 'eliminated'
                ? "You're out of the playoffs."
                : status.kind === 'missed'
                  ? 'You missed the playoffs.'
                  : status.kind === 'finished'
                    ? `Season over: ${myStatus.pill.toLowerCase()}.`
                    : myStatus.detail}
          </div>
          <div className="mt-0.5 text-[12.5px] text-muted">
            {status.kind === 'bye'
              ? `Next: ${myStatus.detail}.${selected ? ' That game is below.' : ''}`
              : status.kind === 'eliminated'
                ? `${myStatus.detail} No game this week. Here's how the rest of the league is doing.`
                : 'No game for you this week. Here are the league’s games.'}
          </div>
        </div>
      )}

      {chop ? (
        <ChopList chop={chop} me={meRosterId} />
      ) : pairings.length === 0 ? (
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted ring-1 ring-transparent">
          {isChopped(league) ? 'A chopped league has no head-to-head games: the lowest score each week is out.' : `No games on the schedule in Week ${currentWeek}.`}
        </div>
      ) : (
        <>
          {games}

          {sides && (
            <>
              <section data-tour="matchup" className="overflow-hidden rounded-2xl bg-panel">
                <div className="border-b border-line px-4 py-2 text-center text-[12px] font-semibold text-muted">
                  {glue(labelOf(selected!))}
                  {labelOf(selected!) !== `Week ${currentWeek}` && `, Week\u00a0${currentWeek}`}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-3 px-4 py-4">
                  <Score side={sides[0]} me={sides[0].team.rosterId === meRosterId} seed={seeds?.get(sides[0].team.rosterId) ?? null} played={seasonOver} bestBall={league.settings.best_ball === 1} />
                  <span className="self-center text-[12px] font-semibold text-faint">vs</span>
                  <Score side={sides[1]} me={sides[1].team.rosterId === meRosterId} seed={seeds?.get(sides[1].team.rosterId) ?? null} played={seasonOver} bestBall={league.settings.best_ball === 1} right />
                </div>
                {!seasonOver && <div className="px-4 pb-4">
                  {over ? (
                    <p className="tabular text-center text-[14px] font-semibold">
                      {win === 0.5
                        ? 'It’s a tie'
                        : `${sides[win > 0.5 ? 0 : 1].team.rosterId === meRosterId ? 'You' : sides[win > 0.5 ? 0 : 1].team.name} won by ${fmt1(Math.abs(sides[0].total.actual - sides[1].total.actual))}`}
                    </p>
                  ) : (
                    <>
                      <FieldBar win={win} />
                      <div className="mt-2.5 flex justify-between text-[13px]">
                        <span className="tabular font-semibold text-brand">{winLabel(win, over)} to win</span>
                        <span className="tabular font-semibold text-muted">{winLabel(1 - win, over)} to win</span>
                      </div>
                    </>
                  )}
                  {last && <LastWord last={last} sides={game.sides} me={meRosterId} players={players} />}
                  {best !== null && <p className="tabular mt-1 text-[11.5px] text-muted">That's with the lineups set in Sleeper now. With your best lineup set there, you'd be {winLabel(best)} to win.</p>}
                  {league.settings.best_ball === 1 && !over && <p className="mt-1 text-[11.5px] text-muted">{BEST_BALL_LOW}</p>}
                </div>}
              </section>

              <section className="overflow-hidden rounded-2xl bg-panel">
                <header className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-3 py-2 text-[12px] font-semibold text-muted sm:px-4">
                  <span>Starters</span>
                  <span className="w-9 sm:w-11" />
                  <span className="text-right">{seasonOver ? 'Points' : <NumberKeyButton lab={board.lab} />}</span>
                </header>
                {!seasonOver && <CompareSwitch lab={board.lab} className="border-b border-line/60 px-3 sm:px-4" />}
                {sides[0].starters.map((s, i) => (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 border-b border-line/60 px-3 py-1.5 last:border-b-0 sm:px-4 sm:py-2">
                    {starterCell(s)}
                    <span className="flex self-center"><SlotBadge slot={s.slot} /></span>
                    {starterCell(sides[1].starters[i], true)}
                  </div>
                ))}
              </section>

              <section className="overflow-hidden rounded-2xl bg-panel">
                <button
                  type="button"
                  onClick={() => setShowBench((b) => !b)}
                  aria-expanded={showBench}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[12px] font-semibold text-muted hover:text-ink"
                >
                  Bench
                  <Dots end className="tabular text-[11.5px]">
                    {showBench ? 'Hide' : `${fmt1(sides[0].bench.reduce((s, l) => s + l.actual, 0))} vs ${fmt1(sides[1].bench.reduce((s, l) => s + l.actual, 0))} pts on the bench · Show`}
                  </Dots>
                </button>
                {showBench &&
                  Array.from({ length: Math.max(sides[0].bench.length, sides[1].bench.length) }, (_, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 border-t border-line/60 px-3 py-1.5 sm:px-4 sm:py-2">
                      <PlayerCell line={sides[0].bench[i] ?? null} players={players} sleeper={sleeperOf} opponent={opponent} weather={weather} onOpen={seasonOver ? undefined : setCard} empty="" />
                      <span className="flex self-center"><SlotBadge slot="BN" /></span>
                      <PlayerCell line={sides[1].bench[i] ?? null} players={players} sleeper={sleeperOf} opponent={opponent} weather={weather} onOpen={seasonOver ? undefined : setCard} right empty="" />
                    </div>
                  ))}
              </section>

              {!seasonOver && <p className="text-[11.5px] leading-relaxed text-faint">
                The win chance compares the two projected totals and allows for how far projections typically miss.{' '}
                {league.settings.best_ball === 1
                  ? 'Best ball: each lineup is the best one on pace, and the score is the best one so far.'
                  : 'These are the lineups set in Sleeper now. To change yours, go to Sleeper.'}
                {sides.some((x) => x.starters.some((s) => s.sub?.options.length)) &&
                  ' Sleeper keeps auto-subs private, so a starter likelier to sit than play is assumed to have his best bench player behind him. Tap an auto-sub to match the one you set in Sleeper: that changes the numbers here, not your team. His points count toward the total at the chance he’s needed.'}
              </p>}
            </>
          )}
        </>
      )}

      {card && <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={[currentWeek]} onClose={closeCard} />}
    </div>
  )
}

/** A chopped league's week: every team still in, the likeliest to go first. */
function ChopList({ chop, me }: { chop: Chop; me: number }) {
  const scored = chop.over || chop.teams.some((x) => x.side.total.actual)
  return (
    <>
      <section data-tour="matchup" className="overflow-hidden rounded-2xl bg-panel">
        <header className="flex justify-between gap-3 border-b border-line px-4 py-2 text-[12px] font-semibold text-muted">
          <span>The lowest score is{'\u00a0'}out</span>
          {!chop.over && <span className="text-right">Chance of being{'\u00a0'}lowest</span>}
        </header>
        {chop.teams.map(({ side: { team, total }, chance }) => (
          <div
            key={team.rosterId}
            className={`flex items-center gap-3 border-b border-line/60 px-4 py-2.5 last:border-b-0 ${team.rosterId === me ? 'bg-brand/[0.07]' : ''}`}
          >
            <TeamAvatar url={team.avatarUrl} name={team.name} size={32} />
            <div className="min-w-0 flex-1">
              <div className={`break-words text-[14px] font-semibold ${team.rosterId === me ? 'text-brand' : ''}`}>{team.name}</div>
              <Dots className="tabular text-[12px] text-muted">
                {scored && <span><span className="font-semibold text-ink">{fmt1(total.actual)}</span> {chop.over ? 'final' : 'so far'}</span>}
                {!chop.over && `${fmt1(total.live)} projected`}
                {!chop.over && (total.yetToPlay ? `${total.yetToPlay} left` : 'all done')}
              </Dots>
            </div>
            <span className={`tabular shrink-0 text-[20px] font-bold ${chopTone(chance, chop.teams.length)}`}>
              {chopLabel(chance, chop.over, chop.teams.length)}
            </span>
          </div>
        ))}
      </section>
      {!chop.over && (
        <p className="text-[11.5px] leading-relaxed text-faint">
          Estimated from each team's points so far, its projection for what's left, and how far those projections typically miss. Lineups are
          the ones set in Sleeper, with the best bench player assumed as auto-sub for a starter likely to sit, where the league has them. A tie for lowest splits the chance. Players hurt mid-game still count in full.
        </p>
      )}
    </>
  )
}

/** What the last player or two still have to do. */
function LastWord({ last, sides, me, players }: { last: LastPlayers; sides: [Side, Side]; me: number; players: Map<string, Player> }) {
  const { left, lead } = last
  const whoOf = (i: 0 | 1) => (sides[i].team.rosterId === me ? 'you' : sides[i].team.name)
  const man = (i: 0 | 1) => (
    <span className={`font-semibold text-ink ${nameWrap(shortName(players.get(left[i]!), left[i]!))}`}>
      <span className="mr-1 inline-block align-middle">
        <PlayerAvatar id={left[i]!} pos={players.get(left[i]!)?.pos ?? '?'} size={20} />
      </span>
      {shortName(players.get(left[i]!), left[i]!)}
    </span>
  )
  const ahead = lead >= 0 ? 0 : 1
  const by = Number(Math.abs(lead).toFixed(2))
  const score = !by ? 'All square' : whoOf(ahead) === 'you' ? `You lead by ${by}` : `${whoOf(ahead)} leads by ${by}`
  const only = left[0] ? 0 : 1
  return (
    <div className="tabular mt-2 text-[12.5px] leading-relaxed text-muted">
      {left[0] && left[1] ? (
        <>
          {score}, with {man(0)} left for {whoOf(0)} and {man(1)} for {whoOf(1)}.
        </>
      ) : by && only !== ahead ? (
        <>
          {man(only)} has to score more than {by} from here to win it for {whoOf(only)}.
        </>
      ) : (
        <>
          {score}, with only {man(only)} left to play, for {whoOf(only)}.
        </>
      )}
    </div>
  )
}

function Score({ side, me, right, seed, played, bestBall }: { side: Side; me: boolean; right?: boolean; seed: number | null; played: boolean; bestBall: boolean }) {
  const { team, total, extra } = side
  const done = allPlayed([side]) && !extra?.projected
  const started = side.starters.some((s) => s.line?.game && s.line.game.state !== 'pre')
  // Best ball's lineup is only known afterwards, so it had no projection going in.
  const playing = [...side.starters.map((s) => s.line), ...(bestBall ? side.bench : [])].filter((l) => l?.game?.state === 'in' && l.remaining > 0 && l.proj > 0).length
  const toPlay = total.yetToPlay - playing
  const left = [playing ? `${playing} playing` : '', toPlay ? `${toPlay} to play` : ''].filter(Boolean).join(', ')
  const proj = done ? (bestBall || side.starters.some((s) => s.line?.late) ? null : total.before) : total.live
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${right ? 'items-end text-right' : 'items-start'}`}>
      {/* A phone's half is too narrow for a name beside the picture. */}
      <div className={`flex w-full min-w-0 gap-x-2 gap-y-1.5 max-sm:flex-col sm:items-center ${right ? 'max-sm:items-end sm:flex-row-reverse' : ''}`}>
        <TeamAvatar url={team.avatarUrl} name={team.name} size={36} />
        <div className="max-w-full min-w-0">
          <div className={`break-words text-[14px] font-bold ${me ? 'text-brand' : ''}`}>{team.name}</div>
          <Dots end={right} className="text-[11px] text-muted">
            {`${team.record.wins}-${team.record.losses}${team.record.ties ? `-${team.record.ties}` : ''}`}
            {!!seed && `${ordinal(seed)} seed`}
            <span>@{team.ownerName}</span>
          </Dots>
        </div>
      </div>
      <div className="tabular display mt-auto text-[clamp(28px,10vw,46px)] leading-none">{fmt1(total.actual)}</div>
      <Dots end={right} className="text-[11.5px] text-muted">
        {played ? 'Final' : proj !== null && <span>{started && !done ? 'On\u00a0pace\u00a0for' : 'Proj'}{'\u00a0'}<span className={`tabular font-semibold ${done ? '' : 'text-ink'}`}>{fmt1(proj)}</span></span>}
        {!played && <span className="text-faint">{left ? glue(left) : 'Final'}</span>}
      </Dots>
      {extra && (
        <div className="text-[11px] text-faint">
          Two-week round: {extra.banked ? `${fmt1(extra.banked)} from ${played ? 'the first' : 'last'} week` : ''}
          {extra.banked && extra.projected ? ', ' : ''}
          {extra.projected ? `${fmt1(extra.projected)} projected next week` : ''}
        </div>
      )}
    </div>
  )
}

/** Who comes in if a starter sits: assumed, or as picked here. */
function SubRow({ starter, sub, players, right, onPick }: { starter: string; sub: AutoSub; players: Map<string, Player>; right: boolean; onPick: (id: string) => void }) {
  const face = (id: string, size: number) => <PlayerAvatar id={id} pos={players.get(id)?.pos ?? '?'} size={size} />
  const on = sub.line
  const name = on && shortName(players.get(on.id), on.id)
  return (
    <div className={`mt-1 flex ${right ? 'justify-end' : ''}`}>
      <Picker
        label={`If ${shortName(players.get(starter), starter)} sits`}
        value={on?.id ?? ''}
        choices={[
          ...sub.options.map((o) => ({ value: o.id, label: shortName(players.get(o.id), o.id), note: `${players.get(o.id)?.pos ?? '?'} · ${fmt1(o.live)} projected`, icon: face(o.id, 30) })),
          { value: '', label: 'No auto-sub' },
        ]}
        onChange={onPick}
        className={`relative flex max-w-full items-center gap-1 rounded-xl bg-panel-3 px-1.5 py-1 text-[11px] text-muted after:absolute after:-inset-1.5 after:content-[''] hover:bg-line ${right ? 'text-right' : 'text-left'}`}
      >
        {on && face(on.id, 20)}
        <span className="min-w-0 break-words">
          {on ? (
            <>
              {sub.picked ? 'Auto-sub' : 'Likely sub'} <span className="tabular font-semibold text-ink">{fmt1(on.live)}</span> <span className="block font-semibold text-ink">{name}</span>
            </>
          ) : (
            'No auto-sub'
          )}
        </span>
        <Arrow />
      </Picker>
    </div>
  )
}

function PlayerCell({
  line, players, sleeper, opponent, weather, onOpen, right, empty = 'Empty slot',
}: {
  line: LiveLine | null
  players: Map<string, Player>
  /** Left out once the season is over: the card is about games to come. */
  onOpen?: (id: string) => void
  /** Sleeper's own projection for him. */
  sleeper: (id: string) => number | undefined
  /** Who his team plays, e.g. "@ ARI". */
  opponent: (id: string) => string
  weather: (id: string) => GameWeather | undefined
  right?: boolean
  empty?: string
}) {
  if (!line) return <span className={`text-[12px] text-down ${right ? 'text-right' : ''}`}>{empty}</span>
  const p = players.get(line.id)
  const pos = p?.pos ?? '?'
  const g = line.game
  const hurt = line.factor < 1 ? (line.factor === 0 ? 'Out of the game' : line.factor <= 0.2 ? 'Doubtful to return' : 'Questionable to return') : null
  const status = hurt ?? (line.bye ? 'Bye' : g ? g.label : p?.team ? '' : 'Free agent')
  const statusTone = hurt ? 'text-down' : line.bye ? 'text-faint' : g?.state === 'in' ? 'text-up' : g?.state === 'post' ? 'text-muted' : 'text-faint'
  const state = g?.state === 'in' ? 'live' : g?.state === 'post' ? 'final' : 'pre'
  // The finished season's card is the scores alone.
  const { main, note } = onOpen ? weekNumbers(state, { ...line, total: line.live }) : { main: line.actual, note: '' }
  const who = (
    <span>
      <PosText pos={pos} /> {onOpen && p?.team}
    </span>
  )
  const vs = onOpen && !line.bye && opponent(line.id) ? <span>{solid(opponent(line.id))}{(!g || g.state === 'pre') && <WeatherMark weather={weather(line.id)} pos={pos} />}</span> : null
  const when = onOpen && status ? <span className={statusTone}>{status}</span> : null
  const practice = onOpen && !line.bye && (!g || g.state === 'pre') && (p?.week?.carried || p?.week?.newer || p?.week?.status === 'Questionable') ? <PracticeNote player={p} plays={line.plays} /> : null
  return (
    <button
      type="button"
      disabled={!onOpen}
      onClick={() => onOpen?.(line.id)}
      className={`flex w-full min-w-0 items-start gap-2 rounded-lg text-left transition enabled:hover:bg-panel-2 max-sm:flex-col-reverse max-sm:items-stretch max-sm:gap-0.5 ${right ? 'text-right sm:flex-row-reverse' : ''}`}
    >
      <span className="max-sm:hidden">
        <PlayerAvatar id={line.id} pos={pos} size={30} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[12.5px] font-semibold sm:text-[13px]">
          {shortName(p, line.id)}
          {onOpen && <InjuryTag player={p} />}
        </span>
        <Dots end={right} className="text-[10.5px] text-muted sm:text-[11px]">
          {who}
          {vs}
          {when && <span className="max-sm:hidden">{when}</span>}
          {practice && <span className="max-sm:hidden">{practice}</span>}
        </Dots>
        {/* Phones: always its own line, where a half is too narrow for both. */}
        {(when || practice) && (
          <span className="block sm:hidden">
            <Dots end={right} className="text-[10.5px] text-muted">
              {when}
              {practice}
            </Dots>
          </span>
        )}
      </span>
      {/* Phones: his picture and points over the name, which gets the whole half. */}
      <span className={`shrink-0 max-sm:flex max-sm:items-center max-sm:gap-2 ${right ? 'max-sm:flex-row-reverse sm:text-left' : 'sm:text-right'}`}>
        <span className="sm:hidden">
          <PlayerAvatar id={line.id} pos={pos} size={28} />
        </span>
        {/* The smallest phones: one over the other, clear of the slot in the middle. */}
        <span className={`max-sm:flex max-sm:items-center max-sm:gap-2 max-[23.4rem]:block ${right ? 'max-sm:flex-row-reverse' : ''}`}>
          <span className={`tabular block text-[14px] font-bold max-sm:leading-tight ${onOpen && (line.bye || state === 'pre') ? 'text-muted' : ''}`}>{onOpen && line.bye ? '–' : fmt1(main)}</span>
          {onOpen && <span className="tabular block text-[10.5px] whitespace-nowrap text-muted max-sm:leading-tight">{line.bye ? 'bye' : note}</span>}
        </span>
        {onOpen && !line.bye && <VsSleeper ours={state === 'pre' ? main : state === 'final' && !line.late ? line.before : null} sleeper={sleeper(line.id)} right={!right} />}
      </span>
    </button>
  )
}
