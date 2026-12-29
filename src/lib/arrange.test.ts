import { describe, expect, it } from 'vitest'
import { arranged, moved, reordered, togglePin, UNARRANGED, type SmartBy, type Standing, type Standings } from './arrange'
import { stage, tagDetails, tagOf, type SeasonStatus } from './bracket'
import type { BracketMatch } from './types'

const league = (league_id: string, season = '2026') => ({ league_id, season })
const all = [league('a'), league('b'), league('c'), league('old', '2025')]
const ids = (a = UNARRANGED, list = all) => arranged(list, a).map((l) => l.league_id).join(' ')

describe('arranging leagues', () => {
  it("leaves the app's order alone until you change it", () => expect(ids()).toBe('a b c old'))
  it('puts pinned leagues first, in the order they were pinned, whatever their season', () => {
    expect(ids(togglePin(togglePin(UNARRANGED, 'old'), 'c'))).toBe('old c a b')
  })
  it('puts a league back where it was when unpinned', () => {
    const a = reordered(UNARRANGED, 'order', ['c', 'b', 'a'])
    expect(ids(togglePin(togglePin(a, 'b'), 'b'))).toBe('c b a old')
  })
  it('keeps your order, with a new league last in its season', () => {
    expect(ids(reordered(UNARRANGED, 'order', ['c', 'a', 'b']), [league('new'), ...all])).toBe('c a b new old')
  })
  it('ignores a pinned league you have left', () => expect(ids({ pins: ['gone', 'b'], order: [] })).toBe('b a c old'))
  it('moves one up or down', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
  })
})

describe('smart order', () => {
  const at = (stage: number, record: number, seed: number, points = 100): Standing => ({ stage, record, seed, points })
  const order = (standings: Standings, smart: SmartBy, more: Partial<typeof UNARRANGED> = {}) =>
    arranged(Object.keys(standings).map((id) => league(id)), { ...UNARRANGED, ...more, smart }, standings).map((l) => l.league_id).join(' ')

  it('goes by record or seed, the other breaking ties, then points a week', () => {
    const s = { a: at(20, 0.5, 1), b: at(20, 0.7, 4), c: at(20, 0.7, 2), d: at(20, 0.5, 1, 120) }
    expect(order(s, 'record')).toBe('c b d a')
    expect(order(s, 'seed')).toBe('d a c b')
  })
  it('puts what you are playing for ahead of both, and pins ahead of that', () => {
    const s = { out: at(80, 0.9, 1), semi: at(4, 0.8, 1), final: at(2, 0.4, 6) }
    expect(order(s, 'record')).toBe('final semi out')
    expect(order(s, 'seed', { pins: ['out'], order: ['semi', 'final'] })).toBe('out final semi')
  })
  it('puts a league it knows nothing about last', () => {
    expect(arranged([league('new'), league('a')], { ...UNARRANGED, smart: 'seed' }, { a: at(90, 0, 12) }).map((l) => l.league_id)).toEqual(['a', 'new'])
  })
  it('ranks every way a season can stand', () => {
    const m = (x: Partial<BracketMatch>) => ({ t1: null, t2: null, w: null, l: null, ...x }) as BracketMatch
    const winners = [m({ r: 1, m: 1, t1: 4, t2: 5 }), m({ r: 2, m: 2, t1: 1 }), m({ r: 2, m: 3, t1: 2 }), m({ r: 3, m: 4, p: 1 }), m({ r: 3, m: 5, p: 3 })]
    const b = { winners, losers: [] }
    const settings = { playoff_week_start: 15, playoff_teams: 6 }
    const game = (round: number, label: string, title = true, bracket: 'winners' | 'losers' = 'winners'): SeasonStatus => ({ kind: 'game', bracket, title, label, round, opponent: null, match: 1 })
    const ways: [SeasonStatus, boolean][] = [
      [game(3, 'Championship'), true],
      [game(2, 'Semifinal'), true],
      [{ kind: 'bye', label: 'Semifinal', nextWeek: 16, opponent: null, feeder: null }, true],
      [game(1, 'Quarterfinal'), true],
      [{ kind: 'regular' }, true],
      [game(3, '3rd place game', false), false],
      [game(3, '5th place game', false), false],
      [{ kind: 'eliminated', label: '', next: '5th place game in Week 17' }, false],
      [game(3, 'Consolation', false, 'losers'), false],
      [{ kind: 'finished', place: 1 }, false],
      [{ kind: 'finished', place: 2 }, false],
      [{ kind: 'eliminated', label: '' }, false],
      [{ kind: 'missed' }, false],
    ]
    const got = ways.map(([s, alive]) => stage(s, alive, b, settings))
    expect(got).toEqual([...new Set(got)].sort((x, y) => x - y))
  })
  it('tags each league with your seed, then what you are playing for', () => {
    expect(tagOf({ kind: 'regular' }, true, 3, 6)).toMatchObject({ text: '#3 seed', tone: 'brand' })
    expect(tagOf({ kind: 'regular' }, true, 9, 6)).toMatchObject({ text: '#9 seed', tone: 'muted' })
    const final: SeasonStatus = { kind: 'game', bracket: 'winners', title: true, label: 'Championship', round: 3, opponent: 2, match: 4 }
    expect(tagOf(final, true, 3, 6)).toMatchObject({ icon: 'trophy', text: 'Championship', tone: 'up' })
    expect(tagOf(final, false, 3, 6)).toMatchObject({ icon: 'out' })
    expect(tagOf({ ...final, title: false, label: '3rd place game' }, false, 3, 6)).toMatchObject({ icon: 'medal', text: '3rd place game' })
  })
  it('says the rest beside it', () => {
    const say = (s: SeasonStatus) => tagDetails(s, '9-5', 3, 12, 154.44, (id) => `T${id}`).join(' · ')
    expect(say({ kind: 'regular' })).toBe('9-5 · 154.4 pts a week')
    expect(say({ kind: 'game', bracket: 'winners', title: true, label: 'Championship', round: 3, opponent: 2, match: 4 })).toBe('9-5 · #3 seed · vs T2')
    expect(say({ kind: 'eliminated', label: 'Out in the semifinal' })).toBe('9-5 · #3 seed · Out in the semifinal')
    expect(say({ kind: 'missed' })).toBe('9-5 · 3rd of 12')
  })
})
