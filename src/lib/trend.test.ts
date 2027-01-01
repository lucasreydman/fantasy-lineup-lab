import { describe, expect, it } from 'vitest'
import { gradeTrade, type HistoryCtx } from './history'
import { buildTrends, highLow, readOf, stretches, waiverMoves, type PlayerTrend, type TrendPoint, type Trends } from './trend'
import type { RawTrade } from './types'

const proj: Record<string, (number | null)[]> = {
  star: [20, 20, null, 20, 20, 20],
  riser: [8, 8, 14, 20, 20, 20],
  bench: [5, 5, 5, 5, 5, 5],
}
const ctx: HistoryCtx = {
  currentWeek: 5, endWeek: 6, seasonStart: null,
  projected: (id, w) => proj[id][w - 1],
  actual: (id, w) => proj[id][w - 1],
  replacement: () => 10,
  posOf: () => 'WR',
}
const weeks = [1, 2, 3, 4, 5]
const trends = buildTrends(Object.keys(proj), weeks, ctx, () => false)

describe('value trends', () => {
  it('values a player over the games he has left, a bye left out', () => {
    expect(trends.get('star')!.points.map((p) => p.value)).toEqual([50, 40, 30, 30, 20])
    expect(trends.get('star')!.points.map((p) => p.perGame)).toEqual([10, 10, 10, 10, 10])
  })

  it('agrees with what a trade that week is graded at', () => {
    const t = { transaction_id: 't', type: 'trade', status: 'complete', status_updated: 1, created: 1, leg: 4, roster_ids: [1, 2], adds: { riser: 1 }, drops: { riser: 2 } } as unknown as RawTrade
    expect(trends.get('riser')!.points[3].value).toBe(gradeTrade(t, ctx).sides[0].gets[0].thenValue)
  })

  it('ranks by week, and leaves out who was never worth anything', () => {
    expect(trends.get('star')!.points.map((p) => p.rank)).toEqual([1, 1, 1, 1, 1])
    expect(trends.get('riser')!.points.slice(0, 4).map((p) => p.rank)).toEqual([null, null, null, 2])
    expect(trends.has('bench')).toBe(false)
  })

  it('counts a hurt player at his odds from the current week on', () => {
    const hurt = buildTrends(['star'], weeks, { ...ctx, outlook: (_, w) => (w > 5 ? { plays: 0.5, points: 10 } : { plays: 1, points: 20 }) }, () => false)
    expect(hurt.get('star')!.points[4]).toMatchObject({ value: 15, perGame: 10 })
  })

  it('splits the season by who had him, unknown weeks apart from waivers', () => {
    const had = [1, 1, null, undefined, 2]
    expect(stretches(weeks, (w) => had[w - 1])).toEqual([
      { from: 1, to: 2, holder: 1 }, { from: 3, to: 3, holder: null }, { from: 4, to: 4, holder: undefined }, { from: 5, to: 5, holder: 2 },
    ])
  })

  it('adds cover for a hurt teammate as points, not as a multiple of his own line', () => {
    const backup: HistoryCtx = { ...ctx, currentWeek: 1, projected: (_, w) => (w < 4 ? 5 : 0.2), outlook: () => ({ plays: 1, points: 2.9 }) }
    expect(buildTrends(['b'], [1], backup, () => true).get('b')!.points[0].value).toBe(0)
  })
})

/** Value a game by week; 'out' for a missed week, 'bye' for a bye. */
const line = (...xs: (number | 'out' | 'bye')[]): PlayerTrend => {
  let was = 0
  return {
    id: 'p', pos: 'WR',
    points: xs.map((x, i): TrendPoint => {
      if (typeof x === 'number') was = x
      const on = typeof x === 'number'
      return { week: i + 1, value: was, perGame: was, rank: 1, rankGame: 1, scored: on ? 20 : null, projected: on, bye: x === 'bye', missed: x === 'out' }
    }),
  }
}

describe('a season in one line', () => {
  it('calls a move of two points over three games a trend, and holds on to it while it lasts', () => {
    expect(readOf(line(4, 4, 4, 7), true)).toEqual({ kind: 'rising', now: 7, from: 4, week: 1 })
    expect(readOf(line(4, 4, 4, 7, 5.5), true)).toMatchObject({ kind: 'rising', now: 5.5 })
    expect(readOf(line(9, 9, 9, 6), true)).toMatchObject({ kind: 'falling', now: 6, from: 9 })
    expect(readOf(line(4, 5, 4, 5), true)).toEqual({ kind: 'steady', now: 5 })
  })
  it('tells hurt from fading, and a bye from both', () => {
    expect(readOf(line(9, 9, 9, 9, 'out', 'out'), true)).toEqual({ kind: 'out', games: 1, before: 9 })
    expect(readOf(line(9, 9, 9, 9, 'bye'), true)).toMatchObject({ kind: 'steady' })
    expect(readOf(line(9, 9, 9, 9, 'out', 'out', 5), true)).toMatchObject({ kind: 'back', games: 2, week: 7, now: 5, before: 9 })
    expect(readOf(line(9, 9, 9, 9, 'out'), false)).toMatchObject({ kind: 'steady' })
  })
  it('says nothing too early, and says so of a player never worth a spot', () => {
    expect(readOf(line(4, 8), true)).toBeNull()
    expect(readOf(line(0, 0, 0.5, 0), true)).toEqual({ kind: 'never' })
  })
  it('finds a high and a low only when they are apart', () => {
    const e = highLow(line(12, 5, 8, 6, 5.5))!
    expect([e.high.week, e.low.week]).toEqual([3, 2])
    expect(highLow(line(5, 5, 5.5, 5, 5))).toBeNull()
  })
})

describe('pickups and drops', () => {
  const held = (rows: (number | null)[], start: boolean[]): Trends => ({
    players: new Map([['p', line(...rows.map(() => 5))]]), positions: new Set(['WR']), weeks: rows.map((_, i) => i + 1), live: false,
    held: new Map(rows.map((h, i) => [i + 1, { by: new Map(h === null ? [] : [['p', h]]), started: new Set(start[i] ? ['p'] : []) }])),
    replacement: () => 10,
  })
  const run = (rows: (number | null)[], start: boolean[], cuts = true) => waiverMoves(held(rows, start), (_, w) => rows[w - 1], cuts)
  it('counts only the games a manager started him in', () => {
    const r = run([1, null, 2, 2, 2], [true, false, true, false, true])
    expect(r.pickups).toEqual([{ id: 'p', rosterId: 2, week: 3, starts: 2, points: 40, above: 20 }])
    expect(r.drops).toEqual([{ id: 'p', rosterId: 1, week: 2, starts: 2, points: 40, above: 20 }])
  })
  it('lets off a team that got him straight back, and a chopped league', () => {
    expect(run([1, null, 1, 1], [true, true, true, true]).drops).toEqual([])
    expect(run([1, null, 2, 2], [true, true, true, true], false).drops).toEqual([])
  })
})
