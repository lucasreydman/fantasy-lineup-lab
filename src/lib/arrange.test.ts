import { describe, expect, it } from 'vitest'
import { arranged, moved, reordered, togglePin, UNARRANGED } from './arrange'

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
