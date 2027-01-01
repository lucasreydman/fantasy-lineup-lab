import { describe, expect, it } from 'vitest'
import { oddsReason, practiceDays } from './playOdds'
import type { Player, ThisWeek } from './types'

const player = (week: Partial<ThisWeek>, extra: Partial<Player> = {}) =>
  ({ id: '1', pos: 'RB', bodyPart: 'Ankle', injuryNotes: null, ...extra, week: { status: 'Questionable', fromReport: false, practice: null, cleared: false, plays: 0.2, ...week } }) as Player

describe('the words behind a chance to play', () => {
  it('lays his week out a day at a time, with what is still to come', () => {
    expect(practiceDays(player({ days: '-N', on: ['Wed', 'Thu', 'Fri'] }))).toEqual([{ day: 'Wed', mark: 'off' }, { day: 'Thu', mark: 'missed' }, { day: 'Fri', mark: 'ahead' }])
    expect(practiceDays(player({}))).toEqual([])
  })
  it('says who the odds are taken from', () => {
    expect(oddsReason(player({ days: 'NN' }))).toBe('20% of players who missed the first two practices have played.')
    expect(oddsReason(player({ days: 'NN', missed: true, plays: 0.03 }))).toBe('3% of players who missed the first two practices after missing the last game have played.')
    expect(oddsReason(player({ days: 'LNP', plays: 0.86 }))).toBe('86% of players who took at least some part in the latest practice have played.')
    expect(oddsReason(player({ official: true, practice: 'limited', kind: 'hamstring', plays: 0.69 }))).toBe('69% of questionable players with a hamstring injury who were limited on the last day have played.')
    expect(oddsReason(player({ plays: 0.73 }))).toContain('no practice report')
  })
})
