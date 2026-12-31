import { describe, expect, it } from 'vitest'
import type { PropLine, PropMarket } from '../../shared/market'
import type { BlendResult } from './blend'
import { bookText, ordinal, rankText, spreadText, statRows } from './lines'

const prop = (market: PropMarket, line: number | null, overProb: number | null, price?: number): PropLine => ({
  name: 'x', home: 'DAL', away: 'TB', market, line, overProb, price, books: 1, sources: ['underdog'],
})
const result = (stats: Record<string, number>, props: Partial<Record<PropMarket, PropLine>> = {}): BlendResult => ({
  points: 1, sleeper: 1, ifPlays: 1, healthy: 1, contrib: {}, stats, market: { props, team: 'DAL', game: null, rank: null },
})
const keys = (r: BlendResult, pos: string) => statRows(r, pos).map((x) => x.key)

describe('statRows', () => {
  it('pairs each stat with its line, and adds rushing to receiving', () => {
    const rows = statRows(result({ rush_att: 15, rush_yd: 70, rec: 3, rec_yd: 25, rush_td: 0.5, rec_td: 0.1 }, { rush_rec_yds: prop('rush_rec_yds', 88.5, 0.5) }), 'RB')
    expect(rows.find((r) => r.key === 'both')).toMatchObject({ proj: 95, line: { line: 88.5 } })
    expect(rows.find((r) => r.key === 'atd')!.proj).toBeCloseTo(0.451, 3)
  })
  it("leaves out a receiver's odd carry unless a book prices it", () => {
    const stats = { rec: 5, rec_yd: 60, rush_yd: 1.2, rush_att: 0.2 }
    expect(keys(result(stats), 'WR')).toEqual(['rec', 'rec_yd'])
    expect(keys(result(stats, { rush_yds: prop('rush_yds', 2.5, 0.5) }), 'WR')).toContain('rush_yd')
  })
})

describe('bookText', () => {
  const text = (line: PropLine, chance = false) => bookText({ key: '', label: '', proj: 0, chance, line })
  it('names a lean only when the price has one', () => {
    expect(text(prop('pass_tds', 1.5, 0.6))).toEqual({ main: '1.5', note: '60% over' })
    expect(text(prop('pass_tds', 1.5, 0.4))).toEqual({ main: '1.5', note: '60% under' })
    expect(text(prop('rec', 4.5, 0.51))).toEqual({ main: '4.5', note: null })
  })
  it('gives a touchdown its chance, with the price when there is one', () => {
    expect(text(prop('atd', null, 0.56, -140), true)).toEqual({ main: '56%', note: '−140' })
    expect(text(prop('atd', null, 0.3, 210), true)).toEqual({ main: '30%', note: '+210' })
    expect(text(prop('atd', null, 0.3), true)).toEqual({ main: '30%', note: null })
  })
})

it('reads spreads and ranks', () => {
  expect([-3.5, 3, 0].map(spreadText)).toEqual(['−3.5', '+3', 'Even'])
  expect([1, 2, 27, 32].map((at) => rankText({ at, of: 32 }))).toEqual(['the highest', '2nd highest', '6th lowest', 'the lowest'])
  expect([1, 2, 3, 4, 11, 12, 13, 21, 32].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '32nd'])
})
