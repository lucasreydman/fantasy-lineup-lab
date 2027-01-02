import { describe, expect, it } from 'vitest'
import type { LiveGame } from '../../shared/live'
import { lineupAt } from './lineup'
import { buildLive, gameLabel, nextPoll } from './live'
import { clocksFrom, gameFor, lastPlayers, subsFor, withLineups, type LiveLine } from './liveMatchup'
import { powerRankings, type PowerInput } from './power'
import { makeScorer, weekLock, weekNumbers, withLive, withNews } from './scoring'
import type { League, MatchupRow, Player, PlayerProjections, Team } from './types'

const WEEK = 12
const SCORING = { rec: 1, rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04, pts_allow_0: 10, pts_allow_14_20: 1 }

const player = (id: string, pos: string, team: string): Player => ({
  id, first: id, last: id, pos, positions: [pos], team, injury: null, status: 'Active', practice: null, espnId: null, rank: null,
  bodyPart: null, injuryNotes: null, injuryStart: null, practiceNote: null, newsUpdated: null,
})

const game = (home: string, away: string, state: LiveGame['state'], left: number, extra: Partial<LiveGame> = {}): LiveGame => ({
  home, away, kickoff: Date.UTC(2026, 10, 30, 1, 20), state, left, period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0, ...extra,
})

// Three games: BUF–KC is over, CLE–LV is at halftime, TB–CAR hasn't started. DEN is on bye.
const GAMES = [game('BUF', 'KC', 'final', 0), game('CLE', 'LV', 'live', 0.5, { period: 2, halftime: true }), game('TB', 'CAR', 'pre', 1)]

const PLAYERS = new Map(
  [
    player('done', 'WR', 'BUF'), player('benchDone', 'WR', 'KC'), player('dnp', 'RB', 'KC'),
    player('half', 'RB', 'CLE'), player('later', 'WR', 'TB'), player('later2', 'WR', 'CAR'), player('bye', 'WR', 'DEN'),
    player('BUF', 'DEF', 'BUF'), player('CLE', 'DEF', 'CLE'),
  ].map((p) => [p.id, p]),
)

/** Everyone is projected for 10 points a week (a defense for its shutout bonus), the bye player for none this week. */
const projections = new Map<string, PlayerProjections>(
  [...PLAYERS.values()].map((p) => {
    const stats: Record<string, number> = p.pos === 'DEF' ? { pts_allow_0: 1 } : { rec_yd: 100 }
    const line = { stats, opponent: 'X', away: false }
    const byWeek: PlayerProjections = { [WEEK]: p.id === 'bye' ? null : line, [WEEK + 1]: line }
    return [p.id, byWeek]
  }),
)

const live = buildLive('2026', WEEK, GAMES, [
  { player_id: 'done', team: 'BUF', opponent: 'KC', stats: { gp: 1, rec: 8, rec_yd: 142 } },
  { player_id: 'benchDone', team: 'KC', opponent: 'BUF', stats: { gp: 1, rec_yd: 31 } },
  { player_id: 'half', team: 'CLE', opponent: 'LV', stats: { gp: 1, rush_yd: 70 } },
  { player_id: 'BUF', team: 'BUF', opponent: 'KC', stats: { pts_allow_14_20: 1 } },
  { player_id: 'CLE', team: 'CLE', opponent: 'LV', stats: { pts_allow_0: 1 } },
])

const scorer = withLive(makeScorer(projections, SCORING), live, PLAYERS, SCORING)

describe('live scoring', () => {
  it('keeps the projection until kickoff', () => {
    expect(scorer.points('later', WEEK)).toBe(10)
    expect(scorer.ahead('later', WEEK)).toBe(10)
    expect(scorer.live('later')?.state).toBe('pre')
  })

  it('counts what was scored once the game is final, and nothing still to come', () => {
    expect(scorer.points('done', WEEK)).toBeCloseTo(22.2)
    expect(scorer.ahead('done', WEEK)).toBe(0)
    expect(scorer.proj('done', WEEK)).toBe(10)
  })

  it('scores a player who never got on the field as zero once his game is over', () => {
    expect(scorer.points('dnp', WEEK)).toBe(0)
    expect(scorer.live('dnp')?.state).toBe('final')
  })

  it('adds the projection for the time left to the points so far, mid-game', () => {
    expect(scorer.live('half')).toMatchObject({ state: 'live', actual: 7, ahead: 5, total: 12 })
    expect(scorer.points('half', WEEK)).toBe(12)
  })

  it('shows the projection before a game, points and pace during it, and the score beside the old projection after', () => {
    const shown = (id: string) => weekNumbers(scorer.live(id)!.state, scorer.live(id)!)
    expect(shown('later')).toEqual({ main: scorer.proj('later', WEEK), note: 'proj' })
    expect(shown('half')).toEqual({ main: 7, note: 'pace\u00a012.0' })
    expect(shown('done')).toEqual({ main: 22.2, note: 'proj\u00a010.0' })
  })

  it('gives no projection beside a final score when it was only worked out after kickoff', () => {
    const base = makeScorer(projections, SCORING)
    const late = withLive({ ...base, detail: (id, w) => ({ ...base.detail(id, w)!, late: true }) }, live, PLAYERS, SCORING)
    const shown = (id: string) => weekNumbers(late.live(id)!.state, late.live(id)!)
    expect(shown('done')).toEqual({ main: 22.2, note: '' })
    expect(shown('half')).toEqual({ main: 7, note: 'pace\u00a012.0' })
  })

  it('cuts the rest of his game by the news from it, and leaves other games alone', () => {
    expect(withNews(scorer.live('half')!, 0.5)).toMatchObject({ actual: 7, ahead: 2.5, total: 9.5 })
    expect(withNews(scorer.live('half')!, 0).total).toBe(7)
    expect(withNews(scorer.live('done')!, 0)).toBe(scorer.live('done'))
  })

  it('leans a defense from its projection to the scoreboard instead of adding them', () => {
    // A shutout at the half: 10 now, 10 projected, so 10 on pace, not 15.
    expect(scorer.points('CLE', WEEK)).toBe(10)
    expect(scorer.points('BUF', WEEK)).toBe(1)
  })

  it('leaves a bye and every other week alone', () => {
    expect(scorer.live('bye')).toBeNull()
    expect(scorer.points('bye', WEEK)).toBe(0)
    expect(scorer.points('done', WEEK + 1)).toBe(10)
    expect(scorer.ahead('done', WEEK + 1)).toBe(10)
  })

  it('is the plain scorer when there is no live week', () => {
    const base = makeScorer(projections, SCORING)
    expect(withLive(base, null, PLAYERS, SCORING)).toBe(base)
    expect(base.live('done')).toBeNull()
  })
})

describe('lineup locks', () => {
  const team = (starters: string[], active: string[]): Team => ({
    rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [], starters,
    record: { wins: 0, losses: 0, ties: 0, pf: 0 },
  })
  const positionsOf = (id: string) => PLAYERS.get(id)?.positions ?? []
  const ctx = (t: Team, slots: string[]) => ({ slots, points: scorer.points, positionsOf, lock: weekLock(scorer, t) })

  it('keeps a starter whose game has kicked off in his slot and fills the rest from players yet to play', () => {
    const t = team(['done', 'bye'], ['done', 'benchDone', 'later', 'bye'])
    const lu = lineupAt(t.active, WEEK, ctx(t, ['WR', 'WR']))
    expect(lu.slots.map((s) => s.playerId)).toEqual(['done', 'later'])
    expect(lu.total).toBeCloseTo(32.2)
    // He played on the bench: on the roster, no use this week.
    expect(lu.bench).toContain('benchDone')
  })

  it("locks the lineup set for the week, where Sleeper's roster still has last week's", () => {
    const stale = team(['benchDone', 'bye'], ['done', 'benchDone', 'later', 'bye'])
    const locked = (rows: MatchupRow[]) => {
      const [t] = withLineups([stale], rows)
      return lineupAt(t.active, WEEK, ctx(t, ['WR', 'WR'])).slots.map((s) => s.playerId)
    }
    const row = (starters: string[] | null) => ({ roster_id: 1, matchup_id: 1, points: 0, starters }) as MatchupRow
    expect(locked([row(['done', 'later'])])).toEqual(['done', 'later'])
    expect(locked([row(['0', '0'])])).toEqual(['benchDone', 'later'])
    expect(locked([row(null)])).toEqual(['benchDone', 'later'])
    expect(locked([])).toEqual(['benchDone', 'later'])
  })

  it("can't start a bench player whose game is over, however he did", () => {
    const t = team(['later', '0'], ['later', 'done'])
    const lu = lineupAt(t.active, WEEK, ctx(t, ['WR', 'WR']))
    expect(lu.slots.map((s) => s.playerId)).toEqual(['later', null])
    expect(lu.total).toBe(10)
  })

  it('keeps the points of a locked starter who has since been traded away', () => {
    const t = team(['done', 'later'], ['done', 'later'])
    const after = lineupAt(['later', 'later2'], WEEK, ctx(t, ['WR', 'WR']))
    expect(after.slots.map((s) => s.playerId)).toEqual(['done', 'later'])
    expect(after.total).toBeCloseTo(32.2)
  })

  it("doesn't let a team start a player it traded for after his game", () => {
    const t = team(['later', 'later2'], ['later', 'later2'])
    const after = lineupAt(['later', 'later2', 'done'], WEEK, ctx(t, ['WR', 'WR']))
    expect(after.slots.map((s) => s.playerId).sort()).toEqual(['later', 'later2'])
  })

  it('is the plain optimum in any other week and in best ball', () => {
    const t = team(['later', 'bye'], ['done', 'later', 'bye'])
    expect(lineupAt(t.active, WEEK + 1, ctx(t, ['WR', 'WR'])).total).toBe(20)
    const bestBall = { slots: ['WR', 'WR'], points: scorer.points, positionsOf, lock: weekLock(scorer, t, true) }
    expect(lineupAt(t.active, WEEK, bestBall).total).toBeCloseTo(32.2)
  })
})

describe('the week\'s game, as My team and Matchup both show it', () => {
  const team = (rosterId: number, active: string[]): Team => ({
    rosterId, name: `T${rosterId}`, ownerName: 'o', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [], starters: [],
    record: { wins: 0, losses: 0, ties: 0, pf: 0 },
  })
  const row = (roster_id: number, starters: string[], players: string[], players_points: Record<string, number> = {}): MatchupRow =>
    ({ roster_id, matchup_id: 1, starters, players, players_points, points: 0 })
  const play = (rows: [MatchupRow, MatchupRow], settings: Record<string, number> = {}) =>
    gameFor([team(1, rows[0].players!), team(2, rows[1].players!)], {
      league: { roster_positions: ['WR', 'BN'], settings } as unknown as League,
      players: PLAYERS, week: WEEK, board: { scorer, projections }, rows, games: clocksFrom(live), roundWeeks: [WEEK], earlier: new Map(), factorOf: () => 1,
    })

  it('goes by the lineups as set, and gives each side its chance if it alone sets its best', () => {
    // Team 2 has a man on bye in its one spot, with a better one on the bench.
    const g = play([row(1, ['later'], ['later']), row(2, ['bye'], ['bye', 'later2'])])
    expect(g.sides.map((s) => s.total.live)).toEqual([10, 0])
    expect(g.win).toBeGreaterThan(0.75)
    // Yours is set; theirs is ten points short, and yours doesn't move with it.
    expect(g.ifBest).toEqual([null, expect.closeTo(0.5)])
    expect(g.over).toBe(false)
  })

  it("keeps quiet about the best lineups when they're the ones set", () => {
    expect(play([row(1, ['later'], ['later']), row(2, ['later2'], ['bye', 'later2'])]).ifBest).toEqual([null, null])
  })

  it('counts a healthy player on IR in the best lineup, not in the one set', () => {
    const rows: [MatchupRow, MatchupRow] = [row(1, ['bye'], ['bye', 'later']), row(2, ['later2'], ['later2'])]
    const mine = { ...team(1, ['bye']), reserve: ['later'] }
    const g = gameFor([mine, team(2, ['later2'])], {
      league: { roster_positions: ['WR', 'BN', 'IR'], settings: {} } as unknown as League,
      players: PLAYERS, week: WEEK, board: { scorer, projections }, rows, games: clocksFrom(live), roundWeeks: [WEEK], earlier: new Map(), factorOf: () => 1,
    })
    expect(g.win).toBeLessThan(0.25)
    expect(g.ifBest).toEqual([expect.closeTo(0.5), null])
  })

  it('is over once everyone in both lineups has played, whoever sat', () => {
    const g = play([row(1, ['done'], ['done', 'later'], { done: 22.2 }), row(2, ['benchDone'], ['benchDone'], { benchDone: 3.1 })])
    expect(g).toMatchObject({ over: true, win: 1 })
    expect(g.sides.map((s) => s.total.actual)).toEqual([22.2, 3.1])
  })

  it('takes the best lineup in best ball, whatever Sleeper lists', () => {
    const rows: [MatchupRow, MatchupRow] = [
      { ...row(1, ['0'], ['done', 'later'], { done: 22.2 }), points: 22.2 },
      { ...row(2, ['bye'], ['bye', 'later2']), points: 0 },
    ]
    const g = play(rows, { best_ball: 1 })
    expect(g.sides.map((s) => s.starters.map((x) => x.line?.id))).toEqual([['done'], ['later2']])
    expect(g.sides.map((s) => s.total.actual)).toEqual([22.2, 0])
    // His lineup is final for now, but the man on the bench could still beat it.
    expect(g.sides[0].total.yetToPlay).toBe(1)
    expect(g.over).toBe(false)
    expect(g.ifBest).toEqual([null, null])
  })
})

describe('auto-subs', () => {
  const DAY = 86_400_000
  const SUN = 10 * DAY
  const line = (id: string, proj: number, kickoff = SUN, state: 'pre' | 'post' = 'pre'): LiveLine => ({
    id, factor: 1, actual: 0, proj, before: proj, live: proj, remaining: state === 'pre' ? 1 : 0, bye: false, game: { state, remaining: 1, label: '', kickoff },
  })
  const miss: Record<string, number> = { doubt: 0.89, maybe: 0.07, out: 1 }
  const subs = (starters: LiveLine[], bench: LiveLine[], settings: Record<string, number>, picks?: Record<string, string>) =>
    subsFor(starters.map((l) => ({ slot: 'FLEX', line: l })), bench, settings, (l) => miss[l.id] ?? 0, (id) => [id.startsWith('qb') ? 'QB' : 'WR'], picks)
      .map((s) => s.sub?.line?.id ?? null)
  const bench = [line('a', 8), line('qb', 20), line('sat', 12, SUN - DAY, 'post'), line('thu', 15, SUN - 3 * DAY, 'post')]

  it('assumes the best bench player who fits for a starter likelier to sit, his game already played or not', () => {
    expect(subs([line('doubt', 1.6), line('maybe', 15), line('fit', 15)], bench, { max_subs: 3 })).toEqual(['sat', null, null])
    expect(subs([line('doubt', 1.6)], bench, { max_subs: 3, sub_start_time_eligibility: 1 })).toEqual(['a'])
    expect(subs([line('doubt', 1.6)], bench, {})).toEqual([null])
  })

  it('uses each man once, up to the league\'s limit, whoever is likeliest to sit first', () => {
    expect(subs([line('doubt', 1.6), line('out', 0)], bench, { max_subs: 3 })).toEqual(['a', 'sat'])
    expect(subs([line('doubt', 1.6), line('out', 0)], bench, { max_subs: 1 })).toEqual([null, 'sat'])
  })

  it('goes by what was picked', () => {
    expect(subs([line('doubt', 1.6), line('maybe', 15)], bench, { max_subs: 3 }, { maybe: 'sat' })).toEqual(['a', 'sat'])
    expect(subs([line('doubt', 1.6)], bench, { max_subs: 3 }, { doubt: '' })).toEqual([null])
    expect(subs([line('doubt', 1.6)], bench, { max_subs: 3 }, { doubt: 'gone' })).toEqual(['sat'])
  })

  it('counts the sub in the total at the chance he is needed', () => {
    const players = new Map(PLAYERS)
    players.set('later', { ...players.get('later')!, week: { status: 'Out', fromReport: false, practice: null, cleared: false, plays: 0 } })
    const t = (rosterId: number, active: string[]) => ({ rosterId, name: '', ownerName: '', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [], starters: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 } }) as Team
    const out = { ...scorer, proj: (id: string, w: number) => (id === 'later' ? 0 : scorer.proj(id, w)), live: () => null }
    const game = (max_subs: number) =>
      gameFor([t(1, ['later', 'later2']), t(2, ['later2'])], {
        league: { roster_positions: ['WR', 'BN'], settings: { max_subs } } as unknown as League,
        players, week: WEEK, board: { scorer: out, projections }, games: clocksFrom(live), roundWeeks: [WEEK], earlier: new Map(), factorOf: () => 1,
        rows: [
          { roster_id: 1, matchup_id: 1, starters: ['later'], players: ['later', 'later2'], players_points: {}, points: 0 },
          { roster_id: 2, matchup_id: 1, starters: ['later2'], players: ['later2'], players_points: {}, points: 0 },
        ],
      })
    expect(game(0).sides[0].total.live).toBe(0)
    expect(game(3).sides[0].total).toMatchObject({ live: 10, before: 10, actual: 0, yetToPlay: 1 })
    expect(game(3).win).toBeCloseTo(0.5)
  })
})

describe('when it comes down to the last player', () => {
  const g = (left: [string[], string[]], actual: [number, number], projected = 0) =>
    ({
      over: false,
      sides: left.map((ids, i) => ({
        starters: ids.map((id) => ({ slot: 'WR', line: { id, proj: 10, remaining: 1 } })),
        total: { actual: actual[i] },
        extra: projected ? { banked: 0, projected, variance: 1 } : undefined,
      })),
    }) as unknown as Parameters<typeof lastPlayers>[0]

  it('names him and the gap, and only then', () => {
    expect(lastPlayers(g([['a'], []], [90.1, 102.46]), false)).toEqual({ left: ['a', null], lead: -12.36 })
    expect(lastPlayers(g([['a'], ['b']], [90, 80]), false)).toEqual({ left: ['a', 'b'], lead: 10 })
    expect(lastPlayers(g([['a', 'c'], ['b']], [90, 80]), false)).toBeNull()
    expect(lastPlayers(g([[], []], [90, 80]), false)).toBeNull()
    expect(lastPlayers(g([['a'], []], [90, 80], 100), false)).toBeNull()
    expect(lastPlayers(g([['a'], []], [90, 80]), true)).toBeNull()
  })
})

describe('power rankings with a week in progress', () => {
  it("takes points already on the board as they stand and only plays out what's left", () => {
    const mk = (rosterId: number, active: string[]): Team => ({
      rosterId, name: `T${rosterId}`, ownerName: 'o', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [], starters: active,
      record: { wins: 0, losses: 0, ties: 0, pf: 0 },
    })
    const teams = [mk(1, ['done']), mk(2, ['later'])]
    const input: PowerInput = {
      teams, slots: ['WR'], weeks: [WEEK], points: scorer.points,
      posOf: () => 'WR', positionsOf: () => ['WR'], replacement: () => 0,
      schedule: new Map([[WEEK, [[1, 2]]]]), playoffStart: 15, playoffTeams: 2, playoffRounds: [[15]],
      medianGame: false, bestBall: false, sims: 400, seed: 7,
      live: { week: WEEK, banked: { 1: 22.2, 2: 0 }, open: { 1: [], 2: ['WR'] }, started: ['done'] },
    }
    const out = powerRankings(input)
    const t1 = out.teams.find((t) => t.rosterId === 1)!
    const t2 = out.teams.find((t) => t.rosterId === 2)!
    // Team 1's week is over: exactly what it scored, every time.
    expect(t1.weekly[0]).toBeCloseTo(22.2, 1)
    expect(t1.weeklySd[0]).toBe(0)
    // Team 2 still has its game to play.
    expect(t2.weeklySd[0]).toBeGreaterThan(1)
  })
})

describe('polling and labels', () => {
  const now = Date.UTC(2026, 10, 30, 1, 0)
  it('polls every half minute with a game on', () => {
    expect(nextPoll(live, now)).toBe(30_000)
  })
  it('wakes at the next kickoff when nothing is on, and idles otherwise', () => {
    const quiet = buildLive('2026', WEEK, [game('TB', 'CAR', 'pre', 1, { kickoff: now + 90_000 }), game('BUF', 'KC', 'final', 0)], [])
    expect(nextPoll(quiet, now)).toBe(110_000)
    const far = buildLive('2026', WEEK, [game('TB', 'CAR', 'pre', 1, { kickoff: now + 24 * 3600_000 })], [])
    expect(nextPoll(far, now)).toBe(300_000)
    expect(nextPoll(buildLive('2026', WEEK, [game('BUF', 'KC', 'final', 0)], []), now)).toBe(300_000)
  })
  it('labels a game by where it stands', () => {
    expect(gameLabel(GAMES[0])).toBe('Final')
    expect(gameLabel(GAMES[1])).toBe('Half')
    expect(gameLabel(game('A', 'B', 'live', 0.4, { period: 3, clock: '8:12' }))).toBe('Q3\u00a08:12')
    expect(gameLabel(game('A', 'B', 'live', 0.02, { period: 5, clock: '4:30' }))).toBe('OT\u00a04:30')
  })
})
