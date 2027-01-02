// What the league picker says about each league: the first thing on its My team list, the points
// at stake and the first lock, and this week's game as its Matchup tab has it. The data is
// fetched here, through the same caches the league itself reads, and worked out on a worker
// (leagueCheck.worker.ts) by the tabs' own code. Any failure is a failure: a check that didn't
// finish must never read as nothing to do.

import type { DynastySnapshot } from '../../shared/dynasty'
import { subPicks, type SubPicks } from './autoSubs'
import { playoffSeeds, roundOfWeek, seasonStatus, standingOrder, type Brackets } from './bracket'
import { chopFor } from './chopped'
import { getValues, isDynasty, keepWorth } from './dynasty'
import { lazerGap, loadLazer, withLazer, withOpponents, type Lazer } from './lazer'
import { starterSlots } from './lineup'
import { loadLive, type LiveWeek } from './live'
import { clocksFrom, gameFor, withLineups } from './liveMatchup'
import { firstLock, leagueNumbers, sitsOut, teamNow, tooClose, type Todo } from './myTeam'
import { withCurrentInjuries } from './reports'
import { makeScorer, withLive, type ProjectionMode } from './scoring'
import { isChopped, playoffWeeks, weekFor } from './season'
import { buildTeams, carryPairs, getMatchupRows, getPlayers, getState, getWeekProjections, pairRows, startsDefenders } from './sleeper'
import { readDrops } from './waivers'
import type { League, LeagueUser, MatchupRow, NflState, Player, PlayerProjections, Roster, Team } from './types'
import { hurtInGame, pointsSoFar, roundWeeksOf } from './useLiveWeek'
import { loadBrackets, pairFromBracket } from './settle'
import { getAbsences, withOdds, type Absences } from './useProjections'

/** A move in words, with a player where one is named. */
export type Words = (string | { id: string })[]

export interface LeagueLine {
  /** The first thing on the list; null when there's nothing to do. */
  first: Words | null
  /** Something is left, but only once this week's games are over. */
  later: boolean
  /** How many things are on the list. */
  count: number
  /** Points this week from the lineup as set to the best one, with the pickup's when that's all there is. */
  gain: number
  /** `gain` is weighed by the chance of still playing. */
  expected: boolean
  /** Every change is too close to call. */
  tossUp: boolean
  /** The first kickoff to beat (ms). */
  lock: number | null
  /** `lock` is the waiver run the pickup has to be claimed by. */
  claim: boolean
  /** This week is final: the week the list is for. */
  forWeek: number | null
  /** A pickup may be worth making, but the league's recent moves couldn't be read, so it isn't here. */
  unread?: boolean
}

/** This week's game: the score and the win chance the league's Matchup tab shows. */
export interface LeagueScore {
  week: number
  /** Yours, then your opponent's: points so far, and the projected final. */
  now: [number, number]
  final: [number, number]
  win: number
  over: boolean
  /** The game runs two weeks. */
  twoWeeks: boolean
  /** When Sleeper's scores were read (ms). */
  at: number
}

/** A chopped league's week, where there's no opponent: your score, and your chance of the lowest one. */
export interface LeagueChop {
  week: number
  now: number
  final: number
  chance: number
  /** How many teams are still in. */
  of: number
  over: boolean
  at: number
}

export interface LeagueCheck {
  line: LeagueLine
  /** Null without an opponent this week. */
  score: LeagueScore | LeagueChop | null
}

/** My team's list, cut down to a line. */
export function lineOf(
  todo: Omit<Todo, 'add' | 'joined' | 'close' | 'unread'> & { unread?: boolean } & { add: Pick<NonNullable<Todo['add']>, 'id' | 'net' | 'drops' | 'toIr'> | null },
  weighted: boolean,
): LeagueLine {
  const { moves, after, add, noLineup } = todo
  const makeRoom = (out: string, ir: boolean): Words => [ir ? 'move' : 'drop', { id: out }, ...(ir ? ['to IR'] : [])]
  const then = (parts: Words[]): Words => parts.flatMap((p, i) => (i ? [',', ...p] : p))
  let first: Words | null = null
  // Keeping a doubtful starter in is only a check to come back for, so anything to do now goes first.
  const toDo = moves.findIndex((x) => x.step || x.swap)
  const m = toDo < 0 || (add && todo.addAt <= toDo) ? undefined : moves[toDo]
  const wait = moves.find((x) => x.plan && !x.swap)
  if (m?.swap) first = ['Start', { id: m.swap.in }, ...(m.swap.out ? ['over', { id: m.swap.out }] : [])]
  else if (m?.step) {
    const { in: on, out, to, fromIr } = m.step
    first = then([...(on ? [['Activate', { id: on }]] : []), ...(out ? [[...makeRoom(out, to === 'ir'), ...(fromIr ? ['from IR'] : [])]] : [])])
  } else if (noLineup) first = ['No lineup set in Sleeper yet']
  else if (add) first = then([[todo.claim ? 'Claim' : 'Add', { id: add.id }], ...add.toIr.map((id) => makeRoom(id, true)), ...add.drops.map((id) => makeRoom(id, false))])
  else if (wait?.plan) first = ['Keep', { id: wait.plan.id }, 'in; if he\'s out,', { id: wait.plan.backup }]
  if (first && typeof first[0] === 'string') first[0] = first[0][0].toUpperCase() + first[0].slice(1)
  // The lines that start the pickup are part of it.
  const onlyAdd = !!add && moves.every((m) => add.id === (m.swap?.in ?? m.plan?.backup)) && !noLineup
  return {
    first,
    later: !!after && after.activations.length + after.toIr.length + after.drops.length > 0,
    count: moves.length + (noLineup ? 1 : 0) + (add ? 1 : 0),
    gain: onlyAdd ? add.net + todo.gain : todo.gain,
    expected: onlyAdd && weighted,
    tossUp: moves.some((m) => m.swap && m.swap.in !== add?.id) && tooClose(todo),
    lock: firstLock(todo),
    claim: todo.claim && firstLock(todo) === todo.addBy,
    forWeek: todo.forWeek,
    unread: todo.unread || undefined,
  }
}

/** What every league's check reads. */
interface Shared {
  season: string
  week: number
  players: Map<string, Player>
  absences: Absences
  /** Null on Sleeper's own projections. */
  lazer: Lazer | null
}

/** The week by week feeds, which depend on the league's last week and whether it starts defenders. */
interface Weeks {
  projections: Map<string, PlayerProjections>
  live: LiveWeek
}

interface LeagueData {
  league: League
  /** The whole league, those chopped included. */
  teams: Team[]
  rosterId: number
  rows: MatchupRow[]
  /** When `rows` were read (ms). */
  at: number
  brackets: Brackets | null
  earlier: Map<number, number>
  /** In-game news, as `hurtInGame` gives it. */
  factors: Map<string, number>
  /** Auto-subs picked by hand, which the worker can't read for itself. */
  subs?: SubPicks
  /** When each player was last let go (`recentDrops`); null when not read. */
  dropped: Map<string, number> | null
  /** Dynasty leagues: what everyone is worth for the years ahead; null if that couldn't be read. */
  values?: DynastySnapshot | null
}

/** Sent to the worker: the feeds once each, then a league at a time. */
export type CheckMessage = { shared: Shared } | { key: string; weeks: Weeks } | { id: number; key: string; data: LeagueData }
export interface CheckReply {
  id: number
  /** Null when it couldn't be worked out. */
  check: LeagueCheck | null
}

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const lastWeekOf = (league: League, week: number) => Math.max(week, playoffWeeks(league.settings).end)

/** One league's list and score, worked out the way its My team and Matchup tabs do (MyTeam.tsx, Matchup.tsx, useLeagueBoard). */
export function checkLeague({ season, week, players, absences, lazer }: Shared, { projections, live }: Weeks, data: LeagueData): LeagueCheck {
  const { league, rosterId, brackets, earlier, factors } = data
  const chopped = isChopped(league)
  // A chopped league's advice is about the teams still in it.
  const everyone = withLineups(data.teams, data.rows)
  const teams = chopped ? everyone.filter((t) => !t.eliminated) : everyone
  const base = makeScorer(projections, league.scoring_settings, { lazer, players, lab: !!lazer })
  const now = live.week === week && live.season === season ? live : null
  const board = { projections, scorer: withOdds(withLive(base, now, players, league.scoring_settings), !!lazer, players, week, absences, now) }
  const team = teams.find((t) => t.rosterId === rosterId)
  if (!team) throw new Error('No team in this league')
  const status = brackets ? seasonStatus(rosterId, brackets, league.settings, week) : null
  const rosWeeks = range(week, lastWeekOf(league, week))
  const ctx = { league, teams, players, currentWeek: week, rosWeeks, slots: starterSlots(league.roster_positions), bestBall: league.settings.best_ball === 1, board }
  const pairings = pairRows(data.rows)
  const weekNow = { rows: data.rows, roundWeeks: roundWeeksOf(league.settings, week), earlier, factorOf: (id: string) => factors.get(id) ?? 1 }
  const game = { ...weekNow, league, players, week, board, games: clocksFrom(live), subs: data.subs }
  const chop = chopped ? chopFor(everyone, game) : null
  const mine = chop?.teams.find((x) => x.side.team === team)
  const { todo, weighted } = teamNow({
    ...ctx,
    team,
    leagueView: leagueNumbers({ ...ctx, rankWeeks: rosWeeks }),
    pairings,
    week: weekNow,
    dropped: data.dropped,
    brackets,
    status,
    seeds: brackets ? playoffSeeds(brackets.winners, standingOrder(teams)) : null,
    noGame: sitsOut(status),
    live: now,
    chopped: mine?.chance,
    field: chop?.teams.length,
    keep: data.values ? keepWorth(data.values, league.roster_positions) : undefined,
  })
  const oppId = pairings.find((p) => p.includes(rosterId))?.find((id) => id !== rosterId)
  const opp = teams.find((t) => t.rosterId === oppId)
  let score: LeagueCheck['score'] = null
  if (chop && mine) {
    const { actual, live: final } = mine.side.total
    score = { week, now: actual, final, chance: mine.chance, of: chop.teams.length, over: chop.over, at: data.at }
  } else if (opp) {
    const g = gameFor([team, opp], game)
    const [us, them] = g.sides.map((s) => s.total)
    score = { week, now: [us.actual, them.actual], final: [us.live, them.live], win: g.win, over: g.over, twoWeeks: weekNow.roundWeeks.length > 1, at: data.at }
  }
  return { line: lineOf(todo, weighted), score }
}

/** The worker's side: keeps the feeds, answers each league. */
export function checkDesk(reply: (r: CheckReply) => void): (m: CheckMessage) => void {
  let shared: Shared | null = null
  const weeks = new Map<string, Weeks>()
  return (m) => {
    if ('shared' in m) shared = m.shared
    else if ('weeks' in m) weeks.set(m.key, m.weeks)
    else {
      let check: LeagueCheck | null = null
      try {
        check = checkLeague(shared!, weeks.get(m.key)!, m.data)
      } catch {
        // No answer: the picker says it couldn't check.
      }
      reply({ id: m.id, check })
    }
  }
}

/** A league checked without its recent moves, which are read only when a pickup is in play. If they can't be, the rest of the advice stands. */
export async function withDrops(ask: (dropped: Map<string, number> | null) => Promise<LeagueCheck>, read: () => Promise<Map<string, number> | null>): Promise<LeagueCheck> {
  const check = await ask(null)
  const dropped = check.line.unread ? await read() : null
  return dropped ? ask(dropped) : check
}

export interface LeagueChecker {
  /** Rejects when any part of the check fails. */
  check: (league: League, userId: string, rosters: Roster[], users: LeagueUser[]) => Promise<LeagueCheck>
  /** The players named in the lines, once loaded. */
  players: Promise<Map<string, Player>>
  stop: () => void
}

/** Starts on the feeds every league needs, and checks leagues as they're asked for. */
export function leagueChecker(state: NflState, mode: ProjectionMode): LeagueChecker {
  const { season } = state
  const week = weekFor(state, season)
  const worker = new Worker(new URL('./leagueCheck.worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, { resolve: (c: LeagueCheck) => void; reject: (e: Error) => void }>()
  const answer = ({ id, check }: CheckReply) => {
    const w = waiting.get(id)
    waiting.delete(id)
    if (check) w?.resolve(check)
    else w?.reject(new Error("Couldn't check"))
  }
  worker.onmessage = ({ data }: MessageEvent<CheckReply>) => answer(data)
  // The worker's file is gone once a new version is deployed under an open page. The page does
  // the work itself then, a league at a time so it stays usable.
  let here: ((m: CheckMessage) => void) | null = null
  let stopped = false
  const said: CheckMessage[] = []
  const later = (m: CheckMessage) => setTimeout(() => !stopped && here?.(m))
  worker.onerror = () => {
    if (here) return
    worker.terminate()
    here = checkDesk(answer)
    for (const m of said) if (!('id' in m) || waiting.has(m.id)) later(m)
    said.length = 0
  }
  const send = (m: CheckMessage) => {
    if (here) return void later(m)
    said.push(m)
    worker.postMessage(m)
  }

  const shared = (async () => {
    const [known, absences, lazer, now] = await Promise.all([
      getPlayers().then((all) => withCurrentInjuries(all, season, week, true)),
      getAbsences(season, week),
      mode === 'lab' ? loadLazer() : null,
      getState(),
    ])
    // Left open past the end of the week: this one's list is no longer the one to follow.
    if (weekFor(now, season) !== week) throw new Error('The week is over')
    const players = lazer ? withLazer(known, lazer, week) : known
    send({ shared: { season, week, players, absences, lazer } })
    return { players, lazer }
  })()
  shared.catch(() => undefined)

  const lives = new Map<boolean, Promise<LiveWeek>>()
  const sent = new Map<string, Promise<LiveWeek>>()
  const weeksFor = (league: League) => {
    const defenders = startsDefenders(league)
    const last = lastWeekOf(league, week)
    const key = `${last}:${defenders}`
    let p = sent.get(key)
    if (!p) {
      const live = lives.get(defenders) ?? loadLive(season, week, defenders)
      lives.set(defenders, live)
      p = Promise.all([getWeekProjections(season, range(week, last), defenders, true), live, shared]).then(([projections, live, { lazer }]) => {
        const gap = lazer && lazerGap(lazer, season, range(week, last))
        if (gap) throw new Error(gap)
        send({ key, weeks: { projections: lazer ? withOpponents(projections, lazer, range(week, last)) : projections, live } })
        return live
      })
      sent.set(key, p)
    }
    return p.then((live) => ({ key, live }))
  }

  let next = 0
  return {
    players: shared.then((s) => s.players),
    stop: () => {
      stopped = true
      worker.terminate()
    },
    check: async (league, userId, rosters, users) => {
      const id = league.league_id
      const teams = buildTeams(rosters, users)
      const me = teams.find((t) => t.ownerIds.includes(userId))
      if (!me) throw new Error('No team in this league')
      const roundWeeks = roundWeeksOf(league.settings, week)
      const [{ players }, { key, live }, got, brackets, before, values] = await Promise.all([
        shared,
        weeksFor(league),
        getMatchupRows(id, week).then((rows) => ({ rows, at: Date.now() })),
        roundOfWeek(league.settings, week) > 0 ? loadBrackets(league, week) : null,
        Promise.all(roundWeeks.filter((w) => w < week).map((w) => getMatchupRows(id, w))),
        isDynasty(league) ? getValues().catch(() => null) : null,
      ])
      const rows = pairFromBracket(carryPairs(got.rows, before[before.length - 1]), brackets, league.settings, week)
      const factors = live.anyLive
        ? await hurtInGame(rows, pairRows(rows).find((p) => p.includes(me.rosterId)) ?? [me.rosterId], clocksFrom(live), (x) => players.get(x)?.team)
        : new Map<string, number>()
      const ask = (dropped: Map<string, number> | null) => new Promise<LeagueCheck>((resolve, reject) => {
        waiting.set(++next, { resolve, reject })
        send({ id: next, key, data: { league, teams, rosterId: me.rosterId, rows, at: got.at, brackets, earlier: pointsSoFar(before), factors, subs: subPicks(id, week), dropped, values } })
      })
      return withDrops(ask, () => readDrops(id, week))
    },
  }
}
