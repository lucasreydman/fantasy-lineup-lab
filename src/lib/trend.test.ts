import { describe, expect, it } from 'vitest'
import { gradeTrade, type HistoryCtx } from './history'
import { buildTrends, stretches } from './trend'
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
})
