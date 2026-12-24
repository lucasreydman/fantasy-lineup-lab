import { useCallback, useMemo, useState } from 'react'
import { describeStatus, matchName, playoffSeeds, roundOfWeek, seasonStatus, sidesOf, standingOrder, TONE_CLASS, type SeasonStatus } from '../lib/bracket'
import { starterSlots } from '../lib/lineup'
import { liveLine, liveTotal, liveWinChance, roundExtra, withRound, type LiveLine, type LiveTotal, type RoundExtra } from '../lib/liveMatchup'
import { playoffRounds } from '../lib/power'
import type { ProjectionMode } from '../lib/scoring'
import { pairRows } from '../lib/sleeper'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { useLeagueBoard } from '../lib/useProjections'
import { useLiveWeek } from '../lib/useLiveWeek'
import type { LiveWeek } from '../lib/live'
import { BoardSheet } from './BoardSheet'
import { shortName } from './PlayerRow'
import { ProjectionToggle } from './ProjectionToggle'
import { fmt1, InjuryTag, PlayerAvatar, PosText, PracticeNote, SlotBadge, Spinner, TeamAvatar } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  onMode: (m: ProjectionMode) => void
  /** The tab is on screen: only then does it keep refreshing during games. */
  active: boolean
  /** The app's live week: game clocks, kept current. */
  live?: LiveWeek | null
  /** Changes when projections should be fetched again. */
  refresh?: number
}

const isTitle = (label: string) => label !== 'Consolation' && !label.includes('place')
const pairKey = (p: [number, number]) => [...p].sort((a, b) => a - b).join('-')

interface Side {
  team: Team
  row: MatchupRow | undefined
  starters: { slot: string; line: LiveLine | null }[]
  bench: LiveLine[]
  /** This week alone. */
  week: LiveTotal
  /** The matchup: this week, plus the other week of a two-week round. */
  total: LiveTotal
  extra: RoundExtra | undefined
}

/** You against this week's opponent, live: points so far, what's left, a projected final and a win chance. */
export function Matchup({ league, teams, players, currentWeek, meRosterId, mode, onMode, active, live: appLive, refresh }: Props) {
  const round = roundOfWeek(league.settings, currentWeek)
  const lastRoundWeek = Math.max(currentWeek, ...(round > 0 ? (playoffRounds(league.settings)[round - 1] ?? []) : []))
  // Each player's whole-game projection (`scorer.proj`); points so far come from Sleeper's own scoring in the matchup rows.
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastRoundWeek, mode, null, refresh)
  const [pick, setPick] = useState<string | null>(null)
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
  const live = useLiveWeek(league, currentWeek, active, focusOf, teamOf, appLive)
  const { rows, games, brackets, updated, anyLive } = live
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

  const stats = appLive && appLive.week === currentWeek && appLive.season === league.season ? appLive.stats : null
  const sides = useMemo((): [Side, Side] | null => {
    if (!board || !rows || !selected) return null
    const slots = starterSlots(league.roster_positions)
    const posOf = (id: string) => players.get(id)?.pos ?? '?'
    const positionsOf = (id: string) => players.get(id)?.positions ?? []
    const later = live.roundWeeks.filter((w) => w > currentWeek)
    const onField = (id: string) => (stats?.get(id)?.gp ?? 0) > 0
    const lineOf = (row: MatchupRow, id: string) =>
      liveLine(
        id,
        row.players_points?.[id] ?? 0,
        // On the field, he's playing, whatever his tag said.
        (onField(id) ? board.scorer.ifPlays : board.scorer.points)(id, currentWeek),
        players.get(id)?.team,
        games,
        board.projections.get(id)?.[currentWeek] === null,
        live.factorOf(id),
        posOf(id),
      )
    const build = (rosterId: number): Side => {
      const team = byId.get(rosterId)!
      const row = rows.find((r) => r.roster_id === rosterId)
      const starterIds = row?.starters ?? []
      const starters = slots.map((slot, i) => {
        const id = starterIds[i]
        return { slot, line: row && id && id !== '0' ? lineOf(row, id) : null }
      })
      const sidelined = new Set([...team.reserve, ...team.taxi, ...starterIds])
      const bench = row ? (row.players ?? []).filter((id) => !sidelined.has(id)).map((id) => lineOf(row, id)) : []
      bench.sort((a, b) => b.actual - a.actual || b.proj - a.proj)
      const week = liveTotal(starters.flatMap((s) => (s.line ? [s.line] : [])), posOf)
      // A two-week round: the earlier week's points and the later week's projection count too.
      const extra = roundExtra(live.earlier.get(rosterId) ?? 0, later, slots, team.active, board.scorer.points, positionsOf, posOf)
      return { team, row, starters, bench, week, total: withRound(week, extra), extra }
    }
    return [build(selected[0]), build(selected[1])]
  }, [board, rows, selected, league.roster_positions, byId, players, games, currentWeek, live, stats])

  if (error || loadError)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-line">
        <p className="text-[13px] text-down">Couldn't load the matchup: {error ?? loadError}</p>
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
  if (!board || !rows)
    return (
      <div className="flex justify-center rounded-2xl bg-panel py-16 ring-1 ring-line">
        <Spinner label="Loading the matchup…" />
      </div>
    )

  const myStatus = status ? describeStatus(status, nameOf, brackets ?? undefined) : null
  const playing = !!pairings.find((p) => p.includes(meRosterId))
  const win = sides ? liveWinChance(sides[0].total, sides[1].total) : 0.5
  // Both lineups have finished: the result is in.
  const decided = !!sides && sides[0].total.yetToPlay === 0 && sides[1].total.yetToPlay === 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">
            Week {currentWeek} matchup
            {myStatus && status?.kind !== 'regular' && (
              <span className={`ml-2 align-middle rounded-full px-2.5 py-0.5 text-[11px] font-bold ${TONE_CLASS[myStatus.tone]}`}>{myStatus.pill}</span>
            )}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Live from Sleeper{updated && ` · updated ${new Date(updated).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
            {live.error ? <span className="text-down"> · couldn't refresh</span> : anyLive && active && ' · refreshes every minute while games are on'}
            <button type="button" onClick={live.refresh} className="ml-2 font-semibold text-teal hover:underline">
              Refresh
            </button>
          </p>
        </div>
        <ProjectionToggle mode={mode} onChange={onMode} blend={board.blend} />
      </div>

      {status && status.kind !== 'regular' && !playing && myStatus && (
        <div className={`rounded-2xl px-4 py-3 text-[13px] ring-1 ${status.kind === 'bye' ? 'bg-teal/[0.07] ring-teal/30' : 'bg-panel ring-line'}`}>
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

      {pairings.length === 0 ? (
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted ring-1 ring-line">
          {league.league_id === 'demo' ? 'The demo league has no Sleeper matchups.' : `No games on the schedule in Week ${currentWeek}.`}
        </div>
      ) : (
        <>
          {/* Padding inside the scroller, so the rings on the cards aren't clipped by it. */}
          <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 py-1" role="tablist" aria-label="Games this week">
            {pairings.map((p) => {
              const on = !!selected && pairKey(p) === pairKey(selected)
              const mine = p.includes(meRosterId)
              const pts = (id: number) => rows.find((r) => r.roster_id === id)?.points ?? 0
              const lead = pts(p[0]) === pts(p[1]) ? null : pts(p[0]) > pts(p[1]) ? p[0] : p[1]
              return (
                <button
                  key={pairKey(p)}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setPick(pairKey(p))}
                  className={`w-52 shrink-0 snap-start rounded-xl px-3 py-2 text-left transition ${
                    on ? 'bg-panel-2 ring-2 ring-teal' : 'bg-panel ring-1 ring-line hover:bg-panel-2'
                  }`}
                >
                  <div className={`mb-1.5 text-[10.5px] font-semibold ${mine ? 'text-teal' : 'text-muted'}`}>
                    {mine ? `Your game · ${labelOf(p)}` : labelOf(p)}
                  </div>
                  {p.map((id) => (
                    <div key={id} className="flex items-center gap-2 py-0.5">
                      <TeamAvatar url={byId.get(id)?.avatarUrl ?? null} name={nameOf(id)} size={18} />
                      <span
                        className={`min-w-0 flex-1 break-words text-[12.5px] ${id === lead ? 'font-semibold text-ink' : 'text-muted'} ${
                          id === meRosterId ? 'text-teal' : ''
                        }`}
                      >
                        {nameOf(id)}
                      </span>
                      <span className={`tabular shrink-0 text-[12.5px] ${id === lead ? 'font-bold text-ink' : 'text-muted'}`}>{fmt1(pts(id))}</span>
                    </div>
                  ))}
                </button>
              )
            })}
          </div>

          {sides && (
            <>
              <section className="overflow-hidden rounded-2xl bg-panel ring-1 ring-line">
                <div className="border-b border-line px-4 py-2 text-center text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  {labelOf(selected!)}
                  {labelOf(selected!) !== `Week ${currentWeek}` && ` · Week ${currentWeek}`}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4 py-4">
                  <Score side={sides[0]} me={sides[0].team.rosterId === meRosterId} seed={seeds?.get(sides[0].team.rosterId) ?? null} />
                  <span className="text-[12px] font-semibold text-faint">vs</span>
                  <Score side={sides[1]} me={sides[1].team.rosterId === meRosterId} seed={seeds?.get(sides[1].team.rosterId) ?? null} right />
                </div>
                <div className="px-4 pb-4">
                  <div className="flex h-2 overflow-hidden rounded-full bg-panel-3">
                    <span className="h-full bg-teal transition-all" style={{ width: `${win * 100}%` }} />
                    <span className="h-full flex-1 bg-te/70" />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[11.5px]">
                    <span className="tabular font-semibold text-teal">{pctLabel(win, decided)} to win</span>
                    <span className="tabular font-semibold text-te">{pctLabel(1 - win, decided)}</span>
                  </div>
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl bg-panel ring-1 ring-line">
                <header className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-muted sm:px-4">
                  <span>Starters</span>
                  <span className="w-9 sm:w-11" />
                  <span className="text-right">pts · proj</span>
                </header>
                {sides[0].starters.map((s, i) => (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line/60 px-3 py-2 last:border-b-0 sm:px-4">
                    <PlayerCell line={s.line} players={players} onOpen={setCard} />
                    <SlotBadge slot={s.slot} />
                    <PlayerCell line={sides[1].starters[i]?.line ?? null} players={players} onOpen={setCard} right />
                  </div>
                ))}
              </section>

              <section className="overflow-hidden rounded-2xl bg-panel ring-1 ring-line">
                <button
                  type="button"
                  onClick={() => setShowBench((b) => !b)}
                  aria-expanded={showBench}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-[12px] font-semibold uppercase tracking-wider text-muted hover:text-ink"
                >
                  Bench
                  <span className="text-[11.5px] normal-case tracking-normal">
                    {showBench ? 'Hide' : `${fmt1(sides[0].bench.reduce((s, l) => s + l.actual, 0))} vs ${fmt1(sides[1].bench.reduce((s, l) => s + l.actual, 0))} on the bench · Show`}
                  </span>
                </button>
                {showBench &&
                  Array.from({ length: Math.max(sides[0].bench.length, sides[1].bench.length) }, (_, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-t border-line/60 px-3 py-2 sm:px-4">
                      <PlayerCell line={sides[0].bench[i] ?? null} players={players} onOpen={setCard} empty="" />
                      <SlotBadge slot="BN" />
                      <PlayerCell line={sides[1].bench[i] ?? null} players={players} onOpen={setCard} right empty="" />
                    </div>
                  ))}
              </section>

              <p className="text-[11.5px] leading-relaxed text-faint">
                Points are Sleeper's live scoring. The projected final is each starter's points so far plus his projection for the part of
                his game still to play; the win chance comes from how far those projections typically miss. Lineups are the ones set in Sleeper.
              </p>
            </>
          )}
        </>
      )}

      {card && <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={[currentWeek]} onClose={closeCard} />}
    </div>
  )
}

/** Never 0% or 100% while there's football left to play. */
const pctLabel = (x: number, decided = false) =>
  decided ? `${Math.round(x * 100)}%` : x >= 0.995 ? '>99%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`

function Score({ side, me, right, seed }: { side: Side; me: boolean; right?: boolean; seed: number | null }) {
  const { team, total, extra } = side
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${right ? 'items-end text-right' : 'items-start'}`}>
      <div className={`flex min-w-0 items-center gap-2 ${right ? 'flex-row-reverse' : ''}`}>
        <TeamAvatar url={team.avatarUrl} name={team.name} size={36} />
        <div className="min-w-0">
          <div className={`break-words text-[14px] font-bold ${me ? 'text-teal' : ''}`}>{team.name}</div>
          <div className="break-words text-[11px] text-muted">
            {team.record.wins}-{team.record.losses}
            {team.record.ties ? `-${team.record.ties}` : ''}
            {seed ? ` · ${seed} seed` : ''} · @{team.ownerName}
          </div>
        </div>
      </div>
      <div className="tabular text-[34px] leading-none font-bold tracking-tight">{fmt1(total.actual)}</div>
      <div className="text-[11.5px] text-muted">
        Proj <span className="tabular font-semibold text-ink">{fmt1(total.live)}</span>
        <span className="text-faint"> · {total.yetToPlay ? `${total.yetToPlay} left to play` : 'all done'}</span>
      </div>
      {extra && (
        <div className="text-[11px] text-faint">
          Two-week round: {extra.banked ? `${fmt1(extra.banked)} from last week` : ''}
          {extra.banked && extra.projected ? ' · ' : ''}
          {extra.projected ? `${fmt1(extra.projected)} projected next week` : ''}
        </div>
      )}
    </div>
  )
}

function PlayerCell({
  line, players, onOpen, right, empty = 'Empty slot',
}: {
  line: LiveLine | null
  players: Map<string, Player>
  onOpen: (id: string) => void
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
  return (
    <button
      type="button"
      onClick={() => onOpen(line.id)}
      className={`flex min-w-0 items-center gap-2 rounded-lg text-left transition hover:bg-panel-2 ${right ? 'flex-row-reverse text-right' : ''}`}
    >
      <span className="hidden sm:block">
        <PlayerAvatar id={line.id} pos={pos} size={30} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[12.5px] font-semibold sm:text-[13px]">
          {shortName(p, line.id)}
          <InjuryTag player={p} />
        </span>
        <span className="block break-words text-[10.5px] text-muted sm:text-[11px]">
          <PosText pos={pos} /> {p?.team ?? ''} <span className={statusTone}>{status && `· ${status}`}</span>
          {!line.bye && (!g || g.state === 'pre') && <PracticeNote player={p} />}
        </span>
      </span>
      <span className={`shrink-0 ${right ? 'text-left' : 'text-right'}`}>
        <span className={`tabular block text-[14px] font-bold ${g?.state === 'pre' && !line.actual ? 'text-faint' : ''}`}>{fmt1(line.actual)}</span>
        <span className="tabular block text-[10.5px] text-muted">{line.bye ? 'bye' : fmt1(line.live)}</span>
      </span>
    </button>
  )
}
