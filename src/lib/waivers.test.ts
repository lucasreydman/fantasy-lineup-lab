import { describe, expect, it } from 'vitest'
import type { EvalContext } from './trade'
import { claimBy, rankPickups } from './waivers'

describe('claimBy', () => {
  const daily = { daily_waivers: 1, daily_waivers_days: 5461, daily_waivers_hour: 1 }
  const et = (day: number, time: string, month = 12) => Date.parse(`2026-${month}-${String(day).padStart(2, '0')}T${time}:00${month === 10 ? '-04:00' : '-05:00'}`)
  const thu = et(24, '10:00')

  it('gives the last run before the deadline, at the league hour in Pacific time', () => {
    // 1 am Pacific is 4 am Eastern: Friday 2 pm, and Sunday 1 pm.
    expect(claimBy(daily, et(25, '14:00'), thu)).toBe(et(25, '04:00'))
    expect(claimBy(daily, et(27, '13:00'), thu)).toBe(et(27, '04:00'))
    // In summer time and after it.
    expect([claimBy(daily, et(25, '13:00', 10), 1), claimBy(daily, et(8, '13:00', 11), 1)]).toEqual([et(25, '04:00', 10), et(8, '04:00', 11)])
  })

  it('leaves the run its hour before kickoff, or goes back a day', () => {
    const noon = { ...daily, daily_waivers_hour: 9 }
    expect(claimBy(noon, et(27, '13:00'), thu)).toBe(et(27, '12:00'))
    expect(claimBy(noon, et(27, '12:30'), thu)).toBe(et(26, '12:00'))
    // Either side of the run itself.
    expect([claimBy(noon, et(27, '13:00'), et(27, '11:59')), claimBy(noon, et(27, '13:00'), et(27, '12:01'))]).toEqual([et(27, '12:00'), null])
  })

  it('says when none is left: tonight after the morning run, or before the week has one', () => {
    expect(claimBy(daily, et(24, '20:15'), thu)).toBeNull()
    expect(claimBy({ ...daily, daily_waivers_hour: 21 }, et(23, '20:00'), et(21, '12:00'))).toBeNull()
  })

  it('has no opinion on Monday games, other day patterns or missing settings', () => {
    expect(claimBy(daily, et(28, '20:15'), thu)).toBeUndefined()
    expect(claimBy(daily, null, thu)).toBeUndefined()
    for (const over of [{ daily_waivers: 0 }, { daily_waivers_days: 5460 }, { daily_waivers_days: undefined }, { daily_waivers_hour: undefined }, { daily_waivers_hour: 24 }])
      expect(claimBy({ ...daily, ...over }, et(27, '13:00'), thu)).toBeUndefined()
    expect(claimBy({}, et(27, '13:00'), thu)).toBeUndefined()
  })
})

describe('rankPickups', () => {
  const pos: Record<string, string> = { qb1: 'QB', qb2: 'QB', rb1: 'RB', wr1: 'WR', wr2: 'WR', wr3: 'WR', faQB: 'QB', faRB: 'RB', faWR: 'WR' }
  const pts: Record<string, number> = { qb1: 20, qb2: 15, rb1: 12, wr1: 14, wr2: 11, wr3: 9, faQB: 30, faRB: 6, faWR: 5 }
  const ctx: EvalContext = {
    slots: ['QB', 'RB', 'RB', 'WR', 'WR', 'FLEX'],
    limit: 9,
    weeks: [5],
    points: (id) => pts[id] ?? 0,
    positionsOf: (id) => [pos[id]],
  }
  const roster = ['qb1', 'qb2', 'rb1', 'wr1', 'wr2', 'wr3']

  it('never suggests a third QB, even one who would outscore the starter', () => {
    // faQB (30) would beat qb1 (20), but two QBs is the cap in a one-QB league
    const out = rankPickups(roster, ['faQB', 'faRB', 'faWR'], ctx, (id) => pos[id])
    expect(out.map((p) => [p.id, p.gain])).toEqual([['faRB', 6], ['faWR', 0]])
  })

  it('does suggest a backup QB when there is only one', () => {
    const out = rankPickups(['qb1', 'rb1', 'wr1', 'wr2', 'wr3'], ['faQB'], ctx, (id) => pos[id])
    expect(out.map((p) => p.id)).toEqual(['faQB'])
  })
})
