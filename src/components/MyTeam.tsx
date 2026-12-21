import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { playerFlags, type Flag } from '../lib/flags'
import { bestOpenLineup, optimizeLineup, rosterLimit, starterSlots, type Lineup } from '../lib/lineup'
import { liveTotal, liveWinChance, roundExtra, rowLines, withRound } from '../lib/live'
import { edgeReliability, rankPlayers, returnDiscount } from '../lib/playerRanks'
import { phi, positionDepth, scoreSd } from '../lib/power'
import type { ProjectionMode } from '../lib/scoring'
import { aliveTeams, describeStatus, playoffSeeds, seasonStatus, standingOrder, survivalWeights, TONE_CLASS } from '../lib/bracket'
import { playoffWeeks } from '../lib/season'
import { pairRows } from '../lib/sleeper'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { useLiveWeek } from '../lib/useLiveWeek'
import { useLeagueBoard } from '../lib/useProjections'
import { pickupCandidates, suggestMoves } from '../lib/waivers'
import { BoardSheet, opponentOf } from './BoardSheet'
import { FLAG_STYLE } from './PlayerSheet'
import { shortName } from './PlayerRow'
import { ProjectionToggle } from './ProjectionToggle'
import { fmt1, GradeChip, GradeStack, InjuryTag, PlayerAvatar, PosText, signed, SlotBadge, Spinner, TeamAvatar, tierColor } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  onMode: (m: ProjectionMode) => void
  onNavigate: (view: 'trade' | 'players' | 'power' | 'matchup') => void
  /** The tab is on screen: only then does it keep refreshing during games. */
  active: boolean
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const rankOf = (values: number[], i: number) => 1 + values.filter((v) => v > values[i] + 1e-9).length

const pct = (x: number) => (x >= 1 ? '100%' : x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)

export function MyTeam({ league, teams, players, currentWeek, meRosterId, mode, onMode, onNavigate, active }: Props) {
  const [teamId, setTeamId] = useState(meRosterId)
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])

  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode)
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])

  const team = teams.find((t) => t.rosterId === teamId) ?? teams[0]
  const isMe = team.rosterId === meRosterId
  const teamOf = useCallback((id: string) => players.get(id)?.team, [players])
  // In-game news is watched for this team and whoever it plays.
  const focusOf = useCallback(
    (r: MatchupRow[]) => pairRows(r).find((p) => p.includes(team.rosterId)) ?? [team.rosterId],
    [team.rosterId],
  )
  const live = useLiveWeek(league, currentWeek, active, focusOf, teamOf)
  const { rows, games, brackets } = live
  const pairings = useMemo(() => (rows ? pairRows(rows) : []), [rows])
  const pair = pairings.find((p) => p.includes(team.rosterId))

  const status = brackets ? seasonStatus(team.rosterId, brackets, league.settings, currentWeek) : null
  const nameOf = (id: number) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`
  const statusText = status && status.kind !== 'regular' ? describeStatus(status, nameOf, brackets ?? undefined) : null
  const noGame = !!status && (status.kind === 'bye' || status.kind === 'eliminated' || status.kind === 'missed' || status.kind === 'finished')
  const seeds = useMemo(() => (brackets ? playoffSeeds(brackets.winners, standingOrder(teams)) : null), [brackets, teams])

  // League-wide numbers: every team's best lineup each week, position strength, and player ranks.
  const leagueView = useMemo(() => {
    if (!board) return null
    const points = board.scorer.points
    const posOf = (id: string) => players.get(id)?.pos ?? '?'
    const lineup = (t: Team, w: number) =>
      optimizeLineup(slots, t.active.map((id) => ({ id, positions: players.get(id)?.positions ?? [], points: points(id, w) })))
    const thisWeek = teams.map((t) => lineup(t, currentWeek))
    const byWeek = teams.map((t) => rosWeeks.map((w) => lineup(t, w)))
    const rosAvg = byWeek.map((lus) => lus.reduce((sum, lu) => sum + lu.total, 0) / rosWeeks.length)
    const depth = positionDepth(slots)
    const strength = Object.fromEntries(
      Object.keys(depth).map((pos) => [
        pos,
        teams.map((t) => {
          const group = [...t.active, ...t.reserve].filter((id) => posOf(id) === pos)
          const total = rosWeeks.reduce(
            (sum, w) => sum + group.map((id) => points(id, w)).sort((a, b) => b - a).slice(0, depth[pos]).reduce((s, x) => s + x, 0),
            0,
          )
          return total / rosWeeks.length
        }),
      ]),
    )
    const owned = new Set(teams.flatMap((t) => [...t.active, ...t.reserve, ...t.taxi]))
    const ranks = rankPlayers({
      teams: teams.length,
      slots,
      weeks: rosWeeks,
      ids: [...board.projections.keys()].filter((id) => players.get(id)?.team || owned.has(id)),
      points,
      posOf,
      reliability: edgeReliability(currentWeek),
      discount: returnDiscount(rosWeeks, points, (id) => points(id, currentWeek) <= 0 && opponentOf(board.projections.get(id), currentWeek) !== 'BYE', (id) => board.actual.get(id)?.last ?? null),
    })
    return { thisWeek, byWeek, rosAvg, strength, ranks, owned, posOf }
  }, [board, players, slots, teams, currentWeek, rosWeeks])

  const mine = useMemo(() => {
    if (!board || !leagueView) return null
    const points = board.scorer.points
    const positionsOf = (id: string) => players.get(id)?.positions ?? []
    const i = teams.indexOf(team)
    const row = rows?.find((r) => r.roster_id === team.rosterId)
    // The roster and lineup as they are in Sleeper right now (the league was loaded earlier; the week's rows are fresh).
    const sidelined = new Set([...team.reserve, ...team.taxi])
    const activeNow = row?.players ? row.players.filter((id) => !sidelined.has(id)) : team.active
    // A team with no game (a bye) has an empty row: its lineup is the one on the roster.
    const setNow = row?.starters?.some((id) => id && id !== '0') ? row.starters : (team.starters ?? [])
    // With no game this week there's nothing to lock in.
    const locked = (id: string) => {
      const g = games.get(players.get(id)?.team ?? '')
      return !noGame && !!g && g.state !== 'pre'
    }
    const lockedCount = activeNow.filter(locked).length
    const candidates0 = activeNow.map((id) => ({ id, positions: positionsOf(id), points: points(id, currentWeek) }))
    // Once games start, the best lineup is the best one still open: started games can't be undone.
    const lineup = lockedCount > 0 ? bestOpenLineup(slots, setNow, candidates0, locked) : optimizeLineup(slots, candidates0)
    const flagsOf = (id: string): Flag[] =>
      playerFlags(players.get(id), { currentWeek, rosWeeks, points, proj: board.projections.get(id) })

    // The lineup set in Sleeper against the best one on these projections.
    const set = setNow.filter((id) => id !== '0' && activeNow.includes(id))
    const best = lineup.slots.flatMap((s) => (s.playerId ? [s.playerId] : []))
    const setTotal = set.reduce((sum, id) => sum + points(id, currentWeek), 0)
    const check =
      set.length > 0
        ? { gain: lineup.total - setTotal, start: best.filter((id) => !set.includes(id)), sit: set.filter((id) => !best.includes(id)) }
        : null

    const alerts = [...best, ...lineup.bench, ...team.reserve]
      .map((id) => ({ id, starting: best.includes(id), flags: flagsOf(id).filter((f) => f.level !== 'info') }))
      .filter((a) => a.flags.length > 0)

    const oppIdx = pair ? teams.findIndex((t) => t.rosterId === pair.find((id) => id !== team.rosterId)) : -1
    const variance = (lu: Lineup) =>
      lu.slots.reduce((sum, s) => sum + (s.playerId ? scoreSd(s.points, leagueView.posOf(s.playerId)) ** 2 : 0), 0)

    // The other week of a two-week playoff round, folded into the matchup.
    const later = live.roundWeeks.filter((w) => w > currentWeek)
    const extraOf = (t: Team) =>
      roundExtra(live.earlier.get(t.rosterId) ?? 0, later, slots, t.rosterId === team.rosterId ? activeNow : t.active, points, positionsOf, leagueView.posOf)

    // Once games start, everything this week is live: points on the board plus what's left to play, lineups as set in Sleeper.
    const liveOf = (rosterId: number) => {
      const r = rows?.find((x) => x.roster_id === rosterId)
      if (!r) return null
      const lines = rowLines(r, points, teamOf, (id) => board.projections.get(id)?.[currentWeek] === null, currentWeek, games, live.factorOf)
      return lines.length ? liveTotal(lines, leagueView.posOf) : null
    }
    const liveAll = live.started && rows ? teams.map((t) => liveOf(t.rosterId)) : null
    const liveMe = liveAll?.[i] ?? null
    const liveOpp = liveAll && oppIdx >= 0 ? liveAll[oppIdx] : null
    let opp = null
    if (oppIdx >= 0) {
      const them = teams[oppIdx]
      if (liveMe && liveOpp) {
        const a = withRound(liveMe, extraOf(team))
        const b = withRound(liveOpp, extraOf(them))
        opp = { team: them, mine: a.live, total: b.live, winPct: liveWinChance(a, b), live: { me: a.actual, them: b.actual } }
      } else {
        const xa = extraOf(team)
        const xb = extraOf(them)
        const a = lineup.total + (xa ? xa.banked + xa.projected : 0)
        const b = leagueView.thisWeek[oppIdx].total + (xb ? xb.banked + xb.projected : 0)
        const v = variance(lineup) + variance(leagueView.thisWeek[oppIdx]) + (xa?.variance ?? 0) + (xb?.variance ?? 0)
        opp = { team: them, mine: a, total: b, winPct: phi((a - b) / Math.sqrt(v || 1)), live: null }
      }
    }

    // How much each week still counts: in the playoffs, the chance this team is still playing then.
    const aliveIds = brackets ? aliveTeams(brackets.winners) : new Set<number>()
    const futureWin = (w: number) => {
      const k = rosWeeks.indexOf(w)
      if (k < 0) return 0.5
      const me = leagueView.byWeek[i][k]
      const rivals = teams.map((_, j) => j).filter((j) => j !== i && aliveIds.has(teams[j].rosterId))
      if (!rivals.length) return 0.5
      return rivals.reduce((sum, j) => {
        const them = leagueView.byWeek[j][k]
        return sum + phi((me.total - them.total) / Math.sqrt(variance(me) + variance(them) || 1))
      }, 0) / rivals.length
    }
    const weights = survivalWeights({ weeks: rosWeeks, settings: league.settings, currentWeek, status, currentWin: opp?.winPct ?? null, futureWin })
    // This week, a pickup only helps from a game not yet started; once every game has, the week is out of reach.
    const weekOpen = !live.started || [...games.values()].some((g) => g.state === 'pre')
    if (!weekOpen) weights.set(currentWeek, 0)
    const weighted = [...weights.values()].some((x) => x < 1)
    const liveWeeks = rosWeeks.filter((w) => (weights.get(w) ?? 0) > 0.005)
    const onRoster = new Set(activeNow)
    const pickupPoints = (id: string, w: number) =>
      w === currentWeek && !onRoster.has(id) && locked(id) ? 0 : points(id, w) * (weights.get(w) ?? 1)

    // Free agents worth a look: what they'd add to this roster's lineups, each week counted at the chance it's still played.
    const candidates = pickupCandidates(leagueView.ranks.players, leagueView.owned, players)
    const pickups = liveWeeks.length
      ? suggestMoves(
          activeNow,
          candidates,
          {
            slots,
            limit: rosterLimit(league.roster_positions),
            weeks: liveWeeks,
            points: pickupPoints,
            positionsOf,
          },
          leagueView.posOf,
          5,
        )
      : []

    const order = standingOrder(teams)
    return {
      lineup, check, alerts, pickups, opp, locked, lockedCount, allLocked: activeNow.length > 0 && lockedCount === activeNow.length,
      weights, weighted, liveWeeks,
      liveMe,
      liveRank: liveAll && liveMe ? 1 + liveAll.filter((t) => t && t.live > liveMe.live + 1e-9).length : null,
      weekRank: rankOf(leagueView.thisWeek.map((l) => l.total), i),
      rosAvg: leagueView.rosAvg[i],
      rosRank: rankOf(leagueView.rosAvg, i),
      standing: order.indexOf(team.rosterId) + 1,
      seed: seeds?.get(team.rosterId) ?? null,
      strength: Object.entries(leagueView.strength).map(([pos, values]) => ({
        pos, value: values[i], rank: rankOf(values, i), best: Math.max(...values), avg: values.reduce((s, x) => s + x, 0) / values.length,
      })),
    }
  }, [board, leagueView, team, teams, players, currentWeek, rosWeeks, slots, league.roster_positions, league.settings, pair, games, rows, live, brackets, status, seeds, teamOf, noGame])

  if (error)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-line">
        <p className="text-[13px] text-down">Couldn't load your team: {error}</p>
        <button type="button" onClick={retry} className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
          Try again
        </button>
      </div>
    )
  if (!board || !leagueView || !mine)
    return (
      <div className="flex justify-center rounded-2xl bg-panel py-16 ring-1 ring-line">
        <Spinner label="Loading your team…" />
      </div>
    )

  const n = teams.length
  const rankTone = (rank: number) => (rank <= Math.max(1, Math.round(n / 3)) ? 'text-up' : rank > n - Math.max(1, Math.round(n / 3)) ? 'text-te' : 'text-ink')
  const playedThisSeason = team.record.wins + team.record.losses + team.record.ties > 0

  const row = (id: string, slot: string) => {
    const p = players.get(id)
    const pos = p?.pos ?? '?'
    const pts = board.scorer.points(id, currentWeek)
    const opp = opponentOf(board.projections.get(id), currentWeek)
    const r = leagueView.ranks.byId.get(id)
    return (
      <button
        key={id}
        type="button"
        onClick={() => setCard(id)}
        className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_4.75rem_3rem] items-center gap-x-2.5 border-b border-line/60 px-3 py-2 text-left transition last:border-b-0 hover:bg-panel-2 sm:px-4 md:grid-cols-[auto_auto_minmax(0,1fr)_6.75rem_3rem_4rem_3rem]"
      >
        <SlotBadge slot={slot} />
        <PlayerAvatar id={id} pos={pos} size={32} />
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold">
            {shortName(p, id)}
            <InjuryTag status={p?.injury ?? null} />
          </span>
          <span className="block truncate text-[11px] text-muted">
            <PosText pos={pos} /> {p?.team ?? 'FA'}
            {opp && <span className="text-faint"> · {opp === 'BYE' ? 'bye' : opp}</span>}
            {opp !== 'BYE' && mine.locked(id) && <span className="text-faint"> · locked</span>}
          </span>
        </span>
        <span className="md:hidden">{r && <GradeStack pos={r.pos} grade={r.grade} shade={r.shade} posRank={r.posRank} />}</span>
        <span className="hidden md:block">{r && <GradeChip pos={r.pos} grade={r.grade} shade={r.shade} />}</span>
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
        </span>
        <span className="tabular text-right text-[14px] font-semibold" style={{ color: tierColor(pos, pts, opp === 'BYE') }}>
          {fmt1(pts)}
        </span>
      </button>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-line transition hover:ring-faint">
          <TeamAvatar url={team.avatarUrl} name={team.name} size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[18px] font-bold tracking-tight">{team.name}</h2>
              {isMe && <span className="shrink-0 rounded bg-teal/20 px-1.5 text-[10px] font-bold text-teal">YOU</span>}
              {statusText && (
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${TONE_CLASS[statusText.tone]}`}>{statusText.pill}</span>
              )}
            </div>
            <div className="truncate text-[12px] text-muted">
              {playedThisSeason ? (
                <>
                  {team.record.wins}-{team.record.losses}
                  {team.record.ties ? `-${team.record.ties}` : ''} · {mine.seed ? `${ordinal(mine.seed)} seed` : `${ordinal(mine.standing)} of ${n}`} ·{' '}
                  {fmt1(team.record.pf)} points for
                </>
              ) : (
                <>@{team.ownerName}</>
              )}
            </div>
          </div>
          <svg width="12" height="12" viewBox="0 0 12 12" className="ml-1 shrink-0 text-muted" fill="currentColor">
            <path d="M2 4l4 4 4-4z" />
          </svg>
          <select
            className="absolute inset-0 cursor-pointer bg-panel-2 text-ink opacity-0"
            value={team.rosterId}
            onChange={(e) => setTeamId(Number(e.target.value))}
            aria-label="Team to view"
          >
            {teams.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.name} (@{t.ownerName}){t.rosterId === meRosterId ? ' · you' : ''}
              </option>
            ))}
          </select>
        </label>
        <ProjectionToggle mode={mode} onChange={onMode} blend={board.blend} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile
          label={mine.liveMe ? `Week ${currentWeek} · live projection` : `Week ${currentWeek} projection`}
          value={fmt1(mine.liveMe ? mine.liveMe.live : mine.lineup.total)}
          note={
            mine.liveMe
              ? `${fmt1(mine.liveMe.actual)} scored · ${ordinal(mine.liveRank ?? 0)} of ${n}${noGame ? ' · no game, doesn\'t count' : ''}`
              : noGame
                ? `${ordinal(mine.weekRank)} of ${n} · no game this week, doesn't count`
                : `${ordinal(mine.weekRank)} of ${n} this week`
          }
          tone={noGame ? 'text-muted' : rankTone(mine.liveMe ? (mine.liveRank ?? n) : mine.weekRank)}
        />
        <Tile
          label="Rest of season"
          value={fmt1(mine.rosAvg)}
          unit="/ wk"
          note={`${ordinal(mine.rosRank)} of ${n} · Weeks ${rosWeeks[0]}–${rosWeeks[rosWeeks.length - 1]}`}
          tone={rankTone(mine.rosRank)}
        />
        {status && noGame && statusText ? (
          <Tile
            label={`Week ${currentWeek}`}
            value={status.kind === 'bye' ? 'Bye' : status.kind === 'finished' ? statusText.pill : 'Out'}
            note={status.kind === 'bye' ? `Next: ${statusText.detail}` : status.kind === 'missed' ? 'Missed the playoffs · season over' : statusText.detail}
            tone={status.kind === 'bye' ? 'text-teal' : status.kind === 'finished' && status.place === 1 ? 'text-warn' : 'text-muted'}
            onClick={() => onNavigate('matchup')}
          />
        ) : (
          <Tile
            label={
              mine.opp
                ? `${status?.kind === 'game' ? (status.title ? `${status.label} · ` : status.bracket === 'losers' ? 'Consolation · ' : `${status.label} · `) : ''}vs ${mine.opp.team.name}`
                : 'This week'
            }
            value={mine.opp ? `${Math.round(mine.opp.winPct * 100)}%` : '–'}
            unit={mine.opp ? 'to win' : undefined}
            note={
              mine.opp
                ? mine.opp.live
                  ? `${fmt1(mine.opp.live.me)} to ${fmt1(mine.opp.live.them)} now · ${fmt1(mine.opp.mine)} to ${fmt1(mine.opp.total)} projected · live matchup →`
                  : `${fmt1(mine.opp.mine)} to ${fmt1(mine.opp.total)} projected · live matchup →`
                : 'No matchup on the schedule'
            }
            tone={mine.opp ? (mine.opp.winPct >= 0.55 ? 'text-up' : mine.opp.winPct <= 0.45 ? 'text-te' : 'text-ink') : 'text-muted'}
            onClick={mine.opp ? () => onNavigate('matchup') : undefined}
          />
        )}
        <Tile
          label="Lineup check"
          value={noGame ? '–' : mine.allLocked ? 'Locked' : mine.check ? (mine.check.gain > 0.05 ? `+${fmt1(mine.check.gain)}` : 'Set') : '–'}
          unit={mine.check && mine.check.gain > 0.05 ? 'pts on the bench' : undefined}
          note={
            noGame
              ? 'No game this week, so no lineup to set'
              : mine.allLocked
                ? 'Every game has kicked off'
                : !mine.check
              ? 'No lineup set in Sleeper yet'
              : mine.check.gain > 0.05
                ? `${mine.check.start.length} swap${mine.check.start.length === 1 ? '' : 's'} would add points`
                : mine.lockedCount > 0
                  ? 'Best lineup with the games still to play'
                  : 'Your Sleeper lineup is the best one'
          }
          tone={noGame || mine.allLocked ? 'text-muted' : mine.check && mine.check.gain > 0.05 ? 'text-warn' : mine.check ? 'text-up' : 'text-muted'}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card
            title={mine.lockedCount > 0 ? `Best lineup still open · Week ${currentWeek}` : `Best lineup · Week ${currentWeek}`}
            aside={<span className="tabular text-[15px] font-bold">{fmt1(mine.lineup.total)}</span>}
          >
            {mine.check && mine.check.gain > 0.05 && (
              <div className="border-b border-warn/30 bg-warn/[0.07] px-4 py-2.5 text-[12.5px] leading-relaxed text-warn">
                <span className="font-semibold">+{fmt1(mine.check.gain)} pts</span> over the lineup set in Sleeper
                {mine.lockedCount > 0 ? ', from players yet to play' : ''}. Start{' '}
                <Names ids={mine.check.start} players={players} />
                {mine.check.sit.length > 0 && (
                  <>
                    {' '}
                    over <Names ids={mine.check.sit} players={players} />
                  </>
                )}
                .
              </div>
            )}
            {mine.lineup.slots.map((s, i) =>
              s.playerId ? (
                row(s.playerId, s.slot)
              ) : (
                <div key={`empty${i}`} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2.5 text-[12.5px] text-down sm:px-4">
                  <SlotBadge slot={s.slot} /> Nobody to start here this week
                </div>
              ),
            )}
          </Card>

          <Card title="Bench" aside={<span className="text-[11.5px] text-muted">grade · position rank · value rest of season · Week {currentWeek}</span>}>
            {mine.lineup.bench.length === 0 && <Empty>No one on the bench.</Empty>}
            {mine.lineup.bench.map((id) => row(id, 'BN'))}
            {team.reserve.map((id) => row(id, 'IR'))}
            {team.taxi.map((id) => row(id, 'TAXI'))}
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
                      className={`block h-full rounded-full ${s.rank <= Math.max(1, Math.round(n / 3)) ? 'bg-up' : s.rank > n - Math.max(1, Math.round(n / 3)) ? 'bg-te' : 'bg-muted'}`}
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
              Projected points a week from the players each position starts, rest of season. The tick is the league average.
            </p>
          </Card>

          <Card title="Heads-up" aside={<span className="text-[11.5px] text-muted">{mine.alerts.length || 'Nothing'} to check</span>}>
            {mine.alerts.length === 0 && <Empty>Everyone's healthy and playing. Nothing to do.</Empty>}
            {mine.alerts.map((a) => {
              const p = players.get(a.id)
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setCard(a.id)}
                  className="flex w-full items-center gap-2.5 border-b border-line/60 px-4 py-2 text-left transition last:border-b-0 hover:bg-panel-2"
                >
                  <PlayerAvatar id={a.id} pos={p?.pos ?? '?'} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">
                      {shortName(p, a.id)}{' '}
                      <span className="text-[11px] font-normal text-muted">{a.starting ? 'starting' : 'bench'}</span>
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {a.flags.slice(0, 2).map((f) => (
                        <span key={f.label} className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ${FLAG_STYLE[f.level]}`}>
                          {f.label}
                        </span>
                      ))}
                    </span>
                  </span>
                </button>
              )
            })}
          </Card>

          <Card title="Waiver targets" aside={<LinkButton onClick={() => onNavigate('players')}>All players</LinkButton>}>
            {mine.weighted && mine.liveWeeks.length > 0 && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] leading-relaxed text-muted">
                Each week counted at the chance you're still playing then:{' '}
                <span className="tabular">
                  {mine.liveWeeks.map((w) => `W${w} ${pct(mine.weights.get(w) ?? 0)}`).join(' · ')}
                </span>
              </p>
            )}
            {mine.liveWeeks.length === 0 && <Empty>No games left that count, so no pickup can help now.</Empty>}
            {mine.liveWeeks.length > 0 && mine.pickups.length === 0 && <Empty>No add (or add and drop) would improve this roster right now.</Empty>}
            {mine.pickups.map((pick) => {
              const p = players.get(pick.id)
              const r = leagueView.ranks.byId.get(pick.id)
              return (
                <button
                  key={pick.id}
                  type="button"
                  onClick={() => setCard(pick.id)}
                  className="flex w-full items-center gap-2.5 border-b border-line/60 px-4 py-2 text-left transition last:border-b-0 hover:bg-panel-2"
                >
                  <PlayerAvatar id={pick.id} pos={p?.pos ?? '?'} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">
                      {shortName(p, pick.id)}
                      <InjuryTag status={p?.injury ?? null} />
                    </span>
                    <span className={`block truncate text-[11.5px] ${pick.net > 0 ? 'text-up' : 'text-muted'}`}>
                      {pick.drop ? (pick.net > 0 ? `+${pick.net.toFixed(1)} pts after the drop` : `${p?.pos ?? ''} depth upgrade`) : pick.reason}
                    </span>
                    <span className="block truncate text-[11px] text-muted">
                      {pick.drop ? (
                        <>
                          Drop <span className="font-semibold text-down">{shortName(players.get(pick.drop), pick.drop)}</span>
                        </>
                      ) : (
                        'Open roster spot'
                      )}
                    </span>
                  </span>
                  {r && <GradeStack pos={r.pos} grade={r.grade} shade={r.shade} posRank={r.posRank} />}
                </button>
              )
            })}
            <div className="border-t border-line/60 px-4 py-3">
              <button
                type="button"
                onClick={() => onNavigate('trade')}
                className="w-full rounded-full bg-teal px-4 py-2.5 text-[13px] font-semibold text-bg transition hover:brightness-110 active:scale-[0.99]"
              >
                Work a trade in the lab
              </button>
            </div>
          </Card>
        </div>
      </div>

      {card && (
        <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={rosWeeks} onClose={closeCard} />
      )}
    </div>
  )
}

function Tile({ label, value, unit, note, tone, onClick }: { label: string; value: string; unit?: string; note: string; tone: string; onClick?: () => void }) {
  const Box = onClick ? 'button' : 'div'
  return (
    <Box
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`min-w-0 rounded-2xl bg-panel px-4 py-3 text-left ring-1 ring-line ${onClick ? 'transition hover:ring-teal' : ''}`}
    >
      <div className="truncate text-[10.5px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={`tabular text-[24px] leading-none font-bold tracking-tight ${tone}`}>{value}</span>
        {unit && <span className="truncate text-[11.5px] text-muted">{unit}</span>}
      </div>
      <div className="mt-1.5 text-[11.5px] leading-snug text-muted">{note}</div>
    </Box>
  )
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl bg-panel ring-1 ring-line">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-5 text-[12.5px] text-muted">{children}</p>

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-[11.5px] font-semibold text-teal hover:underline">
      {children} →
    </button>
  )
}

function Names({ ids, players }: { ids: string[]; players: Map<string, Player> }) {
  return <span className="font-semibold">{ids.map((id) => shortName(players.get(id), id)).join(', ')}</span>
}
