import { describe, expect, it } from 'vitest'
import type { LiveGame } from '../../shared/live'
import { chopFor, chopLabel, lowestChances } from './chopped'
import { clocksFrom, liveWinChance, type LiveTotal } from './liveMatchup'
import { buildLive } from './live'
import { makeScorer, withLive } from './scoring'
import type { League, MatchupRow, Player, PlayerProjections, Team } from './types'

const t = (live: number, sd = 0): LiveTotal => ({ actual: 0, live, before: live, variance: sd * sd, yetToPlay: 0, share: 0 })
const sum = (list: number[]) => list.reduce((s, x) => s + x, 0)

describe('the chance of being the lowest score', () => {
  it('adds to 1, goes up as the projection goes down, and is the same every time', () => {
    const totals = [t(110, 25), t(95, 25), t(120, 20), t(100, 5)]
    const out = lowestChances(totals)
    expect(sum(out)).toBeCloseTo(1)
    expect(out[1]).toBeGreaterThan(out[0])
    expect(out[0]).toBeGreaterThan(out[2])
    expect(lowestChances(totals)).toEqual(out)
    lowestChances(Array.from({ length: 18 }, () => t(100, 25))).forEach((p) => expect(p).toBeCloseTo(1 / 18))
  })

  it("is the other side of a head-to-head game's win chance with two teams left", () => {
    for (const [a, b] of [[t(110, 25), t(95, 20)], [t(80), t(95, 20)]]) expect(lowestChances([a, b])[0]).toBeCloseTo(1 - liveWinChance(a, b), 2)
  })

  it('is a chance until everyone has played, then what became of the team', () => {
    expect([1, 0.5, 0].map((p) => chopLabel(p, false, 3))).toEqual(['>99%', '50%', '<1%'])
    expect(lowestChances([t(80), t(90), t(80)]).map((p) => chopLabel(p, true, 3))).toEqual(['Tied', 'Safe', 'Tied'])
    expect(lowestChances([t(80), t(90)]).map((p) => chopLabel(p, true, 3))).toEqual(['Out', 'Safe'])
    // The last two: nobody is left to play the winner.
    expect([1, 0].map((p) => chopLabel(p, true, 2))).toEqual(['Out', 'Won'])
  })

  it('is settled once everyone has played, and shared on a tie', () => {
    expect(lowestChances([t(90), t(80.02), t(80)])).toEqual([0, 0, 1])
    expect(lowestChances([t(80), t(90), t(80)])).toEqual([0.5, 0, 0.5])
    lowestChances([t(80), t(80), t(80)]).forEach((p) => expect(p).toBeCloseTo(1 / 3))
    // Finished low, with a rival who could still land lower but hardly will.
    const [done, playing] = lowestChances([t(80), t(120, 10)])
    expect(done).toBeGreaterThan(0.99)
    expect(playing).toBeGreaterThan(0)
  })
})

describe("a chopped league's week", () => {
  const WEEK = 9
  const ids = ['a', 'b', 'c', 'd']
  const proj: Record<string, number> = { a: 20, b: 10, c: 15, d: 5 }
  const players = new Map(ids.map((id) => [id, { id, pos: 'WR', positions: ['WR'], team: id.toUpperCase(), injury: null } as unknown as Player]))
  const projections = new Map(ids.map((id) => [id, { [WEEK]: { stats: { rec_yd: proj[id] * 10 }, opponent: 'X', away: false } }])) as unknown as Map<string, PlayerProjections>
  const scoring = { rec_yd: 0.1 }
  const league = { roster_positions: ['WR'], settings: { type: 3 }, scoring_settings: scoring } as unknown as League
  const team = (rosterId: number, id: string, eliminated?: number) =>
    ({ rosterId, name: id, active: [id], reserve: [], taxi: [], starters: [id], eliminated }) as unknown as Team
  // Team 4 went out last week.
  const teams = [team(1, 'a'), team(2, 'b'), team(3, 'c'), team(4, 'd', WEEK - 1)]
  const week = (state: LiveGame['state'], points: number[] = [0, 0, 0], league_ = teams) => {
    const games = ids.map((id) => ({ home: id.toUpperCase(), away: `${id}2`, kickoff: 0, state, left: state === 'final' ? 0 : state === 'live' ? 0.5 : 1, period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0 }))
    const live = buildLive('2026', WEEK, games, [])
    const rows = points.map((x, i) => ({ roster_id: i + 1, matchup_id: i + 1, starters: [ids[i]], players: [ids[i]], players_points: { [ids[i]]: x }, points: x })) as MatchupRow[]
    const scorer = withLive(makeScorer(projections, scoring), live, players, scoring)
    return chopFor(league_, { league, players, week: WEEK, board: { scorer, projections }, rows, games: clocksFrom(live), roundWeeks: [WEEK], earlier: new Map(), factorOf: () => 0 })
  }
  const order = (c: ReturnType<typeof week>) => c!.teams.map((x) => x.side.team.rosterId)

  it('lists the teams still in, lowest projected finish first', () => {
    const c = week('pre')
    expect(order(c)).toEqual([2, 3, 1])
    expect(c!.over).toBe(false)
    expect(c!.teams.map((x) => x.side.total.live)).toEqual([10, 15, 20])
    expect(sum(c!.teams.map((x) => x.chance))).toBeCloseTo(1)
  })

  it('follows the games to a certain answer', () => {
    // Half played, with nobody's in-game news counted.
    const mid = week('live', [2, 14, 8])
    expect(mid!.teams.map((x) => x.side.total.live)).toEqual([12, 15.5, 19])
    expect(order(mid)).toEqual([1, 3, 2])
    const end = week('final', [21, 14, 9])
    expect(end).toMatchObject({ over: true })
    expect(end!.teams.map((x) => [x.side.team.rosterId, x.chance])).toEqual([[3, 1], [2, 0], [1, 0]])
  })

  it('takes the team Sleeper put out this week, on a tie too, and not a survivor', () => {
    const c = week('final', [9, 14, 9], [team(1, 'a'), team(2, 'b'), team(3, 'c', WEEK), teams[3]])
    expect(c!.teams.map((x) => [x.side.team.rosterId, x.chance])).toEqual([[3, 1], [1, 0], [2, 0]])
    expect(c!.over).toBe(true)
  })

  it("has no answer without every team's line", () => {
    expect(week('pre', [])).toBeNull()
    expect(week('pre', [0, 0])).toBeNull()
  })
})
