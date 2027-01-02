import { describe, expect, it } from 'vitest'
import { checkDesk, lineOf, withDrops, type CheckMessage, type CheckReply, type LeagueCheck, type LeagueChop, type LeagueScore } from './leagueCheck'
import { buildLive } from './live'
import type { League, MatchupRow, Player, Team } from './types'

const none = { activations: [], toIr: [], drops: [] }
// `addAt` past the end: the pickup comes last.
const todo = { moves: [], after: null, add: null, addBy: null, claim: false, roomBy: null, addAt: 9, noLineup: false, addRest: 0, gain: 0, forWeek: null }
const swap = (over = {}) => ({ slot: 'WR', in: 'a', out: 'b', shifts: [], gain: 4, tossUp: false, by: 200, ...over })
const step = (over = {}) => ({ in: null, out: null, to: null, fromIr: false, ...over })
const add = { id: 'fa', net: 3, drops: ['cut'], toIr: ['hurt'] }

describe('a league in one line', () => {
  it('leads with the first move, and counts the rest', () => {
    const line = lineOf({ ...todo, gain: 6, moves: [{ by: 200, swap: swap() }, { by: 100, swap: swap({ in: 'c', out: null, gain: 2 }) }], add, addBy: 300 }, true)
    expect(line).toEqual({ first: ['Start', { id: 'a' }, 'over', { id: 'b' }], later: false, count: 3, gain: 6, expected: false, tossUp: false, lock: 100, claim: false, forWeek: null })
  })

  it('leads with a pickup that locks first', () => {
    const moves = [{ by: 200, swap: swap() }]
    expect(lineOf({ ...todo, gain: 4, moves, add, addBy: 100, addAt: 0 }, false)).toMatchObject({ first: ['Add', { id: 'fa' }, ',', 'move', { id: 'hurt' }, 'to IR', ',', 'drop', { id: 'cut' }], count: 2, gain: 4, lock: 100 })
    expect(lineOf({ ...todo, moves, add, addBy: 300, addAt: 1 }, false).first).toEqual(['Start', { id: 'a' }, 'over', { id: 'b' }])
  })

  it('gives a starter to wait on only when there is nothing to do now', () => {
    const plan = { id: 'q', slot: 'QB', backup: 'late', shifts: [], odds: 0.5, gain: 4, sitsNow: false, by: 50 }
    expect(lineOf({ ...todo, moves: [{ by: 50, plan }] }, false)).toMatchObject({ first: ['Keep', { id: 'q' }, "in; if he's out,", { id: 'late' }], count: 1, gain: 0, lock: 50 })
    expect(lineOf({ ...todo, moves: [{ by: 50, plan }, { by: 200, swap: swap() }] }, false)).toMatchObject({ first: ['Start', { id: 'a' }, 'over', { id: 'b' }], lock: 50 })
  })

  it('puts roster moves in words', () => {
    const first = (s: object) => lineOf({ ...todo, moves: [{ by: null, step: step(s) }] }, false).first
    expect(first({ in: 'a', out: 'b', to: 'cut' })).toEqual(['Activate', { id: 'a' }, ',', 'drop', { id: 'b' }])
    expect(first({ out: 'b', to: 'ir' })).toEqual(['Move', { id: 'b' }, 'to IR'])
    expect(first({ out: 'b', to: 'cut', fromIr: true })).toEqual(['Drop', { id: 'b' }, 'from IR'])
  })

  it("gives a pickup's own points only when it's all there is to do", () => {
    expect(lineOf({ ...todo, add, addBy: 300 }, true)).toMatchObject({
      first: ['Add', { id: 'fa' }, ',', 'move', { id: 'hurt' }, 'to IR', ',', 'drop', { id: 'cut' }], gain: 3, expected: true, lock: 300,
    })
    expect(lineOf({ ...todo, moves: [{ by: null, step: step({ in: 'a' }) }], add }, true)).toMatchObject({ gain: 0, expected: false })
  })

  it("counts the line that starts the pickup, and still gives the pickup's points", () => {
    const start = { by: 200, swap: swap({ in: 'fa', tossUp: true }) }
    expect(lineOf({ ...todo, moves: [start], add, addAt: 0 }, true)).toMatchObject({ first: ['Add', { id: 'fa' }, ',', 'move', { id: 'hurt' }, 'to IR', ',', 'drop', { id: 'cut' }], count: 2, gain: 3, expected: true, tossUp: false })
    expect(lineOf({ ...todo, gain: 4, moves: [start, { by: 300, swap: swap() }], add, addAt: 0 }, true)).toMatchObject({ count: 3, gain: 4, expected: false })
  })

  it("adds what the pickup's start is worth beyond him, which is no toss-up", () => {
    const start = { by: 200, swap: swap({ in: 'fa', gain: 9 }) }
    const close = { by: 300, swap: swap({ tossUp: true, gain: 0.5 }) }
    expect(lineOf({ ...todo, gain: 6, addRest: 6, moves: [start], add, addAt: 0 }, false)).toMatchObject({ gain: 9, tossUp: false })
    expect(lineOf({ ...todo, gain: 6.5, addRest: 6, moves: [start, close], add, addAt: 0 }, false)).toMatchObject({ gain: 6.5, tossUp: false })
    expect(lineOf({ ...todo, gain: 0.7, addRest: 0.2, moves: [start, close], add, addAt: 0 }, false)).toMatchObject({ gain: 0.7, tossUp: true })
  })

  it('says a toss-up is one only when every swap is', () => {
    const close = { by: null, swap: swap({ tossUp: true }) }
    expect(lineOf({ ...todo, moves: [close] }, false).tossUp).toBe(true)
    expect(lineOf({ ...todo, moves: [close, { by: null, swap: swap() }] }, false).tossUp).toBe(false)
  })

  it('has nothing to do, for now or at all, and an unset lineup is something', () => {
    expect(lineOf(todo, false)).toMatchObject({ first: null, later: false, count: 0 })
    expect(lineOf({ ...todo, after: none }, false).later).toBe(false)
    expect(lineOf({ ...todo, after: { ...none, drops: ['a'] } }, false)).toMatchObject({ first: null, later: true })
    expect(lineOf({ ...todo, noLineup: true, add }, false)).toMatchObject({ first: ['No lineup set in Sleeper yet'], count: 2 })
  })
})

describe('who was dropped', () => {
  const answer = (unread: boolean) => ({ line: { unread: unread || undefined }, score: null }) as unknown as LeagueCheck
  const dropped = new Map([['fa', 1]])

  it('is read only when a pickup is in play, and then the league is checked again with it', async () => {
    const asked: unknown[] = []
    let reads = 0
    const read = async () => (reads++, dropped)
    expect(await withDrops(async (d) => (asked.push(d), answer(false)), read)).toEqual(answer(false))
    expect([asked, reads]).toEqual([[null], 0])
    asked.length = 0
    expect(await withDrops(async (d) => (asked.push(d), answer(!d)), read)).toEqual(answer(false))
    expect([asked, reads]).toEqual([[null, dropped], 1])
  })

  it('leaves the lineup advice standing when it can’t be read', async () => {
    expect(await withDrops(async (d) => answer(!d), async () => null)).toEqual(answer(true))
  })
})

describe('the worker that checks leagues', () => {
  const kickoff = Date.now() + 3_600_000
  const player = (id: string) => ({ id, first: id, last: id, pos: 'RB', positions: ['RB'], team: 'AAA', injury: null }) as unknown as Player
  const ids = ['low', 'high', 'x', 'y']
  const points: Record<string, number> = { low: 5, high: 12, x: 8, y: 7 }
  const team = (rosterId: number, active: string[]) =>
    ({ rosterId, name: `T${rosterId}`, ownerIds: [], active, reserve: [], taxi: [], starters: [active[0]], record: { wins: 1, losses: 1, ties: 0, pf: 1 } }) as unknown as Team
  const league = {
    league_id: 'L', season: '2026', roster_positions: ['RB', 'BN'], scoring_settings: { rush_yd: 0.1 },
    settings: { playoff_week_start: 15, playoff_teams: 4 },
  } as unknown as League
  const feeds: CheckMessage[] = [
    { shared: { season: '2026', week: 5, players: new Map(ids.map((id) => [id, player(id)])), absences: { last: new Map(), teamWeeks: new Map() }, lazer: null } },
    {
      key: 'k',
      weeks: {
        projections: new Map(ids.map((id) => [id, Object.fromEntries([5, 6].map((w) => [w, { stats: { rush_yd: points[id] * 10 }, opponent: 'BBB', away: false }]))])),
        live: buildLive('2026', 5, [{ home: 'AAA', away: 'BBB', kickoff, state: 'pre', left: 1, period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0 }], []),
      },
    },
  ]
  const ask = (rosterId: number, over = {}): CheckMessage => ({
    id: rosterId, key: 'k',
    data: { league, teams: [team(1, ['low', 'high']), team(2, ['x', 'y'])], rosterId, rows: [], at: 0, brackets: null, earlier: new Map(), factors: new Map(), dropped: new Map(), ...over },
  })
  const row = (roster_id: number, starter: string, points = 0) =>
    ({ roster_id, matchup_id: 1, starters: [starter], players: [starter], players_points: { [starter]: points }, points }) as MatchupRow
  const run = (messages: CheckMessage[]) => {
    const out: CheckReply[] = []
    messages.forEach(checkDesk((r) => out.push(r)))
    return out
  }

  it("answers with each league's first move, its points and its lock", () => {
    const [mine, theirs] = run([...feeds, ask(1), ask(2)])
    expect(mine).toMatchObject({ id: 1, check: { line: { first: ['Start', { id: 'high' }, 'over', { id: 'low' }], count: 1, gain: 7, lock: kickoff } } })
    expect(theirs).toMatchObject({ id: 2, check: { line: { first: null, later: false } } })
  })

  it("works from the lineup set for the week, not the one Sleeper's roster still has", () => {
    // The roster still says `low` starts; the week's row has the swap already made.
    const [mine] = run([...feeds, ask(1, { rows: [row(1, 'high'), row(2, 'x')] })])
    expect(mine.check).toMatchObject({ line: { first: null, count: 0, gain: 0 }, score: { final: [12, 8] } })
    // A row with nobody set leaves the roster's.
    for (const starter of ['low', '0'])
      expect(run([...feeds, ask(1, { rows: [row(1, starter), row(2, 'x')] })])[0].check).toMatchObject({ line: { first: ['Start', { id: 'high' }, 'over', { id: 'low' }], gain: 7 }, score: { final: [5, 8] } })
  })

  it("gives this week's game from your side, with the lineups as set", () => {
    const rows = [row(2, 'x', 3), row(1, 'low', 4)]
    const [mine, theirs, none] = run([...feeds, ask(1, { rows, at: 99 }), ask(2, { rows }), ask(1)])
    expect(mine.check!.score).toMatchObject({ week: 5, now: [4, 3], final: [9, 11], over: false, twoWeeks: false, at: 99 })
    expect(theirs.check!.score!.now).toEqual([3, 4])
    const win = (r: CheckReply) => (r.check!.score as LeagueScore).win
    expect(win(mine)).toBeLessThan(0.5)
    expect(win(mine) + win(theirs)).toBeCloseTo(1)
    // On a bye, or with no schedule: no score rather than an empty one.
    expect(none.check!.score).toBeNull()
  })

  it("gives a chopped league's chance of the lowest score, a team put out this week included", () => {
    const chopped = { ...league, settings: { ...league.settings, type: 3 } } as unknown as League
    const rows = [row(1, 'low', 1), row(2, 'x', 2)]
    const [mine] = run([...feeds, ask(1, { league: chopped, rows, at: 99 })])
    expect(mine.check!.score).toMatchObject({ week: 5, now: 1, final: 6, of: 2, over: false, at: 99 })
    expect((mine.check!.score as LeagueChop).chance).toBeGreaterThan(0.5)
    const teams = [team(1, ['low']), { ...team(2, ['x']), eliminated: 5 }]
    expect(run([...feeds, ask(1, { league: chopped, rows, teams })])[0].check!.score).toMatchObject({ chance: 0, of: 2, over: true })
    // No scores to go on: nothing said rather than a guess.
    expect(run([...feeds, ask(1, { league: chopped })])[0].check!.score).toBeNull()
  })

  it('answers with no line, not an empty one, when it lacks something', () => {
    expect(run([ask(1)])).toEqual([{ id: 1, check: null }])
    expect(run([...feeds, ask(3)])).toEqual([{ id: 3, check: null }])
  })
})
