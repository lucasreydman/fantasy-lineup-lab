import { describe, expect, it } from 'vitest'
import type { Brackets } from './bracket'
import { seasonStatus } from './bracket'
import { lineOf } from './leagueCheck'
import { starterSlots } from './lineup'
import { buildLive, type GameState } from './live'
import { INACTIVES_MS, leagueNumbers, newsLate, sitsOut, teamNow, weekFinal } from './myTeam'
import { makeScorer, withLive } from './scoring'
import { pairRows } from './sleeper'
import type { BracketMatch, League, MatchupRow, Player, PlayerProjections, Team } from './types'

/** Ids carry the position: rb1, def2. Everyone plays for AAA, but the 9s for CCC. */
const posOf = (id: string) => id.replace(/\d+$/, '').toUpperCase()
const teamOf = (id: string) => (id.endsWith('9') ? 'CCC' : 'AAA')
const game = (home: string, away: string, state: GameState, kickoff = 1000) => ({
  home, away, kickoff, state, left: state === 'final' ? 0 : 1, period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0,
})
const match = (m: number, r: number, t1: number | null, t2: number | null, over: Partial<BracketMatch> = {}): BracketMatch => ({ m, r, t1, t2, w: null, l: null, ...over })
const final = (w1: number | null = null, w2: number | null = null) => match(3, 2, w1, w2, { p: 1, t1_from: { w: 1 }, t2_from: { w: 2 } })
const semis = (over: Partial<BracketMatch> = {}): Brackets => ({ winners: [match(1, 1, 1, 2, over), match(2, 1, 3, 4), final()], losers: [] })

interface Setup {
  points: Record<string, number>
  active: string[]
  reserve?: string[]
  week?: number
  /** Points in Week 17, where they aren't Week 16's. */
  later?: Record<string, number>
  states?: [GameState, GameState]
  brackets?: Brackets
  type?: number
  score?: [number, number]
  /** When CCC plays, and AAA. */
  kickoff?: number
  first?: number
  /** Leaves the second game off the scoreboard. */
  missing?: boolean
  slots?: string[]
  settings?: Record<string, unknown>
  at?: number
  injured?: Record<string, string>
  chopped?: number
  field?: number
  starters?: string[]
  /** When someone let a free agent go (ms). */
  dropped?: Record<string, number> | null
}

/** Roster 1's week in a four-team league: semifinals in Week 16, the final in Week 17. */
function run({ points, active, reserve = [], week = 16, later, states = ['final', 'final'], brackets = semis(), type = 0, score = [100, 90], missing, slots = ['RB', 'BN'], chopped, field, kickoff, injured = {}, settings = {}, at, first = 1000, starters, dropped = {} }: Setup) {
  const league = {
    league_id: 'L', season: '2026', roster_positions: slots, scoring_settings: { rush_yd: 0.1 },
    settings: { playoff_week_start: 16, playoff_teams: 4, type, reserve_slots: 1, ...settings },
  } as unknown as League
  const team = (rosterId: number, ids: string[], ir: string[] = []) =>
    ({ rosterId, name: `T${rosterId}`, ownerIds: [], active: ids, reserve: ir, taxi: [], starters: (rosterId === 1 && starters) || [ids[0]], record: { wins: 1, losses: 1, ties: 0, pf: 1 } }) as unknown as Team
  const teams = [team(1, active, reserve), team(2, ['rb21']), team(3, ['rb31']), team(4, ['rb41'])]
  const all = { rb21: 9, rb31: 9, rb41: 9, ...points }
  const players = new Map(Object.keys(all).map((id) => [id, { id, first: id, last: id, pos: posOf(id), positions: [posOf(id)], team: teamOf(id), injury: injured[id] ?? null } as unknown as Player]))
  const projections = new Map<string, PlayerProjections>(
    [...Object.entries(all), ['wr9', 0] as const].map(([id, pts]) => [
      id, Object.fromEntries([16, 17].map((w) => [w, { stats: { rush_yd: (w === 17 ? (later?.[id] ?? pts) : pts) * 10 }, opponent: teamOf(id) === 'CCC' ? 'DDD' : 'BBB', away: false }])),
    ]),
  )
  const games = [game('AAA', 'BBB', states[0], first), game('CCC', 'DDD', states[1], kickoff)]
  const live = buildLive('2026', week, missing ? games.slice(0, 1) : games, [])
  const scorer = withLive(makeScorer(projections, league.scoring_settings), live, players, league.scoring_settings)
  const rosWeeks = [16, 17].filter((w) => w >= week)
  const ctx = { league, teams, players, currentWeek: week, rosWeeks, slots: starterSlots(slots), bestBall: settings.best_ball === 1, board: { projections, scorer } }
  const status = seasonStatus(1, brackets, league.settings, week)
  const rows = teams.map((t, i) => ({ roster_id: t.rosterId, matchup_id: i < 2 ? 1 : 2, points: score[i] ?? 80 })) as unknown as MatchupRow[]
  const now = teamNow({
    ...ctx, team: teams[0], leagueView: leagueNumbers({ ...ctx, rankWeeks: rosWeeks, live }), pairings: pairRows(rows),
    week: { rows, roundWeeks: [week], earlier: new Map(), factorOf: () => 1 }, dropped: dropped && new Map(Object.entries(dropped)),
    brackets, status, seeds: null, noGame: sitsOut(status), live, chopped, field, at,
  })
  return { ...now, line: lineOf(now.todo, now.weighted), final: weekFinal(live, week, projections) }
}

describe('once the week is final', () => {
  const points = { rb1: 10, rb2: 2, rb5: 15 }
  const active = ['rb1', 'rb2']

  it("plans next week's pickup, with nothing left to lock", () => {
    const { todo, line, liveWeeks } = run({ points, active })
    expect(todo).toMatchObject({ forWeek: 17, add: { id: 'rb5', drops: ['rb2'], net: 5 }, addBy: null, after: null, noLineup: false })
    expect(liveWeeks).toEqual([17])
    expect(line).toMatchObject({ first: ['Add', { id: 'rb5' }, ',', 'drop', { id: 'rb2' }], gain: 5, lock: null, forWeek: 17 })
  })

  it('activates a healthy player now, not after the games, and leaves the finished week alone', () => {
    const { todo, lineup, roster, laterRoster } = run({ points: { rb1: 10, rb2: 2, rb3: 14 }, active, reserve: ['rb3'] })
    expect(todo.moves).toMatchObject([{ by: null, step: { in: 'rb3', out: 'rb2', to: 'cut' } }])
    expect(todo.after).toBeNull()
    expect(roster).toEqual(active)
    expect(lineup.slots[0].playerId).toBe('rb1')
    expect([...laterRoster].sort()).toEqual(['rb1', 'rb3'])
  })

  it('gives a beaten team no moves, by the score until the result is posted', () => {
    expect(run({ points, active, score: [90, 100] }).todo).toMatchObject({ forWeek: null, add: null, moves: [] })
    // Posted, the bracket has the last word.
    expect(run({ points, active, score: [90, 100], brackets: semis({ w: 1, l: 2 }) }).todo.add?.id).toBe('rb5')
    expect(run({ points, active, brackets: semis({ w: 2, l: 1 }) }).todo).toMatchObject({ forWeek: null, add: null })
  })

  it('plans the game a beaten or consolation team still has next week, and warns what a cut for it costs', () => {
    // A game for third place, and a consolation bracket whose lower score goes through to its last game.
    const place = (over: Partial<BracketMatch> = {}): Brackets => {
      const b = semis(over)
      return { ...b, winners: [...b.winners, match(4, 2, null, null, { p: 3, t1_from: { l: 1 }, t2_from: { l: 2 } })] }
    }
    const lost = { points, active, score: [90, 100] as [number, number] }
    for (const brackets of [place(), place({ w: 2, l: 1 })])
      expect(run({ ...lost, brackets })).toMatchObject({ todo: { forWeek: 17, add: { id: 'rb5', net: 5 } }, liveWeeks: [17], weighted: false })
    expect(run({ ...lost, brackets: place(), type: 2 })).toMatchObject({ lastGame: 'placement', todo: { add: null } })
    // The winner plays for the title, so no warning.
    expect(run({ points, active, brackets: place(), type: 2 })).toMatchObject({ lastGame: null, todo: { add: { id: 'rb5' } } })
    const losers: Brackets = { winners: [match(1, 1, 3, 4), match(2, 2, null, 4, { p: 1, t1_from: { w: 1 } })], losers: [match(1, 1, 1, 2), match(2, 2, null, 5, { p: 1, t1_from: { w: 1 } })] }
    expect(run({ ...lost, brackets: losers, type: 2 })).toMatchObject({ lastGame: 'consolation', liveWeeks: [17] })
    expect(run({ points, active, brackets: losers }).liveWeeks).toEqual([])
  })

  it('helps a team with this week off get ready for the game it has next week', () => {
    // Out in Week 15, straight into the game for third place.
    const brackets: Brackets = { winners: [match(1, 1, 3, 4), final(), match(4, 2, 1, null, { p: 3, t2_from: { l: 1 } })], losers: [] }
    const off = (over: Partial<Setup> = {}) => run({ points, active, brackets, states: ['pre', 'pre'], ...over })
    expect(off()).toMatchObject({ liveWeeks: [17], weighted: false, todo: { forWeek: null, add: { id: 'rb5', drops: ['rb2'], net: 5 }, moves: [] } })
    // Where he'd be lost for good, a cut for that game stays out of the list.
    expect(off({ type: 2 })).toMatchObject({ lastGame: 'placement', todo: { add: null } })
    // Nothing set for later: no help needed.
    expect(off({ brackets: { ...brackets, winners: brackets.winners.slice(0, 2) } }).liveWeeks).toEqual([])
  })

  it('gives the team just chopped no moves, and the ones still in theirs', () => {
    expect(run({ points, active, chopped: 1 }).todo).toMatchObject({ forWeek: null, add: null, moves: [] })
    expect(run({ points, active, chopped: 0 }).todo.add?.id).toBe('rb5')
    // Not before the week is over, however bad it looks.
    expect(run({ points, active, chopped: 1, states: ['final', 'live'] }).liveWeeks).toContain(17)
  })

  it('has nothing to plan for the winner of a chopped league', () => {
    expect(run({ points, active, chopped: 0, field: 2 }).todo).toMatchObject({ forWeek: null, add: null, moves: [] })
    expect(run({ points, active, chopped: 0, field: 3 }).todo.add?.id).toBe('rb5')
    // Before the last two have played, only this week counts.
    expect(run({ points, active, chopped: 0.5, field: 2, states: ['pre', 'pre'] }).liveWeeks).toEqual([16])
  })

  it('waits for every game: one live, still to come or missing from the scoreboard', () => {
    for (const over of [{ states: ['final', 'live'] }, { states: ['final', 'pre'] }, { missing: true }] as Partial<Setup>[]) {
      const { todo, final } = run({ points, active, ...over })
      expect(final).toBe(false)
      expect(todo).toMatchObject({ forWeek: null, add: null })
    }
  })

  it('leaves the finished week out of the rest of the season', () => {
    expect(run({ points, active, later: { rb1: 4 } })).toMatchObject({ rosAvg: 4, rosRank: 4 })
    expect(run({ points, active, later: { rb1: 4 }, states: ['pre', 'pre'] })).toMatchObject({ rosAvg: 7, rosRank: 4 })
    // The last week is all there is: final, with nobody scoring.
    expect(run({ points, active, week: 17 }).rosAvg).toBe(0)
  })

  it("has nothing to plan after the league's last week", () => {
    const brackets = semis({ w: 1, l: 2 })
    brackets.winners[2] = final(1, 3)
    expect(run({ points, active, brackets, week: 17 }).todo).toMatchObject({ forWeek: null, add: null, moves: [] })
  })
})

describe('the pickup in the list', () => {
  it('has to be made before the starter he replaces kicks off', () => {
    // rb9 plays later than rb1, who starts now.
    const { todo, line } = run({ points: { rb1: 10, rb29: 2, rb9: 15 }, active: ['rb1', 'rb29'], states: ['pre', 'pre'], kickoff: 5000 })
    expect(todo).toMatchObject({ add: { id: 'rb9', drops: ['rb29'] }, addBy: 1000 })
    expect(line.lock).toBe(1000)
  })

  it('knows when the news on a cut comes after it has to be made', () => {
    // rb9, the cut, plays after rb5, who has to be added by his own game.
    const { pickups } = run({ points: { rb1: 10, rb9: 2, rb5: 15 }, active: ['rb1', 'rb9'], states: ['pre', 'pre'], kickoff: 5000 })
    expect(pickups[0]).toMatchObject({ id: 'rb5', drops: ['rb9'], by: 1000 })
    expect([newsLate(1000 + INACTIVES_MS + 1, 1000), newsLate(1000 + INACTIVES_MS, 1000)]).toEqual([true, false])
    // Nothing to lock, or no kickoff known: there's time.
    expect([newsLate(5000, null), newsLate(null, 1000)]).toEqual([false, false])
  })

  it('has his start as a line of its own, and nobody told to start a player he replaces', () => {
    const { todo, line, lineup, shown } = run({ points: { rb1: 5, rb2: 8, rb3: 1, rb5: 15 }, active: ['rb1', 'rb2', 'rb3'], states: ['pre', 'pre'], slots: ['RB', 'BN', 'BN'] })
    expect(todo).toMatchObject({ add: { id: 'rb5', drops: ['rb3'] }, addAt: 0, joined: true, moves: [{ swap: { slot: 'RB', in: 'rb5', out: 'rb1' } }] })
    expect(todo.moves).toHaveLength(1)
    // Set for 5, the bench could make it 8 and he makes it 15: 7 of it is the pickup's, the other 3 the swaps'.
    expect(todo).toMatchObject({ addRest: 3, gain: 3 })
    expect(line).toMatchObject({ first: ['Add', { id: 'rb5' }, ',', 'drop', { id: 'rb3' }], count: 2, gain: todo.add!.net + 3 })
    // The projection and the lineup below stay today's roster's.
    expect([lineup.total, shown[0].playerId]).toEqual([8, 'rb2'])
  })

  it('says who he starts over where there is no lineup to set', () => {
    const bye: Brackets = { winners: [match(1, 1, 3, 4), match(2, 2, 1, null, { p: 1, t2_from: { w: 1 } })], losers: [] }
    expect(run({ points: { rb1: 5, rb2: 1, rb5: 15 }, active: ['rb1', 'rb2'], states: ['pre', 'pre'], brackets: bye }).todo).toMatchObject({ add: { id: 'rb5' }, joined: false, moves: [] })
  })
})

describe('a better kicker on waivers', () => {
  const offer = (pts: number) => run({
    states: ['pre', 'pre'], slots: ['RB', 'K', 'BN'], starters: ['rb1', 'k1'], active: ['rb1', 'k1'],
    points: { rb1: 9, k1: 5, k2: pts }, later: { k1: 5, k2: 5 },
  })

  it('goes on the list from three projected points up, while the points shown stay the measured share', () => {
    const { todo } = offer(8.2)
    expect(todo.add).toMatchObject({ id: 'k2', drops: ['k1'] })
    expect(todo.add!.net).toBeCloseTo(3.2 * 0.63, 1)
  })

  it('stays off the list under three, but not off the page', () => {
    const { todo, pickups } = offer(7.9)
    expect(todo.add).toBeNull()
    expect(pickups.map((p) => p.id)).toContain('k2')
  })
})

describe('a third tight end who beats the flex', () => {
  // Dropped Thursday night, he clears Saturday at 6:01 pm Eastern. Everyone plays Sunday at 1.
  const thu = Date.parse('2027-01-01T00:01:00Z')
  const clear = Date.parse('2027-01-02T23:01:00Z')
  const sun = Date.parse('2027-01-03T18:00:00Z')
  const week: Setup = {
    week: 17, brackets: { winners: [match(1, 1, 1, 2, { w: 1, l: 2 }), match(2, 1, 3, 4, { w: 3, l: 4 }), final(1, 3)], losers: [] },
    states: ['pre', 'pre'], first: sun, kickoff: sun, at: Date.parse('2027-01-02T02:00:00Z'),
    slots: ['TE', 'FLEX', 'BN', 'BN'], starters: ['te1', 'rb1'], active: ['te1', 'rb1', 'te2', 'rb2'],
    points: { te1: 14, rb1: 10.6, te2: 8, rb2: 7.6, te5: 11.7 }, dropped: { te5: thu },
  }

  it('is claimed before he clears, for whoever on the bench is worth least', () => {
    const { todo, line } = run(week)
    expect(todo).toMatchObject({ add: { id: 'te5', drops: ['rb2'], net: 1.1 }, claim: true, addBy: clear, moves: [{ swap: { slot: 'FLEX', in: 'te5', out: 'rb1' } }] })
    expect(line).toMatchObject({ first: ['Claim', { id: 'te5' }, ',', 'drop', { id: 'rb2' }], lock: clear, claim: true })
  })

  it('is just added once he has cleared, and no use when he clears after his kickoff', () => {
    expect(run({ ...week, dropped: { te5: thu - 2 * 86_400_000 } }).todo).toMatchObject({ add: { id: 'te5' }, claim: false, addBy: sun })
    const late = run({ ...week, dropped: { te5: thu + 86_400_000 } })
    expect([late.todo.add, late.pickups]).toEqual([null, []])
  })

  it('never costs someone who locks before he clears, or has locked already', () => {
    const sat = clear - 3_600_000
    const early = { ...week, active: ['te1', 'rb1', 'te2', 'rb9'], points: { te1: 14, rb1: 10.6, te2: 8, rb9: 2, te5: 11.7 }, kickoff: sat }
    expect(run(early).todo.add).toMatchObject({ id: 'te5', drops: ['te2'] })
    expect(run({ ...early, dropped: {}, states: ['pre', 'final'] }).todo.add).toMatchObject({ id: 'te5', drops: ['te2'] })
  })

  it('carries all its points on its own line when the bench could hardly have done better than the one he replaces', () => {
    // Set with rb3, a hair behind rb1: 1.1 of his 1.2 is the pickup's, and the rest is a toss-up.
    const close = (rb3: number) => run({ ...week, slots: [...week.slots!, 'BN'], starters: ['te1', 'rb3'], active: [...week.active, 'rb3'], points: { ...week.points, rb3 } })
    const { todo, line } = close(10.5)
    expect(todo).toMatchObject({ add: { id: 'te5', net: 1.1 }, addRest: 0, gain: 0, moves: [{ swap: { in: 'te5', out: 'rb3' } }] })
    expect(line.gain).toBe(1.1)
    // A point or more left on the bench is a move of its own, and still shown.
    expect(close(9.6).todo).toMatchObject({ addRest: 1, gain: 1 })
  })

  it('stays out of the list while nobody knows who was dropped, and the lineup is still called', () => {
    const { todo, line } = run({ ...week, points: { ...week.points, rb2: 12, te5: 14 }, dropped: null })
    expect(todo).toMatchObject({ add: null, unread: true, claim: false, moves: [{ swap: { in: 'rb2', out: 'rb1' } }] })
    expect(line).toMatchObject({ first: ['Start', { id: 'rb2' }, 'over', { id: 'rb1' }], unread: true })
    // With no pickup worth a move there's nothing to find out.
    expect(run({ ...week, points: { ...week.points, te5: 11 }, dropped: null }).todo.unread).toBe(false)
    expect(run(week).todo.unread).toBe(false)
  })

  it('is no use once his own game is over, in best ball too', () => {
    const over = { ...week, dropped: {}, points: { ...week.points, te9: 20 }, states: ['pre', 'final'] as [GameState, GameState], settings: { best_ball: 1 } }
    expect(run(over).pickups.map((p) => p.id)).toEqual(['te5'])
  })

  it('takes a tight end’s place where the league itself has a limit', () => {
    const { todo } = run({ ...week, settings: { position_limit_te: 2 } })
    expect(todo.add).toMatchObject({ id: 'te5', drops: ['te2'], full: true })
  })
})

describe('a lineup too close to call', () => {
  const week = { states: ['pre', 'pre'] as [GameState, GameState] }

  it('is left alone under a point in all: a toss-up, not a move, and not in the league list', () => {
    const { todo, line } = run({ ...week, points: { rb1: 5, rb2: 5.9 }, active: ['rb1', 'rb2'] })
    expect(todo).toMatchObject({ moves: [], gain: 0, close: [{ in: 'rb2', out: 'rb1', gain: 0.9 }] })
    expect(line).toMatchObject({ first: null, count: 0, gain: 0, lock: null })
  })

  it('is a move from a point up, however small each swap is', () => {
    expect(run({ ...week, points: { rb1: 5, rb2: 6 }, active: ['rb1', 'rb2'] }).todo).toMatchObject({ moves: [{ swap: { in: 'rb2', gain: 1 } }], close: [] })
    const two = run({ ...week, slots: ['RB', 'WR', 'BN', 'BN'], starters: ['rb1', 'wr1'], points: { rb1: 5, rb2: 5.6, wr1: 5, wr2: 5.6 }, active: ['rb1', 'rb2', 'wr1', 'wr2'] })
    expect(two.todo.moves).toHaveLength(2)
    expect(two.todo.close).toEqual([])
  })

  it('is always a move with a spot empty, or a starter who can’t play', () => {
    const empty = run({ ...week, slots: ['RB', 'RB', 'BN'], starters: ['rb1', '0'], points: { rb1: 5, rb2: 0.4 }, active: ['rb1', 'rb2'] })
    expect(empty.todo).toMatchObject({ moves: [{ swap: { in: 'rb2', out: null } }], close: [] })
    const out = run({ ...week, points: { rb1: 0, rb2: 0.4 }, active: ['rb1', 'rb2'] })
    expect(out.todo).toMatchObject({ moves: [{ swap: { in: 'rb2', out: 'rb1' } }], close: [] })
    expect(out.line.count).toBe(1)
  })

  it('leaves the pickup and his start on the list', () => {
    const { todo } = run({ ...week, slots: ['RB', 'WR', 'BN', 'BN'], starters: ['rb1', 'wr1'], points: { rb1: 5, rb3: 1, wr1: 5, wr2: 5.6, rb5: 15 }, active: ['rb1', 'rb3', 'wr1', 'wr2'] })
    expect(todo).toMatchObject({ add: { id: 'rb5' }, moves: [{ swap: { in: 'rb5', out: 'rb1' } }], close: [{ in: 'wr2', out: 'wr1' }], gain: 0 })
  })
})

describe('where every pickup is a claim', () => {
  // Runs at 1 am Pacific. AAA plays Saturday at 4:30 pm Eastern, CCC Sunday at 1 pm.
  const [sat, sun] = ['2026-12-26T21:30:00Z', '2026-12-27T18:00:00Z'].map((t) => Date.parse(t))
  const run1am = (day: number) => Date.parse(`2026-12-${day}T09:00:00Z`)
  const settings = { daily_waivers: 1, daily_waivers_days: 5461, daily_waivers_hour: 1 }
  const week: Setup = { points: { rb1: 10, rb2: 2, rb5: 15, rb9: 14 }, active: ['rb1', 'rb2'], states: ['pre', 'pre'], first: sat, kickoff: sun, settings }

  it('has him claimed by the last run before the deadline', () => {
    const { todo, line } = run({ ...week, at: run1am(25) + 1 })
    expect(todo).toMatchObject({ add: { id: 'rb5' }, claim: true, addBy: run1am(26), addAt: 0, moves: [{ by: sat, swap: { in: 'rb5' } }] })
    expect(line).toMatchObject({ first: ['Claim', { id: 'rb5' }, ',', 'drop', { id: 'rb2' }], lock: run1am(26), claim: true })
  })

  it('passes over one with no run left, and one whose cut or place locks too soon', () => {
    // After Saturday's run nobody can start over rb1 or be cut before his game; rb5 still helps next week, but his cut locks today.
    const late = run({ ...week, at: run1am(26) + 1 })
    expect(late.todo).toMatchObject({ add: null, claim: false, addBy: null, moves: [] })
    expect(late.pickups.every((x) => x.weeks.every((w) => w.week === 17))).toBe(true)
    // With a spot open and an empty chair, Sunday's back is the one to claim.
    const open = run({ ...week, active: ['rb2'], points: { rb2: 0, rb5: 15, rb9: 14 }, slots: ['RB', 'BN', 'BN'], later: { rb2: 20 }, at: run1am(26) + 1 })
    expect(open.todo.add?.id).not.toBe('rb5')
  })

  it('makes room on IR by that game, and claims him by the run after it', () => {
    // rb2 is hurt and plays Saturday; Sunday's back can still be claimed after Saturday's run, into the spot rb2 leaves.
    const { todo, line } = run({ ...week, active: ['rb19', 'rb2'], points: { rb19: 3, rb2: 0, rb9: 14 }, injured: { rb2: 'Out' }, settings: { ...settings, reserve_allow_out: 1 }, at: run1am(26) + 1 })
    expect(todo).toMatchObject({ add: { id: 'rb9', toIr: ['rb2'], drops: [] }, claim: true, addBy: run1am(27), roomBy: sat })
    expect(line).toMatchObject({ lock: sat, claim: false })
  })

  it('changes nothing in a league with other settings', () => {
    for (const other of [{}, { ...settings, daily_waivers_days: 14679 }])
      expect(run({ ...week, settings: other, at: run1am(26) + 1 }).todo).toMatchObject({ add: { id: 'rb5' }, claim: false, addBy: sat })
  })
})

describe('a player too healthy for the IR slot he is in', () => {
  const base: Setup = { points: { rb1: 10, rb2: 9, rb3: 2 }, active: ['rb1', 'rb2'], reserve: ['rb3'], states: ['pre', 'pre'], slots: ['RB', 'BN'] }

  it('is named when nothing on the list moves him', () => {
    const { todo, ir } = run(base)
    expect(todo).toMatchObject({ add: null, moves: [] })
    expect(ir.blocking).toEqual(['rb3'])
    expect(run({ ...base, injured: { rb3: 'IR' } }).ir.blocking).toEqual([])
  })

  it('goes first when there is a pickup, and is named no more', () => {
    const { todo, ir } = run({ ...base, points: { ...base.points, rb5: 15 } })
    expect(todo).toMatchObject({ add: { id: 'rb5' }, addAt: 1, moves: [{ step: { out: 'rb3', fromIr: true } }, { swap: { in: 'rb5' } }] })
    expect(ir.blocking).toEqual([])
  })
})

describe('cuts a dynasty or keeper team makes for one game', () => {
  const points = { rb1: 10, rb2: 2, rb5: 15 }
  const base: Setup = { points, active: ['rb1', 'rb2'], states: ['pre', 'pre'] }
  // Beaten in the semifinal, with a game for third place in Week 17.
  const place: Brackets = { winners: [match(1, 1, 2, 1, { w: 2, l: 1 }), match(2, 1, 3, 4, { w: 3, l: 4 }), final(2, 3), match(4, 2, 1, 4, { p: 3 })], losers: [] }
  const title: Brackets = { winners: [match(1, 1, 1, 2, { w: 1, l: 2 }), match(2, 1, 3, 4, { w: 3, l: 4 }), final(1, 3)], losers: [] }

  it("keeps the pickup out of the list when the team can't win the title, but not off the page", () => {
    for (const type of [1, 2]) {
      const now = run({ ...base, week: 17, brackets: place, type })
      expect(now.todo.add).toBeNull()
      expect(now.line.first).toBeNull()
      expect(now.pickups[0]).toMatchObject({ id: 'rb5', drops: ['rb2'] })
      expect(now).toMatchObject({ lastGame: 'placement' })
      expect(now.forGood('rb2')).toBe(true)
    }
  })

  it('makes it in a title game, and in a league that starts over', () => {
    const chasing = run({ ...base, week: 17, brackets: title, type: 2 })
    expect(chasing.todo.add?.id).toBe('rb5')
    expect(chasing.forGood('rb2')).toBe(false)
    expect(run({ ...base, week: 17, brackets: place }).todo.add?.id).toBe('rb5')
  })

  it('still swaps a kicker or defense, though a bigger pickup is held back', () => {
    const { todo, pickups } = run({
      points: { rb1: 10, rb2: 2, def1: 4, rb5: 15, def5: 8 }, active: ['rb1', 'rb2', 'def1'],
      states: ['pre', 'pre'], week: 17, brackets: place, type: 1, slots: ['RB', 'DEF', 'BN'],
    })
    expect(pickups[0].id).toBe('rb5')
    expect(todo.add).toMatchObject({ id: 'def5', drops: ['def1'] })
  })
})
