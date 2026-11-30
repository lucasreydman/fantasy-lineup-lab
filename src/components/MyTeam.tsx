import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { playerFlags, type Flag } from '../lib/flags'
import { lineupAt, rosterLimit, starterSlots, type Lineup } from '../lib/lineup'
import { gameLabel, type LiveWeek } from '../lib/live'
import { edgeReliability, rankPlayers, returnDiscount } from '../lib/playerRanks'
import { positionDepth, scoreSd } from '../lib/power'
import { weekLock, type ProjectionMode } from '../lib/scoring'
import { playoffWeeks } from '../lib/season'
import { getPairings } from '../lib/sleeper'
import type { League, Player, Team } from '../lib/types'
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
  onNavigate: (view: 'trade' | 'players' | 'power') => void
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, lines) should be fetched again. */
  refresh?: number
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
/** Never 100% or 0% while there's football left to play. */
const winPctLabel = (p: number) => (p >= 0.995 ? '>99%' : p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const rankOf = (values: number[], i: number) => 1 + values.filter((v) => v > values[i] + 1e-9).length

/** Chance a normal draw lands below x standard deviations. */
function phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}

export function MyTeam({ league, teams, players, currentWeek, meRosterId, mode, onMode, onNavigate, live, refresh }: Props) {
  const [teamId, setTeamId] = useState(meRosterId)
  const [pairings, setPairings] = useState<[number, number][]>([])
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])

  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode, live, refresh)
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])
  const bestBall = league.settings.best_ball === 1

  useEffect(() => {
    let live = true
    getPairings(league.league_id, currentWeek).then(
      (p) => live && setPairings(p),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [league.league_id, currentWeek])

  const team = teams.find((t) => t.rosterId === teamId) ?? teams[0]
  const isMe = team.rosterId === meRosterId

  // League-wide numbers: every team's best lineup each week, position strength, and player ranks.
  const leagueView = useMemo(() => {
    if (!board) return null
    const { points, proj } = board.scorer
    const posOf = (id: string) => players.get(id)?.pos ?? '?'
    const positionsOf = (id: string) => players.get(id)?.positions ?? []
    // This week a player whose game has kicked off is locked where his manager had him.
    const lockOf = (t: Team) => weekLock(board.scorer, t, bestBall)
    const lineup = (t: Team, w: number) => lineupAt(t.active, w, { slots, points, positionsOf, lock: lockOf(t) })
    const thisWeek = teams.map((t) => lineup(t, currentWeek))
    const rosAvg = teams.map((t) => rosWeeks.reduce((sum, w) => sum + lineup(t, w).total, 0) / rosWeeks.length)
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
      // Value is what a player still has to give: a game already played isn't part of it.
      points: proj,
      left: board.scorer.left,
      posOf,
      reliability: edgeReliability(currentWeek),
      discount: returnDiscount(rosWeeks, proj, (id) => proj(id, currentWeek) <= 0 && opponentOf(board.projections.get(id), currentWeek) !== 'BYE', (id) => board.actual.get(id)?.last ?? null),
    })
    return { thisWeek, rosAvg, strength, ranks, owned, posOf, positionsOf, lockOf }
  }, [board, players, slots, teams, currentWeek, rosWeeks, bestBall])

  const mine = useMemo(() => {
    if (!board || !leagueView) return null
    const points = board.scorer.points
    const i = teams.indexOf(team)
    const lineup = leagueView.thisWeek[i]
    const flagsOf = (id: string): Flag[] =>
      playerFlags(players.get(id), { currentWeek, rosWeeks, points: board.scorer.proj, proj: board.projections.get(id) })

    // The lineup set in Sleeper against the best one still possible: locked starters are in both.
    const set = (team.starters ?? []).filter((id) => id !== '0' && team.active.includes(id))
    const best = lineup.slots.flatMap((s) => (s.playerId ? [s.playerId] : []))
    const setTotal = set.reduce((sum, id) => sum + points(id, currentWeek), 0)
    const check =
      set.length > 0
        ? { gain: lineup.total - setTotal, start: best.filter((id) => !set.includes(id)), sit: set.filter((id) => !best.includes(id)) }
        : null

    // Where the week stands: points on the board, starters still to play, and how wide the rest can swing.
    const standing = (lu: Lineup) => {
      let scored = 0
      let variance = 0
      let toPlay = 0
      let playing = 0
      for (const s of lu.slots) {
        if (!s.playerId) continue
        const lv = board.scorer.live(s.playerId)
        const pos = leagueView.posOf(s.playerId)
        if (!lv || lv.state === 'pre') {
          variance += scoreSd(s.points, pos) ** 2
          if (s.points > 0) toPlay++
          continue
        }
        scored += lv.actual
        if (lv.state === 'live') {
          playing++
          // The spread of a full game, shrunk to the share of it still to play.
          variance += scoreSd(lv.proj, pos) ** 2 * lv.game.left
        }
      }
      return { scored, variance, toPlay, playing, started: lu.slots.some((s) => s.playerId && (board.scorer.live(s.playerId)?.state ?? 'pre') !== 'pre') }
    }
    const now = standing(lineup)

    const alerts = [...best, ...lineup.bench, ...team.reserve]
      .map((id) => ({ id, starting: best.includes(id), flags: flagsOf(id).filter((f) => f.level !== 'info') }))
      .filter((a) => a.flags.length > 0)

    // Free agents worth a look: the best few at each position, judged on what they'd add to this roster's lineups.
    const candidates = pickupCandidates(leagueView.ranks.players, leagueView.owned, players)
    const pickups = suggestMoves(
      team.active,
      candidates,
      { slots, limit: rosterLimit(league.roster_positions), weeks: rosWeeks, points, positionsOf: leagueView.positionsOf, lock: leagueView.lockOf(team) },
      leagueView.posOf,
      5,
    )

    const pair = pairings.find((p) => p.includes(team.rosterId))
    const oppIdx = pair ? teams.findIndex((t) => t.rosterId === pair.find((id) => id !== team.rosterId)) : -1
    const oppNow = oppIdx >= 0 ? standing(leagueView.thisWeek[oppIdx]) : null
    const opp =
      oppIdx >= 0 && oppNow
        ? (() => {
            const gap = lineup.total - leagueView.thisWeek[oppIdx].total
            const spread = Math.sqrt(now.variance + oppNow.variance)
            return {
              team: teams[oppIdx],
              total: leagueView.thisWeek[oppIdx].total,
              now: oppNow,
              // Nothing left to play on either side: the result is in.
              winPct: spread > 0.01 ? phi(gap / spread) : gap > 0 ? 1 : gap < 0 ? 0 : 0.5,
              over: spread <= 0.01 && (now.started || oppNow.started),
            }
          })()
        : null

    const table = [...teams].sort(
      (a, b) => b.record.wins + b.record.ties / 2 - (a.record.wins + a.record.ties / 2) || b.record.pf - a.record.pf,
    )
    return {
      lineup, check, alerts, pickups, opp, now,
      weekRank: rankOf(leagueView.thisWeek.map((l) => l.total), i),
      rosAvg: leagueView.rosAvg[i],
      rosRank: rankOf(leagueView.rosAvg, i),
      standing: table.indexOf(team) + 1,
      strength: Object.entries(leagueView.strength).map(([pos, values]) => ({
        pos, value: values[i], rank: rankOf(values, i), best: Math.max(...values), avg: values.reduce((s, x) => s + x, 0) / values.length,
      })),
    }
  }, [board, leagueView, team, teams, players, currentWeek, rosWeeks, slots, league.roster_positions, pairings])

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
  // Every starter's game is over: the number on the board is the week's score.
  const weekDone = mine.now.started && mine.now.toPlay === 0 && mine.now.playing === 0
  const leftNote = (s: { toPlay: number; playing: number }) =>
    [s.playing ? `${s.playing} playing now` : '', s.toPlay ? `${s.toPlay} still to play` : ''].filter(Boolean).join(', ') || 'everyone has played'

  const row = (id: string, slot: string) => {
    const p = players.get(id)
    const pos = p?.pos ?? '?'
    const pts = board.scorer.points(id, currentWeek)
    const opp = opponentOf(board.projections.get(id), currentWeek)
    const r = leagueView.ranks.byId.get(id)
    const lv = board.scorer.live(id)
    const when = lv ? gameLabel(lv.game) : ''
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
            {when && <span className={lv?.state === 'live' ? 'font-semibold text-up' : 'text-faint'}> · {when}</span>}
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
        {lv?.state === 'live' ? (
          // Mid-game: what he has, over where he's headed.
          <span className="tabular text-right leading-tight">
            <span className="block text-[14px] font-semibold">{fmt1(lv.actual)}</span>
            <span className="block text-[10.5px] text-faint" title="Projected finish: points so far plus the projection for the time left">
              proj {fmt1(pts)}
            </span>
          </span>
        ) : (
          <span
            className="tabular text-right text-[14px] font-semibold"
            style={{ color: lv?.state === 'final' ? 'var(--color-ink)' : tierColor(pos, pts, opp === 'BYE') }}
            title={lv?.state === 'final' ? `Final. Projected ${fmt1(lv.proj)}` : undefined}
          >
            {fmt1(pts)}
          </span>
        )}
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
            </div>
            <div className="truncate text-[12px] text-muted">
              {playedThisSeason ? (
                <>
                  {team.record.wins}-{team.record.losses}
                  {team.record.ties ? `-${team.record.ties}` : ''} · {ordinal(mine.standing)} of {n} · {fmt1(team.record.pf)} points for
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
        {!mine.now.started ? (
          <Tile label={`Week ${currentWeek} projection`} value={fmt1(mine.lineup.total)} note={`${ordinal(mine.weekRank)} of ${n} this week`} tone={rankTone(mine.weekRank)} />
        ) : weekDone ? (
          <Tile label={`Week ${currentWeek} final`} value={fmt1(mine.now.scored)} note={`${ordinal(mine.weekRank)} of ${n} this week`} tone={rankTone(mine.weekRank)} />
        ) : (
          <Tile
            label={`Week ${currentWeek} so far`}
            value={fmt1(mine.now.scored)}
            unit={`on pace for ${fmt1(mine.lineup.total)}`}
            note={`${leftNote(mine.now)} · ${ordinal(mine.weekRank)} of ${n} on pace`}
            tone={rankTone(mine.weekRank)}
          />
        )}
        <Tile
          label="Rest of season"
          value={fmt1(mine.rosAvg)}
          unit="/ wk"
          note={`${ordinal(mine.rosRank)} of ${n} · Weeks ${rosWeeks[0]}–${rosWeeks[rosWeeks.length - 1]}`}
          tone={rankTone(mine.rosRank)}
        />
        <Tile
          label={mine.opp ? `vs ${mine.opp.team.name}` : 'This week'}
          value={!mine.opp ? '–' : mine.opp.over ? (mine.opp.winPct > 0.5 ? 'Won' : mine.opp.winPct < 0.5 ? 'Lost' : 'Tied') : winPctLabel(mine.opp.winPct)}
          unit={mine.opp && !mine.opp.over ? 'to win' : undefined}
          note={
            !mine.opp
              ? 'No matchup on the schedule'
              : mine.opp.over
                ? `${fmt1(mine.now.scored)} to ${fmt1(mine.opp.now.scored)}`
                : mine.now.started || mine.opp.now.started
                  ? `${fmt1(mine.now.scored)} to ${fmt1(mine.opp.now.scored)} now · ${fmt1(mine.lineup.total)} to ${fmt1(mine.opp.total)} on pace`
                  : `${fmt1(mine.lineup.total)} to ${fmt1(mine.opp.total)} projected`
          }
          tone={mine.opp ? (mine.opp.winPct >= 0.55 ? 'text-up' : mine.opp.winPct <= 0.45 ? 'text-te' : 'text-ink') : 'text-muted'}
        />
        <Tile
          label="Lineup check"
          value={mine.check ? (mine.check.gain > 0.05 ? `+${fmt1(mine.check.gain)}` : 'Set') : '–'}
          unit={mine.check && mine.check.gain > 0.05 ? 'pts on the bench' : undefined}
          note={
            !mine.check
              ? 'No lineup set in Sleeper yet'
              : mine.check.gain > 0.05
                ? `${mine.check.start.length} swap${mine.check.start.length === 1 ? '' : 's'} would add points`
                : 'Your Sleeper lineup is the best one'
          }
          tone={mine.check && mine.check.gain > 0.05 ? 'text-warn' : mine.check ? 'text-up' : 'text-muted'}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card
            title={`${weekDone ? 'Lineup' : 'Best lineup'} · Week ${currentWeek}`}
            aside={
              <span className="tabular text-[15px] font-bold">
                {mine.now.started && !weekDone && <span className="mr-2 text-[11.5px] font-medium text-muted">{fmt1(mine.now.scored)} so far ·</span>}
                {fmt1(mine.lineup.total)}
              </span>
            }
          >
            {mine.check && mine.check.gain > 0.05 && (
              <div className="border-b border-warn/30 bg-warn/[0.07] px-4 py-2.5 text-[12.5px] leading-relaxed text-warn">
                <span className="font-semibold">+{fmt1(mine.check.gain)} pts</span> over the lineup set in Sleeper. Start{' '}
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
            {mine.pickups.length === 0 && <Empty>No add (or add and drop) would improve this roster right now.</Empty>}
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

function Tile({ label, value, unit, note, tone }: { label: string; value: string; unit?: string; note: string; tone: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-panel px-4 py-3 ring-1 ring-line">
      <div className="truncate text-[10.5px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={`tabular text-[24px] leading-none font-bold tracking-tight ${tone}`}>{value}</span>
        {unit && <span className="truncate text-[11.5px] text-muted">{unit}</span>}
      </div>
      <div className="mt-1.5 text-[11.5px] leading-snug text-muted">{note}</div>
    </div>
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
