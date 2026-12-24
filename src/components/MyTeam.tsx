import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { playerFlags, type Flag } from '../lib/flags'
import { irEligible, irTags, lineupAt, rosterLimit, SLOT_LABEL, starterSlots, type Lineup } from '../lib/lineup'
import { aliveTeams, describeStatus, playoffSeeds, seasonStatus, standingOrder, survivalWeights, TONE_CLASS } from '../lib/bracket'
import { gameLabel, type LiveWeek } from '../lib/live'
import { bestNote, gameFor, roundExtra, winLabel } from '../lib/liveMatchup'
import { firstOf, inOrder, movesNow, readyRoster, rosterSteps, startSit, tossUp, withoutSpareIrCuts } from '../lib/moves'
import { edgeReliability, rankPlayers } from '../lib/playerRanks'
import { positionDepth, scoreSd } from '../lib/power'
import { weekLock, type ProjectionMode } from '../lib/scoring'
import { playoffWeeks, tradesOpen } from '../lib/season'
import { getMatchupRows, pairRows } from '../lib/sleeper'
import type { League, MatchupRow, Player, Team } from '../lib/types'
import { useLiveWeek } from '../lib/useLiveWeek'
import { useLeagueBoard } from '../lib/useProjections'
import { emptyPlan, evaluateTeam, planPickups, type SharedPickups, type TeamEnv } from '../lib/trade'
import { pickupCandidates } from '../lib/waivers'
import { BoardSheet, opponentOf } from './BoardSheet'
import { FLAG_STYLE } from './PlayerSheet'
import { shortName } from './PlayerRow'
import { ProjectionToggle } from './ProjectionToggle'
import { fmt1, GradeChip, GradeStack, InjuryTag, PlayerAvatar, PosText, PracticeNote, signed, SlotBadge, Spinner, TeamAvatar, tierColor } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  onMode: (m: ProjectionMode) => void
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
/** A share of the weeks left: 100% only when it's certain. */
const pct = (x: number) => (x >= 1 ? '100%' : x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const rankOf = (values: number[], i: number) => 1 + values.filter((v) => v > values[i] + 1e-9).length

/** Chance a normal draw lands below x standard deviations. */
function phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}

export function MyTeam({ league, teams, players, currentWeek, meRosterId, mode, onMode, onNavigate, live, refresh, active, onMyPickups }: Props) {
  const [teamId, setTeamId] = useState(meRosterId)
  const [card, setCard] = useState<string | null>(null)
  // The week the lineup and bench show: this one by default, earlier ones as played, later ones projected.
  const [picked, setPicked] = useState<number | null>(null)
  const viewWeek = picked ?? currentWeek
  const setViewWeek = useCallback((w: number) => setPicked(w === currentWeek ? null : w), [currentWeek])
  const [pastRows, setPastRows] = useState<{ week: number; rows: MatchupRow[] | null } | null>(null)
  useEffect(() => {
    if (viewWeek >= currentWeek) return
    let gone = false
    getMatchupRows(league.league_id, viewWeek).then(
      (rows) => !gone && setPastRows({ week: viewWeek, rows }),
      () => !gone && setPastRows({ week: viewWeek, rows: null }),
    )
    return () => {
      gone = true
    }
  }, [viewWeek, currentWeek, league.league_id])
  const closeCard = useCallback(() => setCard(null), [])

  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const firstWeek = Math.min(currentWeek, Number(league.settings.start_week) || 1)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  // Rankings rate everyone on the same games (see rankPlayers' `left`): a rate per game from what's
  // still to be played, over every game from this week on.
  const rankWeeks = rosWeeks
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode, live, refresh)
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])
  const bestBall = league.settings.best_ball === 1

  const team = teams.find((t) => t.rosterId === teamId) ?? teams[0]
  const isMe = team.rosterId === meRosterId

  // The week's matchups from Sleeper (pairings, the playoff brackets, the earlier week of a
  // two-week round) and in-game news for this team and whoever it plays.
  const teamOf = useCallback((id: string) => players.get(id)?.team, [players])
  const focusOf = useCallback(
    (r: MatchupRow[]) => pairRows(r).find((p) => p.includes(team.rosterId)) ?? [team.rosterId],
    [team.rosterId],
  )
  const week = useLiveWeek(league, currentWeek, active, focusOf, teamOf, live)
  const { brackets } = week
  const pairings = useMemo(() => (week.rows ? pairRows(week.rows) : []), [week.rows])

  const status = brackets ? seasonStatus(team.rosterId, brackets, league.settings, currentWeek) : null
  const nameOf = (id: number) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`
  const statusText = status && status.kind !== 'regular' ? describeStatus(status, nameOf, brackets ?? undefined) : null
  // On a bye, knocked out, or done: this week's lineup doesn't count for anything.
  const noGame = !!status && (status.kind === 'bye' || status.kind === 'eliminated' || status.kind === 'missed' || status.kind === 'finished')
  const seeds = useMemo(() => (brackets ? playoffSeeds(brackets.winners, standingOrder(teams)) : null), [brackets, teams])

  // League-wide numbers: every team's best lineup each week, position strength, and player ranks.
  const leagueView = useMemo(() => {
    if (!board) return null
    const { points, proj } = board.scorer
    const posOf = (id: string) => players.get(id)?.pos ?? '?'
    const positionsOf = (id: string) => players.get(id)?.positions ?? []
    // This week a player whose game has kicked off is locked where his manager had him.
    const lockOf = (t: Team) => weekLock(board.scorer, t, bestBall)
    const lineup = (t: Team, w: number) => lineupAt(t.active, w, { slots, points, positionsOf, lock: lockOf(t) })
    // Anyone who can come straight off IR counts, on every team alike.
    const ready = teams.map((t) => ({ ...t, active: readyRoster(t, currentWeek, points, players, league.settings) }))
    const thisWeek = ready.map((t) => lineup(t, currentWeek))
    const byWeek = ready.map((t) => rosWeeks.map((w) => lineup(t, w)))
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
      weeks: rankWeeks,
      ids: [...board.projections.keys()].filter((id) => players.get(id)?.team || owned.has(id)),
      points: proj,
      left: board.scorer.left,
      posOf,
      reliability: edgeReliability(currentWeek),
    })
    return { ready, thisWeek, byWeek, rosAvg, strength, ranks, owned, posOf, positionsOf, lockOf, lineup }
  }, [board, players, slots, teams, currentWeek, rosWeeks, rankWeeks, bestBall, league.settings])

  const mine = useMemo(() => {
    if (!board || !leagueView) return null
    const points = board.scorer.points
    const i = teams.indexOf(team)
    const flagsOf = (id: string): Flag[] =>
      playerFlags(players.get(id), { currentWeek, rosWeeks, points: board.scorer.proj, proj: board.projections.get(id) })

    // Where the week stands: points on the board, starters still to play, and how wide the rest can swing.
    const standing = (lu: Lineup) => {
      let scored = 0
      let variance = 0
      let toPlay = 0
      let playing = 0
      let hurt = 0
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
          // The spread of a full game, shrunk to the share of it still to play (less if he's hurt).
          variance += scoreSd(lv.proj, pos) ** 2 * lv.game.left * week.factorOf(s.playerId)
          // Hurt mid-game: what's left of his projection counts at the news's odds he returns.
          hurt += (1 - week.factorOf(s.playerId)) * Math.max(0, s.points - lv.actual)
        }
      }
      return {
        scored, variance, toPlay, playing, total: lu.total - hurt,
        started: lu.slots.some((s) => s.playerId && (board.scorer.live(s.playerId)?.state ?? 'pre') !== 'pre'),
      }
    }
    const pair = pairings.find((p) => p.includes(team.rosterId))
    const oppIdx = pair ? teams.findIndex((t) => t.rosterId === pair.find((id) => id !== team.rosterId)) : -1
    const oppNow = oppIdx >= 0 ? standing(leagueView.thisWeek[oppIdx]) : null
    const atBest = standing(leagueView.thisWeek[i])
    // A two-week playoff round: the earlier week's points stand and the later week is projected.
    const later = week.roundWeeks.filter((w) => w > currentWeek)
    const extraOf = (t: Team) =>
      roundExtra(week.earlier.get(t.rosterId) ?? 0, later, slots, t.active, points, leagueView.positionsOf, leagueView.posOf)
    // The waiver weights' chance to win: both teams at their best, since a target is judged on the best lineup too.
    const bestWin =
      oppIdx >= 0 && oppNow
        ? (() => {
            const xa = extraOf(leagueView.ready[i])
            const xb = extraOf(leagueView.ready[oppIdx])
            const gap = atBest.total + (xa ? xa.banked + xa.projected : 0) - oppNow.total - (xb ? xb.banked + xb.projected : 0)
            const spread = Math.sqrt(atBest.variance + oppNow.variance + (xa?.variance ?? 0) + (xb?.variance ?? 0))
            return spread > 0.01 ? phi(gap / spread) : gap > 0 ? 1 : gap < 0 ? 0 : 0.5
          })()
        : null

    // How much each week still counts: in the playoffs, the chance this team is still playing then.
    const alive = brackets ? aliveTeams(brackets.winners) : new Set<number>()
    const variance = (lu: Lineup) =>
      lu.slots.reduce((sum, s) => sum + (s.playerId ? scoreSd(s.points, leagueView.posOf(s.playerId)) ** 2 : 0), 0)
    const futureWin = (w: number) => {
      const k = rosWeeks.indexOf(w)
      const rivals = teams.map((_, j) => j).filter((j) => j !== i && alive.has(teams[j].rosterId))
      if (k < 0 || !rivals.length) return 0.5
      const me = leagueView.byWeek[i][k]
      return rivals.reduce((sum, j) => {
        const them = leagueView.byWeek[j][k]
        return sum + phi((me.total - them.total) / Math.sqrt(variance(me) + variance(them) || 1))
      }, 0) / rivals.length
    }
    const weights = survivalWeights({ weeks: rosWeeks, settings: league.settings, currentWeek, status, currentWin: bestWin, futureWin })
    // This week, a pickup only helps from a game not yet started; once every game has, the week is out of reach.
    const games = live && live.week === currentWeek ? [...live.games.values()] : []
    if (games.length && games.every((g) => g.state !== 'pre')) weights.set(currentWeek, 0)
    const weighted = [...weights.values()].some((x) => x < 1)
    const liveWeeks = rosWeeks.filter((w) => (weights.get(w) ?? 0) > 0.005)

    // Free agents worth a look, each judged as a real move on the whole roster, the trade lab's
    // way: a bench player who's out goes to an open IR slot before anyone is cut, IR players
    // come back the week they're projected to play (cutting the cheapest then), and every
    // week counts at the chance it's still played.
    const ctx = {
      slots,
      limit: rosterLimit(league.roster_positions),
      weeks: rosWeeks,
      points: (id: string, w: number) => points(id, w) * (weights.get(w) ?? 1),
      positionsOf: leagueView.positionsOf,
      noTeam: (id: string) => players.get(id)?.team === null,
      lock: leagueView.lockOf(team),
    }
    const env: TeamEnv = {
      view: ctx,
      decide: ctx,
      irSlots: Number(league.settings.reserve_slots) || 0,
      irEligible: (id) => irEligible(players.get(id)?.injury, league.settings),
      pool: [],
      posOf: leagueView.posOf,
      keepers: Number(league.settings.type) === 1 || Number(league.settings.type) === 2,
    }
    // What happens anyway, with no pickup: players in the IR slot come back the week they're projected to play.
    const baseline = liveWeeks.length ? evaluateTeam(team, emptyPlan(), env) : null
    const started = (id: string) => (board.scorer.live(id)?.state ?? 'pre') !== 'pre'
    const kickoff = (id: string) => board.scorer.live(id)?.game.kickoff ?? null
    const first = baseline && movesNow(team, baseline, env, started, points)
    const after = first?.then ?? null
    const comingBack = ((after ?? baseline)?.returns ?? []).filter((r) => liveWeeks.includes(r.week))
    // Not worth the cut his return would take, at his odds the first week he may play.
    const staying = team.reserve.flatMap((id) => {
      if (!baseline || after?.autoActivations.includes(id) || baseline.autoActivations.includes(id) || baseline.anyway.drops.includes(id) || baseline.returns.some((r) => r.id === id)) return []
      const w = liveWeeks.find((x) => x > currentWeek && points(id, x) > 0)
      return w ? [{ id, week: w }] : []
    })
    const irOpen = Math.max(0, env.irSlots - team.reserve.length)
    const stashable = team.active.filter((id) => env.irEligible(id))
    const startsOf = (lu: Lineup) => new Set(lu.slots.flatMap((x) => (x.playerId ? [x.playerId] : [])))
    const pickups = (liveWeeks.length ? planPickups(team, pickupCandidates(leagueView.ranks.players, leagueView.owned, players), env) : []).map(
      (pick) => {
        // Week by week: who he'd start over, on both players' straight (unweighted) projections.
        const weeks = pick.ev.weeks.flatMap(({ week: w, before, after }) => {
          if (!liveWeeks.includes(w)) return []
          const startsNow = startsOf(after)
          if (!startsNow.has(pick.id)) return []
          const over = before.slots.flatMap((x) => (x.playerId && !startsNow.has(x.playerId) ? [x.playerId] : []))[0] ?? null
          return [{ week: w, proj: points(pick.id, w), over, overProj: over ? points(over, w) : 0 }]
        })
        return {
          ...pick,
          weeks,
          dropProj: pick.drops.map((id) => liveWeeks.reduce((sum, w) => sum + points(id, w), 0)),
          returns: pick.returns.filter((r) => liveWeeks.includes(r.week)),
        }
      },
    )

    // What to do now, in order: the roster's own moves, then the lineup, then the best pickup.
    const roster = first?.ev?.rosterAfter ?? team.active
    const set = team.starters ?? []
    const setIn = set.filter((id) => id !== '0' && (team.active.includes(id) || started(id)))
    const swaps =
      noGame || bestBall || !setIn.length
        ? null
        : startSit(set, roster, currentWeek, { slots, points, positionsOf: leagueView.positionsOf, posOf: leagueView.posOf, lock: ctx.lock, started, kickoff })
    // With no game this week there's nothing to lock in.
    const lineup = swaps?.lineup ?? lineupAt(roster, currentWeek, { slots, points, positionsOf: leagueView.positionsOf, lock: noGame ? null : ctx.lock })
    const now = standing(lineup)
    const top = pickups[0]
    // One the projections can't call isn't worth a line up there.
    const add = top && !first?.held && !after && !tossUp(top.net, leagueView.posOf(top.id)) && ![top.id, ...top.drops, ...top.toIr].some(started) ? top : null
    const steps = first ? rosterSteps(team, add ? first.moves : withoutSpareIrCuts(team, first.moves, env.irSlots), ctx.limit) : []
    const by = (id: string) => kickoff(id)
    const todo = {
      moves: inOrder(steps, swaps?.swaps ?? [], kickoff),
      // What has to wait for this week's games.
      after: after && (!noGame || liveWeeks.some((w) => w > currentWeek)) ? (pickups.length ? after.anyway : withoutSpareIrCuts(team, after.anyway, env.irSlots)) : null,
      add,
      addBy: add && firstOf([...(add.weeks[0]?.week === currentWeek ? [by(add.id)] : []), ...[...add.drops, ...add.toIr].map(by)]),
      noLineup: !noGame && !bestBall && !setIn.length,
      gain: swaps ? lineup.total - setIn.reduce((sum, id) => sum + points(id, currentWeek), 0) : 0,
    }

    const best = lineup.slots.flatMap((s) => (s.playerId ? [s.playerId] : []))
    const alerts = [...new Set([...best, ...lineup.bench, ...team.active, ...team.reserve])]
      .map((id) => ({
        id,
        role: team.reserve.includes(id) ? 'IR' : best.includes(id) ? 'starting' : 'bench',
        flags: flagsOf(id).filter((f) => f.level !== 'info'),
      }))
      .filter((a) => a.flags.length > 0)

    const cuts = pickups.flatMap((x) => x.drops)
    const note = [
      env.keepers && (cuts.length || baseline?.anyway.drops.length || comingBack.some((r) => r.drop))
        ? "Drops are judged on this season only, not on a player's value next year."
        : '',
      new Set(cuts).size < cuts.length ? 'Pickups that drop the same player are alternatives: choose one.' : '',
    ].filter(Boolean).join(' ')

    const table = [...teams].sort(
      (a, b) => b.record.wins + b.record.ties / 2 - (a.record.wins + a.record.ties / 2) || b.record.pf - a.record.pf,
    )
    return {
      anyway: baseline?.anyway ?? null,
      note,
      ir: { comingBack, staying, returns: (after ?? first?.ev ?? baseline)?.returns ?? [], open: irOpen, slots: env.irSlots, stashable, tags: irTags(league.settings) },
      lineup, roster, laterRoster: after?.rosterAfter ?? roster, todo, alerts, pickups, now, weights, weighted, liveWeeks,
      seed: seeds?.get(team.rosterId) ?? null,
      weekRank: rankOf(leagueView.thisWeek.map((l, k) => (k === i ? lineup.total : l.total)), i),
      rosAvg: leagueView.rosAvg[i],
      rosRank: rankOf(leagueView.rosAvg, i),
      standing: table.indexOf(team) + 1,
      strength: Object.entries(leagueView.strength).map(([pos, values]) => ({
        pos, value: values[i], rank: rankOf(values, i), best: Math.max(...values), avg: values.reduce((s, x) => s + x, 0) / values.length,
      })),
    }
  }, [board, leagueView, team, teams, players, currentWeek, rosWeeks, slots, league.roster_positions, league.settings, pairings, week, brackets, status, seeds, noGame, live, bestBall])

  // This week's game as the Matchup tab has it: both lineups as set in Sleeper.
  const game = useMemo(() => {
    const pair = pairings.find((p) => p.includes(team.rosterId))
    const opp = pair && teams.find((t) => t.rosterId !== team.rosterId && pair.includes(t.rosterId))
    return board && week.rows && opp ? gameFor([team, opp], { ...week, league, players, week: currentWeek, board, rows: week.rows }) : null
  }, [board, week, pairings, team, teams, league, players, currentWeek])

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
      opp: oppTeam && oppRow ? { team: oppTeam, points: oppRow.points ?? 0 } : null,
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

  // Your own list (not another team's you're looking at) goes to the Players tab too.
  useEffect(() => {
    if (!mine || !onMyPickups || team.rosterId !== meRosterId) return
    onMyPickups({
      leagueId: league.league_id,
      rosterId: meRosterId,
      weeks: mine.liveWeeks,
      weights: Object.fromEntries(mine.weights),
      weighted: mine.weighted,
      anyway: mine.anyway,
      note: mine.note,
      list: mine.pickups.map((x) => ({ id: x.id, net: x.net, drops: x.drops, toIr: x.toIr })),
    })
  }, [mine, onMyPickups, team.rosterId, meRosterId, league.league_id])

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
  const [us, them] = game?.sides ?? []
  const best = game && bestNote(game)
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
    const lv = w === currentWeek ? board.scorer.live(id) : null
    const odds = actual === undefined ? playOdds(id, w) : null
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
          <span className="block break-words text-[13.5px] font-semibold">
            {shortName(p, id)}
            <InjuryTag player={p} />
          </span>
          <span className="block break-words text-[11px] text-muted">
            <PosText pos={pos} /> {p?.team ?? 'FA'}
            {opp && <span className="text-faint"> · {opp === 'BYE' ? 'bye' : opp}</span>}
            {when && <span className={lv?.state === 'live' ? 'font-semibold text-up' : 'text-faint'}> · {when}</span>}
            {odds !== null && <span className="font-semibold text-warn"> · {pctOf(odds)} to play</span>}
            {w === currentWeek && actual === undefined && (!lv || lv.state === 'pre') && <PracticeNote player={p} />}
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
        ) : odds !== null ? (
          // He plays or he doesn't: what he'd score if he does, and the odds, not an average of the two.
          <span className="tabular text-right leading-tight" title={`Expected ${fmt1(pts)}: ${fmt1(pts / odds)} if he plays, ${pctOf(odds)} chance he does`}>
            <span className="block text-[14px] font-semibold text-muted">{fmt1(pts / odds)}</span>
            <span className="block text-[10.5px] font-semibold text-warn">{pctOf(odds)}</span>
          </span>
        ) : (
          <span
            className="tabular text-right text-[14px] font-semibold"
            style={{ color: lv?.state === 'final' || actual !== undefined ? 'var(--color-ink)' : tierColor(pos, pts, opp === 'BYE') }}
            title={lv?.state === 'final' ? `Final. Projected ${fmt1(lv.proj)}` : undefined}
          >
            {fmt1(pts)}
          </span>
        )}
      </button>
    )
  }

  // The best pickup is in the list at the top when it can be made now; the rest stay below.
  const { todo } = mine
  const others = mine.pickups.filter((x) => x !== todo.add)
  const noteUp = !!mine.note && (todo.moves.some((m) => m.step?.to === 'cut') || !!todo.add?.drops.length)
  const waiting = todo.after
    ? [
        ...todo.after.activations.map((id) => ({ id, verb: 'activate' })),
        ...todo.after.toIr.map((id) => ({ id, verb: 'move to IR' })),
        ...todo.after.drops.map((id) => ({ id, verb: 'drop' })),
      ]
    : []
  const nextLock = firstOf([...todo.moves.map((m) => m.by), todo.addBy])
  const swapsLeft = todo.moves.flatMap((m) => (m.swap ? [m.swap] : []))
  /** When a step has to be done by, marked when it's the first to lock. */
  const lockNote = (by: number | null) =>
    by && (
      <span className={by === nextLock ? 'font-semibold text-teal' : 'text-muted'}>
        {by === nextLock && 'locks next, '}
        <span className="whitespace-nowrap">by {kickLabel(by)}</span>
      </span>
    )

  /** A waiver target: who he'd start over and when, and who makes way. */
  const pickupRow = (pick: (typeof mine.pickups)[number]) => {
    const p = players.get(pick.id)
    const r = leagueView.ranks.byId.get(pick.id)
    const span = mine.liveWeeks.length > 1 ? `Weeks ${mine.liveWeeks[0]}–${mine.liveWeeks[mine.liveWeeks.length - 1]}` : `Week ${mine.liveWeeks[0]}`
    return (
      <button
        key={pick.id}
        type="button"
        onClick={() => setCard(pick.id)}
        className="flex w-full items-start gap-3 border-b border-line/60 px-4 py-3 text-left transition last:border-b-0 hover:bg-panel-2"
      >
        <PlayerAvatar id={pick.id} pos={p?.pos ?? '?'} size={32} />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex items-center gap-1.5">
            <span className="text-[13.5px] font-semibold">{shortName(p, pick.id)}</span>
            <InjuryTag player={p} />
            {r && <GradeChip pos={r.pos} grade={r.grade} compact />}
          </span>
          <span className="block text-[11px] text-muted">
            <PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}
            {r && ` · ${r.pos}${r.posRank} rest of season`}
          </span>
          {pick.weeks.length > 0 ? (
            pick.weeks.slice(0, 3).map((x) => (
              <span key={x.week} className="tabular block text-[11.5px] text-ink/90">
                <span className="text-muted">W{x.week}</span> starts{' '}
                {x.over ? (
                  <>
                    over <Who id={x.over} players={players} /> · {fmt1(x.proj)} vs {fmt1(x.overProj)}
                  </>
                ) : (
                  <>in an empty slot · {fmt1(x.proj)} proj</>
                )}
              </span>
            ))
          ) : (
            <span className="block text-[11.5px] text-muted">Depth: doesn't crack the lineup on these projections</span>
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
              {` (${players.get(id)?.pos ?? '?'} · ${fmt1(pick.dropProj[i])} proj ${mine.liveWeeks.length > 1 ? 'left' : `W${mine.liveWeeks[0]}`})`}
              {id === pick.swap && `, you're full at ${players.get(id)?.pos ?? 'his position'}`}
              <CutRisk drop={id} week={mine.liveWeeks[0]} risk={cutRisk} players={players} />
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
        note={lockNote(todo.addBy)}
      >
        Add <Who id={pick.id} players={players} onOpen={setCard} />
        {pick.toIr.map((id) => (
          <span key={id}>
            , move <Who id={id} players={players} onOpen={setCard} /> to IR
          </span>
        ))}
        {pick.drops.map((id) => (
          <span key={id}>
            , drop <Who id={id} players={players} onOpen={setCard} />
          </span>
        ))}
        {pick.weeks.length > 0 && (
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
          <CutRisk key={id} drop={id} week={mine.liveWeeks[0]} risk={cutRisk} players={players} />
        ))}
      </Step>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-line transition hover:ring-faint">
          <TeamAvatar url={team.avatarUrl} name={team.name} size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="break-words text-[18px] font-bold tracking-tight">{team.name}</h2>
              {isMe && <span className="shrink-0 rounded bg-teal/20 px-1.5 text-[10px] font-bold text-teal">YOU</span>}
              {statusText && (
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${TONE_CLASS[statusText.tone]}`}>{statusText.pill}</span>
              )}
            </div>
            <div className="break-words text-[12px] text-muted">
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

      {(todo.moves.length > 0 || todo.add || waiting.length > 0 || (!noGame && !weekDone)) && (
        <Card
          title={todo.moves.length || todo.add || waiting.length ? 'Do this, in order' : 'This week'}
          aside={
            todo.gain > 0.005 && (
              <span className={`tabular text-[13px] font-bold ${swapsLeft.every((x) => x.tossUp) ? 'text-muted' : 'text-up'}`}>{gainOf(todo.gain)} pts this week</span>
            )
          }
        >
          {todo.moves.map(({ step: s, swap: x, by }) =>
            s ? (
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
                {s.out && s.to === 'cut' && <CutRisk drop={s.out} week={mine.liveWeeks[0]} risk={cutRisk} players={players} />}
              </Step>
            ) : (
              <Step
                key={x.in}
                badge={x.slot}
                gain={
                  <span className={`tabular text-[14px] font-bold ${x.tossUp ? 'text-muted' : x.gain < 0 ? 'text-down' : 'text-up'}`}>
                    {gainOf(x.gain)}
                    {x.tossUp && <span className="text-[11px] font-medium"> toss-up</span>}
                  </span>
                }
                note={lockNote(by)}
              >
                Start <Who id={x.in} players={players} onOpen={setCard} />
                {x.out && (
                  <>
                    {' '}
                    over <Who id={x.out} players={players} onOpen={setCard} />
                  </>
                )}
                {x.shifts.map((m) => (
                  <span key={m.id}>
                    , <Who id={m.id} players={players} onOpen={setCard} /> to {SLOT_LABEL[m.slot] ?? m.slot}
                  </span>
                ))}
              </Step>
            ),
          )}
          {todo.noLineup && <Empty>No lineup set in Sleeper yet. The best one is below.</Empty>}
          {!noGame && !bestBall && !todo.noLineup && !swapsLeft.length && (
            <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] text-muted last:border-b-0">Your Sleeper lineup is the best one.</p>
          )}
          {bestBall && !noGame && (
            <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] text-muted last:border-b-0">Best ball: your best lineup counts on its own, so there's none to set.</p>
          )}
          {todo.add && addStep(todo.add)}
          {waiting.length > 0 && (
            <p className="border-b border-line/60 px-4 py-2 text-[12.5px] leading-6 text-muted last:border-b-0">
              After this week's games:{' '}
              {waiting.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ', '}
                  {x.verb} <Who id={x.id} players={players} onOpen={setCard} />
                </span>
              ))}
              .{mine.pickups.length > 0 && ' Any pickup waits for that too.'}
            </p>
          )}
          {noteUp && <p className="px-4 py-2 text-[11.5px] text-warn">{mine.note}</p>}
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
        {noGame ? (
          <Tile
            label={`Week ${currentWeek} ${mine.now.started ? 'so far' : 'projection'}`}
            value={fmt1(mine.now.started ? mine.now.scored : mine.lineup.total)}
            note={`${ordinal(mine.weekRank)} of ${n} · no game this week, doesn't count`}
            tone="text-muted"
          />
        ) : !mine.now.started ? (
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
        {status && noGame && statusText ? (
          <Tile
            wide
            label={`Week ${currentWeek}`}
            value={status.kind === 'bye' ? 'Bye' : status.kind === 'finished' ? statusText.pill : 'Out'}
            note={status.kind === 'bye' ? `Next: ${statusText.detail}` : status.kind === 'missed' ? 'Missed the playoffs · season over' : statusText.detail}
            tone={status.kind === 'bye' ? 'text-teal' : status.kind === 'finished' && status.place === 1 ? 'text-warn' : 'text-muted'}
            onClick={() => onNavigate('matchup')}
          />
        ) : (
          <Tile
            wide
            label={
              them
                ? `${status?.kind === 'game' ? (status.title || status.bracket !== 'losers' ? `${status.label} · ` : 'Consolation · ') : ''}vs ${them.team.name}`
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
                  ? `${fmt1(us.total.actual)} to ${fmt1(them.total.actual)}`
                  : `${us.total.actual || them.total.actual ? `${fmt1(us.total.actual)} to ${fmt1(them.total.actual)} now · ` : ''}${fmt1(us.total.live)} to ${fmt1(them.total.live)} ${bestBall ? 'on pace' : 'as set'}${best ? ` · ${best}` : ''} →`
            }
            tone={game ? (game.win >= 0.55 ? 'text-up' : game.win <= 0.45 ? 'text-te' : 'text-ink') : 'text-muted'}
            onClick={game ? () => onNavigate('matchup') : undefined}
          />
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card
            title={
              <>
                {viewWeek < currentWeek ? 'Lineup' : viewWeek > currentWeek || !weekDone ? 'Best lineup' : 'Lineup'} · <WeekNav week={viewWeek} now={currentWeek} first={firstWeek} last={lastWeek} onWeek={setViewWeek} />
              </>
            }
            aside={
              !other ? (
                <span className="tabular text-[15px] font-bold">
                  {mine.now.started && !weekDone && <span className="mr-2 text-[11.5px] font-medium text-muted">{fmt1(mine.now.scored)} so far ·</span>}
                  {fmt1(mine.lineup.total)}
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
            {!other ? (
              <>
            {todo.moves.some((m) => m.step?.in) && (
              <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-faint">With the IR moves above made.</p>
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
                  The best lineup from {todo.moves.some((m) => m.step) || waiting.length ? 'your roster after the moves above' : "today's roster"} on Week {viewWeek}'s projections, with anyone hurt now counted at his chance to play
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
                      <span className={`font-bold ${other.total > other.opp.points ? 'text-up' : other.total < other.opp.points ? 'text-down' : 'text-muted'}`}>
                        {other.total > other.opp.points ? 'Won' : other.total < other.opp.points ? 'Lost' : 'Tied'}
                      </span>
                      <span className="tabular">
                        {fmt1(other.total)} – {fmt1(other.opp.points)}
                      </span>
                      <span className="flex items-center gap-1.5 text-muted">
                        vs <TeamAvatar url={other.opp.team.avatarUrl} name={other.opp.team.name} size={18} /> <span className="font-semibold text-ink">{other.opp.team.name}</span>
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
          </Card>

          <Card
            title={`Bench · Week ${viewWeek}`}
            aside={
              <span className="text-[11.5px] text-muted">
                grade · position rank · value rest of season · {viewWeek < currentWeek ? 'scored' : viewWeek > currentWeek ? 'projected' : `Week ${currentWeek}`}
              </span>
            }
          >
            {!other ? (
              <>
            {mine.lineup.bench.length === 0 && <Empty>No one on the bench.</Empty>}
            {[...mine.lineup.bench, ...team.active.filter((id) => !mine.roster.includes(id))].map((id) => row(id, 'BN'))}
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
                    <span className="block break-words text-[13px] font-semibold">
                      {shortName(p, a.id)}{' '}
                      <span className="text-[11px] font-normal text-muted">{a.role}</span>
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
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line/60 px-4 py-2.5 text-[11.5px] text-muted">
                <span>Weeks counted at your chance of still playing</span>
                {mine.liveWeeks.map((w) => (
                  <span key={w} className="tabular rounded-md bg-panel-3 px-1.5 py-0.5 text-[10.5px] font-semibold text-ink">
                    W{w} {pct(mine.weights.get(w) ?? 0)}
                  </span>
                ))}
              </div>
            )}
            {mine.liveWeeks.length > 0 && mine.ir.slots > 0 && (mine.ir.comingBack.length > 0 || mine.ir.staying.length > 0 || (mine.ir.open > 0 && mine.ir.stashable.length > 0)) && (
              <div className="border-b border-line/60 py-1.5">
                <div className="px-4 pt-1 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
                  IR slots · {mine.ir.slots - mine.ir.open} of {mine.ir.slots} used · this league takes {mine.ir.tags.join(', ')}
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
            {mine.note && !noteUp && <p className="border-b border-line/60 px-4 py-2.5 text-[11.5px] text-warn">{mine.note}</p>}
            {mine.liveWeeks.length === 0 && <Empty>No games left that count, so no pickup can help now.</Empty>}
            {mine.liveWeeks.length > 0 && mine.pickups.length === 0 && (
              <Empty>
                No add (or add and drop) would improve this roster
                {mine.ir.comingBack.length ? ' once the players above are back' : ' right now'}.
              </Empty>
            )}
            {others.map(pickupRow)}
            {tradesOpen(league, currentWeek) ? (
              <div className="border-t border-line/60 px-4 py-3">
                <button
                  type="button"
                  onClick={() => onNavigate('trade')}
                  className="w-full rounded-full bg-teal px-4 py-2.5 text-[13px] font-semibold text-bg transition hover:brightness-110 active:scale-[0.99]"
                >
                  Work a trade in the lab
                </button>
              </div>
            ) : (
              <p className="border-t border-line/60 px-4 py-3 text-[11.5px] text-faint">
                {league.settings.disable_trades === 1
                  ? 'Trades are switched off in this league.'
                  : `Trade deadline passed (Week ${league.settings.trade_deadline}): waivers are the only way to add now.`}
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

function Tile({ label, value, unit, note, tone, onClick, wide }: { label: string; value: string; unit?: string; note: string; tone: string; onClick?: () => void; wide?: boolean }) {
  const Box = onClick ? 'button' : 'div'
  return (
    <Box
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`min-w-0 rounded-2xl bg-panel px-4 py-3 text-left ring-1 ring-line ${wide ? 'col-span-2 lg:col-span-1' : ''} ${onClick ? 'transition hover:ring-teal' : ''}`}
    >
      <div className="break-words text-[10.5px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={`tabular text-[24px] leading-none font-bold tracking-tight ${tone}`}>{value}</span>
        {unit && <span className="break-words text-[11.5px] text-muted">{unit}</span>}
      </div>
      <div className="mt-1.5 text-[11.5px] leading-snug text-muted">{note}</div>
    </Box>
  )
}

/** A cut whose role hangs on a hurt teammate ahead of him: say so, and to wait for that news. */
function CutRisk({
  drop,
  week,
  risk,
  players,
  returning,
}: {
  drop: string
  week: number
  risk: (id: string, week: number) => Player[]
  players: Map<string, Player>
  /** The player the cut makes room for, when it's his return. */
  returning?: string
}) {
  const all = risk(drop, week)
  const who = players.get(drop)
  // The cut is the returning player's own backup: if he isn't cleared, the backup starts.
  if (returning && all.some((x) => x.id === returning))
    return (
      <span className="mt-0.5 block text-[11.5px] leading-relaxed text-warn">
        Careful: {shortName(who, drop)} is his {who?.team} backup. If {shortName(players.get(returning), returning)} isn't cleared,{' '}
        {shortName(who, drop)} gets the work, so hold the cut until he is.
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
      {ahead.length === 1 ? 'is' : 'are'} ahead of him in {who?.team}. If {ahead.length === 1 ? 'he sits' : 'they sit'}, {shortName(who, drop)}{' '}
      gets the work, so hold the cut until that's known.
    </span>
  )
}

/** Points a move adds; a sliver still shows as one. */
const gainOf = (x: number) => (x > 0 && x < 0.05 ? '+<0.1' : signed(x, 1))
const kickLabel = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

const pctOf = (x: number) => `${Math.max(1, Math.min(99, Math.round(x * 100)))}%`

/** A player named in a sentence: small headshot, then the name. */
function Who({ id, players, tone = 'text-ink', onOpen }: { id: string; players: Map<string, Player>; tone?: string; onOpen?: (id: string) => void }) {
  const p = players.get(id)
  const Box = onOpen ? 'button' : 'span'
  return (
    <Box {...(onOpen ? { type: 'button' as const, onClick: () => onOpen(id) } : {})} className="inline-flex items-center gap-1 text-left align-middle">
      <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={onOpen ? 20 : 18} />
      <span className={`font-semibold ${tone}`}>{shortName(p, id)}</span>
    </Box>
  )
}

/** One move in the list at the top: its slot, what to do, what it adds and when it has to be done by. */
function Step({ badge, gain, note, children }: { badge: string; gain?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-line/60 px-3 py-1.5 last:border-b-0 sm:px-4">
      <SlotBadge slot={badge} />
      <div className="min-w-0 flex-1 text-[13px] leading-6">{children}</div>
      <div className="flex w-24 shrink-0 flex-col text-right text-[11px] leading-tight sm:w-auto sm:flex-row-reverse sm:items-baseline sm:gap-3">
        {gain}
        {note}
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
          <span className="text-[11px] font-normal text-muted">
            <PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}
            {p?.bodyPart && <> · {p.bodyPart}</>}
          </span>
        </span>
        <span className="block text-[11.5px] leading-relaxed text-muted">{children}</span>
      </span>
    </button>
  )
}

/** ‹ Week N › : step through the season; the label goes back to this week. */
export function WeekNav({ week, now, first, last, onWeek }: { week: number; now: number; first: number; last: number; onWeek: (w: number) => void }) {
  const arrow = 'grid size-6 place-items-center rounded-full text-[14px] text-muted ring-1 ring-line transition hover:bg-panel-2 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <button type="button" aria-label="Previous week" disabled={week <= first} onClick={() => onWeek(week - 1)} className={arrow}>
        ‹
      </button>
      <button
        type="button"
        onClick={() => onWeek(now)}
        title={week === now ? 'This week' : 'Back to this week'}
        className={`tabular ${week === now ? 'text-muted' : 'text-teal'}`}
      >
        Week {week}
      </button>
      <button type="button" aria-label="Next week" disabled={week >= last} onClick={() => onWeek(week + 1)} className={arrow}>
        ›
      </button>
    </span>
  )
}

export function Card({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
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

export const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-5 text-[12.5px] text-muted">{children}</p>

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
