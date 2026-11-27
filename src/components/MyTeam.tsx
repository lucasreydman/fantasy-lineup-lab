import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { playerFlags, type Flag } from '../lib/flags'
import { optimizeLineup, rosterLimit, starterSlots, type Lineup } from '../lib/lineup'
import { edgeReliability, rankPlayers, returnDiscount } from '../lib/playerRanks'
import { positionDepth, scoreSd } from '../lib/power'
import type { ProjectionMode } from '../lib/scoring'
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
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const rankOf = (values: number[], i: number) => 1 + values.filter((v) => v > values[i] + 1e-9).length

/** Chance a normal draw lands below x standard deviations. */
function phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}

export function MyTeam({ league, teams, players, currentWeek, meRosterId, mode, onMode, onNavigate }: Props) {
  const [teamId, setTeamId] = useState(meRosterId)
  const [pairings, setPairings] = useState<[number, number][]>([])
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])

  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode)
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])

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
    const points = board.scorer.points
    const posOf = (id: string) => players.get(id)?.pos ?? '?'
    const lineup = (t: Team, w: number) =>
      optimizeLineup(slots, t.active.map((id) => ({ id, positions: players.get(id)?.positions ?? [], points: points(id, w) })))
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
      points,
      posOf,
      reliability: edgeReliability(currentWeek),
      discount: returnDiscount(rosWeeks, points, (id) => points(id, currentWeek) <= 0 && opponentOf(board.projections.get(id), currentWeek) !== 'BYE', (id) => board.actual.get(id)?.last ?? null),
    })
    return { thisWeek, rosAvg, strength, ranks, owned, posOf }
  }, [board, players, slots, teams, currentWeek, rosWeeks])

  const mine = useMemo(() => {
    if (!board || !leagueView) return null
    const points = board.scorer.points
    const i = teams.indexOf(team)
    const lineup = leagueView.thisWeek[i]
    const flagsOf = (id: string): Flag[] =>
      playerFlags(players.get(id), { currentWeek, rosWeeks, points, proj: board.projections.get(id) })

    // The lineup set in Sleeper against the best one on these projections.
    const set = (team.starters ?? []).filter((id) => id !== '0' && team.active.includes(id))
    const best = lineup.slots.flatMap((s) => (s.playerId ? [s.playerId] : []))
    const setTotal = set.reduce((sum, id) => sum + points(id, currentWeek), 0)
    const check =
      set.length > 0
        ? { gain: lineup.total - setTotal, start: best.filter((id) => !set.includes(id)), sit: set.filter((id) => !best.includes(id)) }
        : null

    const alerts = [...best, ...lineup.bench, ...team.reserve]
      .map((id) => ({ id, starting: best.includes(id), flags: flagsOf(id).filter((f) => f.level !== 'info') }))
      .filter((a) => a.flags.length > 0)

    // Free agents worth a look: the best few at each position, judged on what they'd add to this roster's lineups.
    const candidates = pickupCandidates(leagueView.ranks.players, leagueView.owned, players)
    const pickups = suggestMoves(
      team.active,
      candidates,
      { slots, limit: rosterLimit(league.roster_positions), weeks: rosWeeks, points, positionsOf: (id) => players.get(id)?.positions ?? [] },
      leagueView.posOf,
      5,
    )

    const pair = pairings.find((p) => p.includes(team.rosterId))
    const oppIdx = pair ? teams.findIndex((t) => t.rosterId === pair.find((id) => id !== team.rosterId)) : -1
    const variance = (lu: Lineup) =>
      lu.slots.reduce((sum, s) => sum + (s.playerId ? scoreSd(s.points, leagueView.posOf(s.playerId)) ** 2 : 0), 0)
    const opp =
      oppIdx >= 0
        ? {
            team: teams[oppIdx],
            total: leagueView.thisWeek[oppIdx].total,
            winPct: phi((lineup.total - leagueView.thisWeek[oppIdx].total) / Math.sqrt(variance(lineup) + variance(leagueView.thisWeek[oppIdx]) || 1)),
          }
        : null

    const standing = [...teams].sort(
      (a, b) => b.record.wins + b.record.ties / 2 - (a.record.wins + a.record.ties / 2) || b.record.pf - a.record.pf,
    )
    return {
      lineup, check, alerts, pickups, opp,
      weekRank: rankOf(leagueView.thisWeek.map((l) => l.total), i),
      rosAvg: leagueView.rosAvg[i],
      rosRank: rankOf(leagueView.rosAvg, i),
      standing: standing.indexOf(team) + 1,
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
        <Tile label={`Week ${currentWeek} projection`} value={fmt1(mine.lineup.total)} note={`${ordinal(mine.weekRank)} of ${n} this week`} tone={rankTone(mine.weekRank)} />
        <Tile
          label="Rest of season"
          value={fmt1(mine.rosAvg)}
          unit="/ wk"
          note={`${ordinal(mine.rosRank)} of ${n} · Weeks ${rosWeeks[0]}–${rosWeeks[rosWeeks.length - 1]}`}
          tone={rankTone(mine.rosRank)}
        />
        <Tile
          label={mine.opp ? `vs ${mine.opp.team.name}` : 'This week'}
          value={mine.opp ? `${Math.round(mine.opp.winPct * 100)}%` : '–'}
          unit={mine.opp ? 'to win' : undefined}
          note={mine.opp ? `${fmt1(mine.lineup.total)} to ${fmt1(mine.opp.total)} projected` : 'No matchup on the schedule'}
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
            title={`Best lineup · Week ${currentWeek}`}
            aside={<span className="tabular text-[15px] font-bold">{fmt1(mine.lineup.total)}</span>}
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
