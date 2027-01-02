// Everything My team works out, apart from the page itself: the league's numbers, then one team's
// week, its list of what to do included. The league picker reads the same list (leagueCheck.ts).

import { aliveTeams, onScore, seasonStatus, survivalWeights, type Brackets, type SeasonStatus } from './bracket'
import { irEligible, irTags, lateInWidest, lineupAt, rosterLimit, type Lineup } from './lineup'
import type { LiveWeek } from './live'
import { roundExtra } from './liveMatchup'
import { firstOf, inOrder, inOrderWith, movesNow, readyRoster, rosterSteps, shownGain, tossUp, withoutSpareIrCuts, type Swap } from './moves'
import { closeCalls, kickoffPlans } from './plan'
import { edgeReliability, rankPlayers } from './playerRanks'
import { positionDepth, scoreSd } from './power'
import { weekLock } from './scoring'
import { emptyPlan, evaluateTeam, planPickups, type SharedTeam, type TeamEnv } from './trade'
import type { League, Player, Team } from './types'
import type { LiveMatchups } from './useLiveWeek'
import type { LeagueBoard } from './useProjections'
import { claimBy, clearsAt, pickupCandidates, positionLimit } from './waivers'

/** Chance a normal draw lands below x standard deviations. */
function phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}

const rankOf = (values: number[], i: number) => 1 + values.filter((v) => v > values[i] + 1e-9).length

/** On a bye, knocked out, or done: this week's lineup doesn't count for anything. */
export const sitsOut = (status: SeasonStatus | null) =>
  !!status && (status.kind === 'bye' || status.kind === 'eliminated' || status.kind === 'missed' || status.kind === 'finished')

/**
 * Every game of `week` is final. The projections name each team with a game that week, so one
 * missing from the scoreboard counts as unfinished, as a postponed one does.
 */
export function weekFinal(live: LiveWeek | null | undefined, week: number, projections: LeagueBoard['projections']): boolean {
  if (live?.week !== week || !live.games.size || [...live.games.values()].some((g) => g.state !== 'final')) return false
  const playing = new Set([...projections.values()].flatMap((p) => p[week]?.opponent ?? []))
  return playing.size > 0 && [...playing].every((t) => live.games.has(t))
}

interface LeagueCtx {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  /** From this week to the league's last. */
  rosWeeks: number[]
  slots: string[]
  bestBall: boolean
  board: Pick<LeagueBoard, 'projections' | 'scorer'>
}

/** League-wide numbers: every team's best lineup each week, position strength, and player ranks. */
export function leagueNumbers({ league, teams, players, currentWeek, rosWeeks, rankWeeks, slots, bestBall, board, live }: LeagueCtx & { rankWeeks: number[]; live?: LiveWeek | null }) {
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
  // A finished week isn't part of the rest of the season, unless it was the last.
  const restWeeks = rosWeeks.length > 1 && weekFinal(live, currentWeek, board.projections) ? rosWeeks.slice(1) : rosWeeks
  const rosAvg = byWeek.map((lus) => lus.slice(-restWeeks.length).reduce((sum, lu) => sum + lu.total, 0) / restWeeks.length)
  const depth = positionDepth(slots)
  const strength = Object.fromEntries(
    Object.keys(depth).map((pos) => [
      pos,
      teams.map((t) => {
        const group = [...t.active, ...t.reserve].filter((id) => posOf(id) === pos)
        const total = restWeeks.reduce(
          (sum, w) => sum + group.map((id) => proj(id, w)).sort((a, b) => b - a).slice(0, depth[pos]).reduce((s, x) => s + x, 0),
          0,
        )
        return total / restWeeks.length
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
  return { ready, thisWeek, byWeek, restWeeks, rosAvg, strength, ranks, owned, posOf, positionsOf, lockOf, lineup }
}

interface TeamCtx extends LeagueCtx {
  team: Team
  leagueView: ReturnType<typeof leagueNumbers>
  pairings: [number, number][]
  week: Pick<LiveMatchups, 'rows' | 'roundWeeks' | 'earlier' | 'factorOf'>
  /** When each player was last let go (`recentDrops`). Null when that isn't known: the list then leaves the pickup out. */
  dropped: Map<string, number> | null
  brackets: Brackets | null
  status: SeasonStatus | null
  seeds: Map<number, number> | null
  noGame: boolean
  live?: LiveWeek | null
  /** Chopped leagues: the chance of the lowest score this week, which is out. */
  chopped?: number | null
  /** Chopped leagues: how many teams started the week. */
  field?: number | null
  /** Dynasty: what a player is worth beyond this season, in points (`keepWorth`). */
  keep?: (id: string) => number
  /** The time, for the waiver runs still to come (ms). */
  at?: number
}

/** One team's week: what to do now, its best lineup, pickups, and where it stands. */
export function teamNow({ league, team, teams, players, currentWeek, rosWeeks, slots, bestBall, board, leagueView, pairings, week, brackets, status, seeds, noGame, live, chopped, field, keep, dropped, at = Date.now() }: TeamCtx) {
  const points = board.scorer.points
  const i = teams.indexOf(team)
  // Sleeper stays on a week for a while after its last game. The moves to make then are for the next one.
  const next = weekFinal(live, currentWeek, board.projections) ? (rosWeeks[1] ?? null) : null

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
  const scored = (id: number) => (week.rows?.find((r) => r.roster_id === id)?.points ?? 0) + (week.earlier.get(id) ?? 0)
  // With this week over, next week's game is known, for third place or in the consolation bracket too.
  const ahead = next && brackets
    ? seasonStatus(team.rosterId, later.length ? brackets : onScore(brackets, league.settings, currentWeek, scored), league.settings, next)
    : null
  /** The week is over: the result Sleeper posted in the bracket, or the score until it does. */
  const result = () => {
    const posted = status?.kind === 'game' && status.bracket === 'winners' ? brackets?.winners.find((m) => m.m === status.match)?.w : null
    if (posted != null) return posted === team.rosterId ? 1 : 0
    const gap = scored(team.rosterId) - scored(teams[oppIdx].rosterId)
    return gap > 0 ? 1 : gap < 0 ? 0 : 0.5
  }
  // The waiver weights' chance to win: both teams at their best, since a target is judged on the best lineup too.
  const bestWin =
    oppIdx >= 0 && oppNow
      ? next && !later.length ? result() : (() => {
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
    const foe = w === next && ahead?.kind === 'game' ? ahead.opponent : null
    const rivals = teams.map((_, j) => j).filter((j) => (foe === null ? j !== i && alive.has(teams[j].rosterId) : teams[j].rosterId === foe))
    if (k < 0 || !rivals.length) return 0.5
    const me = leagueView.byWeek[i][k]
    return rivals.reduce((sum, j) => {
      const them = leagueView.byWeek[j][k]
      return sum + phi((me.total - them.total) / Math.sqrt(variance(me) + variance(them) || 1))
    }, 0) / rivals.length
  }
  // Out of the title race with a game next week all the same: that one counts in full, and nothing after it.
  const weights = survivalWeights({
    weeks: rosWeeks, settings: league.settings, currentWin: bestWin, futureWin,
    ...(next && ahead?.kind === 'game' && !ahead.title ? { currentWeek: next, status: ahead } : { currentWeek, status }),
  })
  // Chopped this week: nothing after it counts, whether or not Sleeper has said so yet.
  if (next && chopped) for (const w of rosWeeks) if (w > currentWeek) weights.set(w, (weights.get(w) ?? 1) * (1 - chopped))
  // One team goes a week, so the league ends when the last two have met.
  if (field) for (const w of rosWeeks) if (w > currentWeek + field - 2) weights.set(w, 0)
  // This week, a pickup only helps from a game not yet started; once every game has, the week is out of reach.
  const games = live && live.week === currentWeek ? [...live.games.values()] : []
  if (games.length && games.every((g) => g.state !== 'pre')) weights.set(currentWeek, 0)
  const planWeeks = next ? rosWeeks.slice(1) : rosWeeks
  const liveWeeks = rosWeeks.filter((w) => (weights.get(w) ?? 0) > 0.005)
  const weighted = liveWeeks.some((w) => (weights.get(w) ?? 1) < 1)

  // Free agents worth a look, each judged as a real move on the whole roster, the trade lab's
  // way: a bench player who's out goes to an open IR slot before anyone is cut, IR players
  // come back the week they're projected to play (cutting the cheapest then), and every
  // week counts at the chance it's still played.
  const lock = leagueView.lockOf(team)
  const kickoff = (id: string) => board.scorer.live(id)?.game.kickoff ?? null
  /**
   * The last moment to claim `id` for something due by `deadline`: null when that's too late, undefined when he can just be added.
   * One who was dropped has to clear first, and every pickup is a claim where waivers run daily.
   */
  const claim = (deadline: number | null, id: string) => {
    const run = claimBy(league.settings, deadline, at)
    const gone = dropped?.get(id)
    const clear = gone === undefined ? 0 : clearsAt(league.settings, gone)
    if (clear <= at) return run
    return clear > (run === undefined ? (deadline ?? Infinity) : (run ?? 0)) ? null : (run ?? clear)
  }
  const candidates = liveWeeks.length ? pickupCandidates(leagueView.ranks.players, leagueView.owned, players) : []
  const started = (id: string) => (board.scorer.live(id)?.state ?? 'pre') !== 'pre'
  /** Can't be moved until the week ends. */
  const held = (id: string) => !next && started(id)
  // His game is on or over, or no claim for him goes through before it: he's no use this week.
  const tooLate = new Set(next ? [] : candidates.filter((id) => held(id) || claim(kickoff(id), id) === null))
  const ctx = {
    slots,
    limit: rosterLimit(league.roster_positions),
    weeks: planWeeks,
    points: (id: string, w: number) => (w === currentWeek && tooLate.has(id) ? 0 : points(id, w) * (weights.get(w) ?? 1)),
    positionsOf: leagueView.positionsOf,
    noTeam: (id: string) => players.get(id)?.team === null,
    keep,
    lock: next ? null : lock,
  }
  const env: TeamEnv = {
    view: ctx,
    decide: ctx,
    irSlots: Number(league.settings.reserve_slots) || 0,
    irEligible: (id) => irEligible(players.get(id)?.injury, league.settings),
    pool: [],
    posOf: leagueView.posOf,
    keepers: Number(league.settings.type) === 1 || Number(league.settings.type) === 2,
    positionLimit: positionLimit(league.settings),
    stuck: (id, pick) => held(id) || (!next && claim(kickoff(id), pick) === null),
  }
  // What happens anyway, with no pickup: players in the IR slot come back the week they're projected to play.
  const baseline = liveWeeks.length ? evaluateTeam(team, emptyPlan(), env) : null
  const first = baseline && movesNow(team, baseline, env, held, points)
  const after = first?.then ?? null
  const comingBack = ((after ?? baseline)?.returns ?? []).filter((r) => liveWeeks.includes(r.week))
  // Not worth the cut his return would take, at his odds the first week he may play.
  const staying = team.reserve.flatMap((id) => {
    if (!baseline || after?.autoActivations.includes(id) || baseline.autoActivations.includes(id) || baseline.anyway.drops.includes(id) || baseline.returns.some((r) => r.id === id)) return []
    const w = liveWeeks.find((x) => x > planWeeks[0] && points(id, x) > 0)
    return w ? [{ id, week: w }] : []
  })
  const irOpen = Math.max(0, env.irSlots - team.reserve.length)
  const stashable = team.active.filter((id) => env.irEligible(id))
  const startsOf = (lu: Lineup) => new Set(lu.slots.flatMap((x) => (x.playerId ? [x.playerId] : [])))
  const pickups = (candidates.length ? planPickups(team, candidates, env) : []).map(
    (pick) => {
      // Week by week: who he'd start over, on both players' straight (unweighted) projections.
      const weeks = pick.ev.weeks.flatMap(({ week: w, before, after }) => {
        if (!liveWeeks.includes(w) || (w === currentWeek && tooLate.has(pick.id))) return []
        const startsNow = startsOf(after)
        if (!startsNow.has(pick.id)) return []
        const over = before.slots.flatMap((x) => (x.playerId && !startsNow.has(x.playerId) ? [x.playerId] : []))[0] ?? null
        return [{ week: w, proj: points(pick.id, w), over, overProj: over ? points(over, w) : 0 }]
      })
      const now = weeks[0]?.week === currentWeek ? weeks[0] : null
      const by = next ? null : firstOf([...(now ? [pick.id, now.over] : []), ...pick.drops].map((id) => (id ? kickoff(id) : null)))
      // A move to IR needs no waiver run: it only has to beat that player's own game.
      const room = next ? null : firstOf(pick.toIr.map(kickoff))
      const run = claim(by, pick.id)
      return {
        ...pick,
        weeks,
        /** The first kickoff he has to beat: his own and that of whoever he replaces if he plays this week, and of anyone who makes way. The waiver run before it where he has to be claimed. */
        by: firstOf([run ?? by, room]),
        /** Whoever he cuts or replaces locks before the next waiver run. */
        noRun: run === null,
        dropProj: pick.drops.map((id) => liveWeeks.reduce((sum, w) => sum + points(id, w), 0)),
        returns: pick.returns.filter((r) => liveWeeks.includes(r.week)),
      }
    },
  ).filter((x) => !x.noRun || x.weeks[0]?.week !== currentWeek)

  // What to do now, in order: the roster's own moves, the lineup and the best pickup, soonest lock first.
  const moved = first?.ev?.rosterAfter ?? team.active
  const roster = next ? team.active : moved
  const set = team.starters ?? []
  const setIn = set.filter((id) => id !== '0' && (team.active.includes(id) || started(id)))
  const startCtx = {
    slots, points, positionsOf: leagueView.positionsOf, posOf: leagueView.posOf, lock, started, kickoff, full: (id: string) => board.scorer.ifPlays(id, currentWeek),
  }
  const startsFrom = (skip?: string[], on = roster) => (noGame || bestBall || !setIn.length ? null : kickoffPlans(set, on, currentWeek, startCtx, skip))
  const free = startsFrom()
  // The projection is the best lineup settled now, as on every other tab. With no game this week there's nothing to lock in.
  const lineup = free?.settled ?? lineupAt(roster, currentWeek, { slots, points, positionsOf: leagueView.positionsOf, lock: noGame ? null : lock })
  const now = standing(lineup)
  // Out of the title race in a league that carries players over, one more game isn't worth losing anyone but a
  // kicker or defense for: those cuts are marked, and a pickup that takes one stays out of the list.
  // With this week off, that's the later game already set.
  const setGame = (status?.kind === 'eliminated' || status?.kind === 'missed') && status.nextWeek && brackets ? seasonStatus(team.rosterId, brackets, league.settings, status.nextWeek) : null
  const game = ahead?.kind === 'game' ? ahead : (setGame ?? status)
  const lastGame = env.keepers && game?.kind === 'game' && !game.title ? (game.bracket === 'losers' ? 'consolation' : 'placement') : null
  const forGood = (id: string) => !!lastGame && !['K', 'DEF'].includes(leagueView.posOf(id))
  const by = (id: string) => (next ? null : kickoff(id))
  /** The list with `top` made, if it's worth a line up there. */
  const listWith = (top: (typeof pickups)[number] | undefined) => {
    // One the projections can't call isn't.
    const canAdd = top && !first?.held && !after && !tossUp(top.gap, leagueView.posOf(top.id)) && ![top.id, ...top.drops, ...top.toIr].some(held) ? top : null
    // A pickup and a plan that need the same player: the one worth more stands.
    const adds = canAdd ? [...canAdd.drops, ...canAdd.toIr, ...canAdd.weeks.flatMap((x) => (x.week === currentWeek && x.over ? [x.over] : []))] : []
    const clash = free?.plans.filter((p) => [p.id, p.backup, ...p.shifts.map((m) => m.id)].some((id) => adds.includes(id))) ?? []
    const add = canAdd && clash.reduce((sum, p) => sum + p.gain, 0) < canAdd.net ? canAdd : null
    const before = next ? null : add && clash.length ? startsFrom(adds) : free
    // One who plays this week is on the roster when the swaps are worked out: his start is a line like any
    // other, and nobody is told to start a player he then replaces.
    const plays = add?.weeks[0]?.week === currentWeek
    let joined = add && plays && !next ? startsFrom([], add.ev.rosterAfter) : null
    // Plans that would leave him on the bench give way to him, as above.
    if (joined && !joined.swaps.some((x) => x.in === add!.id) && !joined.plans.some((p) => p.backup === add!.id)) joined = startsFrom(adds, add!.ev.rosterAfter)
    const starts = joined ?? before
    // How close it is goes by today's roster: the pickup's points aren't the lineup's.
    const close = starts && before ? closeCalls({ ...starts, settled: before.settled }, set, roster, currentWeek, startCtx, joined ? add!.id : undefined) : []
    const swaps = (starts?.swaps ?? []).filter((x) => !close.includes(x))
    const plans = starts?.plans ?? []
    const steps = first ? rosterSteps(team, add ? first.moves : withoutSpareIrCuts(team, first.moves, env.irSlots), ctx.limit) : []
    const over = add && plays && !joined ? add.weeks[0].over : null
    const list = add
      ? inOrderWith(
          { ...add, over, by: firstOf([...(plays ? [add.id] : []), ...(over ? [over] : []), ...add.drops].map(by)), room: firstOf(add.toIr.map(by)) },
          steps, swaps, by, plans, team, ctx.limit, env.irSlots, (deadline) => claim(deadline, add.id),
        )
      : { moves: inOrder(steps, swaps, by, plans), addBy: null, addAt: 0, claim: undefined, roomBy: null }
    return { add, before, joined, swaps, close, plans, steps, list }
  }
  // The best one that can still be had: where there's no waiver run left in time for it, the next.
  const choices = pickups.filter((x) => !x.drops.some(forGood) && !x.noRun)
  let made = listWith(choices.shift())
  while (made.list.claim === null) made = listWith(choices.shift())
  // A drop can only take a pickup away or hold him up, so when there's none with everyone free there's none at all.
  const unread = !dropped && !!made.add
  if (unread) made = listWith(undefined)
  const { add, before, joined, swaps, close, plans, steps, list } = made
  const waits = after && (!noGame || liveWeeks.some((w) => w > currentWeek)) ? (pickups.length ? after.anyway : withoutSpareIrCuts(team, after.anyway, env.irSlots)) : null
  // Too healthy for the IR slot he's in, and nothing on the page moves him: no add goes through until something does.
  const moving = [...steps, ...(waits ? rosterSteps(team, waits, ctx.limit) : [])].flatMap((s) => [s.in, s.out])
  const blocking = liveWeeks.length ? team.reserve.filter((id) => !env.irEligible(id) && !moving.includes(id)) : []
  // His swap can be worth more than the pickup adds: the starter he replaces is dead weight whoever takes the spot.
  // That part is the lineup's as it's set, so it counts with the swaps.
  const share = joined ? add!.ev.weeks[0].after.total - add!.ev.weeks[0].before.total : 0
  const his = joined?.swaps.find((x) => x.in === add!.id)
  // Under a point with no other swap to make, it's a toss-up the bench had anyway: no gain to show.
  const rest = his ? Math.round((his.gain - share) * 100) / 100 : 0
  const addRest = rest < 1 && swaps.every((x) => x === his) ? 0 : rest
  const todo = {
    moves: list.moves,
    /** This week is final: the week the moves are for. */
    forWeek: liveWeeks.length ? next : null,
    // What has to wait for this week's games.
    after: waits,
    add,
    /** There's a pickup worth making, but not knowing who has to clear waivers, it's not in the list. */
    unread,
    addBy: list.addBy,
    /** He's on waivers: `addBy` is the last run he can be claimed at. */
    claim: !!list.claim,
    /** When the move to IR that makes his room has to be done, if that's before the run. */
    roomBy: list.roomBy,
    addAt: list.addAt,
    /** The swaps count on the pickup: who he starts over is in them, not on his own line. */
    joined: !!joined,
    noLineup: !next && !noGame && !bestBall && !setIn.length,
    /** What the swap that starts the pickup is worth beyond the pickup's own points. */
    addRest,
    // The swaps' own points. One made only for a plan is counted on the plan's line, the pickup's own on his.
    gain: Math.max(0, swaps.reduce((sum, x) => sum + (x.in === add?.id || plans.some((p) => p.sitsNow && p.id === x.in) ? 0 : x.gain), addRest)),
    /** Swaps too close to call: either way is fine, so they're no moves. */
    close,
  }

  // Where the best lineup goes on screen: late games in the flex, for free. Never a move in the list.
  // It's today's roster's, so without a pickup, or a plan that he does away with.
  const { slots: placed, bench } = before && before.plans.every((p) => plans.some((q) => q.id === p.id)) ? before.lineup : lineup
  const shown = bestBall ? placed : lateInWidest(placed, { positionsOf: leagueView.positionsOf, kickoff, started })

  const cuts = pickups.flatMap((x) => x.drops)
  const note = env.keepers && !keep && (cuts.length || baseline?.anyway.drops.length || comingBack.some((r) => r.drop))
    ? "Drops are judged on this season only, not on a player's value next year."
    : ''

  const table = [...teams].sort(
    (a, b) => b.record.wins + b.record.ties / 2 - (a.record.wins + a.record.ties / 2) || b.record.pf - a.record.pf,
  )
  return {
    // The moves the list above makes now, with the cuts straight from IR an add needs when there is one.
    anyway: first ? (pickups.length && !first.held ? first.moves : withoutSpareIrCuts(team, first.moves, env.irSlots)) : null,
    note,
    /** Said beside the pickups themselves: the list at the top only has one. */
    either: new Set(cuts).size < cuts.length ? 'If two pickups drop the same player, you can only make one of them.' : '',
    ir: { blocking, comingBack, staying, returns: (after ?? first?.ev ?? baseline)?.returns ?? [], open: irOpen, slots: env.irSlots, stashable, tags: irTags(league.settings) },
    lastGame, forGood, lineup, shown, bench, roster, laterRoster: after?.rosterAfter ?? moved, todo, pickups, now, weights, weighted, liveWeeks,
    seed: seeds?.get(team.rosterId) ?? null,
    weekRank: rankOf(leagueView.thisWeek.map((l, k) => (k === i ? lineup.total : l.total)), i),
    rosAvg: leagueView.rosAvg[i],
    rosRank: rankOf(leagueView.rosAvg, i),
    standing: table.indexOf(team) + 1,
    strength: Object.entries(leagueView.strength).map(([pos, values]) => ({
      pos, value: values[i], rank: rankOf(values, i), best: Math.max(...values), avg: values.reduce((s, x) => s + x, 0) / values.length,
    })),
  }
}

export type Todo = ReturnType<typeof teamNow>['todo']

/** What the player comparison repeats from here. `factorOf`: how much of a player's game in-game news leaves him. */
export function sharedTeam(mine: ReturnType<typeof teamNow>, team: Team, { noGame, bestBall, factorOf, points }: { noGame: boolean; bestBall: boolean; factorOf: (id: string) => number; /** This week's, as shown. */ points: (id: string) => number }): SharedTeam {
  const { todo, lineup, pickups, ir } = mine
  const swap = (close: boolean) => (x: Swap) => ({ in: x.in, out: x.out, gain: shownGain(x, points), tossUp: x.tossUp, close })
  // Who's due back from the IR slot by then is in, and the cut that makes room for him out, as the page has it.
  const back = todo.forWeek ? ir.returns.filter((r) => r.week <= todo.forWeek!) : []
  const cut = new Set(back.map((r) => r.drop))
  return {
    noGame, bestBall, roster: mine.roster, set: team.starters ?? [], lineup: lineup.slots, total: lineup.total,
    next: [...mine.laterRoster.filter((id) => !cut.has(id)), ...back.map((r) => r.id)],
    swaps: [...todo.moves.flatMap((m) => (m.swap ? [swap(false)(m.swap)] : [])), ...todo.close.map(swap(true))],
    claim: todo.claim && todo.add ? todo.add.id : null,
    plans: todo.moves.flatMap((m) => (m.plan ? [{ id: m.plan.id, backup: m.plan.backup, odds: m.plan.odds }] : [])),
    over: Object.fromEntries(pickups.flatMap((x) => (x.weeks[0]?.over ? [[x.id, x.weeks[0].over]] : []))),
    factors: Object.fromEntries([...team.active, ...team.reserve].flatMap((id) => (factorOf(id) < 1 ? [[id, factorOf(id)]] : []))),
  }
}

/** Every swap is too close to call, with nothing much more to gain from the one that starts the pickup. */
export const tooClose = (todo: { moves: Todo['moves']; add: { id: string } | null; addRest: number }) =>
  todo.addRest < 1 && todo.moves.every((m) => !m.swap || m.swap.tossUp || m.swap.in === todo.add?.id)

/** Teams name who's inactive 90 minutes before kickoff. */
export const INACTIVES_MS = 90 * 60_000
/** Who's inactive in a game that kicks off at `kickoff` is only named after `by`. */
export const newsLate = (kickoff: number | null | undefined, by: number | null) => !!by && !!kickoff && kickoff - INACTIVES_MS > by

/** The first kickoff anything on the list has to beat (ms). */
export const firstLock = (todo: Pick<Todo, 'moves' | 'addBy' | 'roomBy'>) => firstOf([...todo.moves.map((m) => m.by), todo.addBy, todo.roomBy])
