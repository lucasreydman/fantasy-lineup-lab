import { describe, expect, it } from 'vitest'
import type { PropLine, PropMarket } from '../../shared/market'
import type { Detail, Lazer } from './lazer'
import { bookText, ordinal, rankText, spreadText, statRows } from './lines'
import { makeScorer } from './scoring'
import type { Player } from './types'

const prop = (market: PropMarket, line: number | null, overProb: number | null, price?: number): PropLine => ({
  name: 'x', home: 'DAL', away: 'TB', market, line, overProb, price, books: 1, sources: ['underdog'],
})
const result = (stats: Record<string, number>, props: Partial<Record<PropMarket, PropLine>> = {}): Detail => ({
  points: 1, sleeper: 1, ifPlays: 1, healthy: 1, steps: [], stats, market: { props, team: 'DAL', game: null, rank: null },
})
const keys = (r: Detail, pos: string) => statRows(r, pos).map((x) => x.key)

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

it("shows the lines in Sleeper mode without touching Sleeper's number", () => {
  const p = { id: '1', first: 'A', last: 'B', pos: 'RB', positions: ['RB'], team: 'DAL' } as unknown as Player
  const players = new Map([['1', p]])
  const game = { home: 'DAL', away: 'TB', kickoff: 0, roof: null, sky: null, lines: { draftkings: { spread: -3, total: 50, homeTT: null, awayTT: null } } }
  const lazer = { week: { week: 5, games: [game], players: {} }, ros: { weeks: {} }, before: null } as unknown as Lazer
  const odds = { season: '2026', week: 5, kickoffs: new Map(), espnById: new Map(), propsById: new Map([['1', { rush_yds: prop('rush_yds', 90.5, 0.5) }]]) }
  const wk = { stats: { rush_yd: 50 }, opponent: 'TB', away: false }
  const s = makeScorer(new Map([['1', { 5: wk, 6: wk }]]), { rush_yd: 0.1 }, { lazer, players, odds, lab: false })
  expect(s.points('1', 5)).toBe(5)
  expect(s.detail('1', 5)).toBeNull()
  expect(statRows(s.card!('1', 5)!, 'RB')[0]).toMatchObject({ proj: 50, line: { line: 90.5 } })
  expect(s.card!('1', 5)!.market!.game).toMatchObject({ implied: 26.5 })
  expect(s.card!('1', 6)!.market).toBeUndefined()
})
