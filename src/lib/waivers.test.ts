import { describe, expect, it } from 'vitest'
import { claimBy } from './waivers'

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
