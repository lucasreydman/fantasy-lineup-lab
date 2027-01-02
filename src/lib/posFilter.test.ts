import { describe, expect, it } from 'vitest'
import { posFilters } from './posFilter'

const ALL = ['K', 'QB', 'TE', 'RB', 'DEF', 'WR']
const names = (slots: string[], there = ALL) => posFilters(slots, there).map((f) => f.v)
const takes = (slots: string[], v: string) => posFilters(slots, ALL).find((f) => f.v === v)?.takes

describe('the position filter', () => {
  it('has FLEX after the positions it takes, in a league that has one', () => {
    expect(names(['QB', 'RB', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN'])).toEqual(['ALL', 'QB', 'RB', 'WR', 'TE', 'FLEX', 'K', 'DEF'])
    expect(takes(['FLEX'], 'FLEX')).toEqual(['RB', 'WR', 'TE'])
    expect(names(['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'BN'])).not.toContain('FLEX')
  })

  it('has SFLEX only with a superflex spot, which alone is no FLEX', () => {
    expect(names(['QB', 'FLEX', 'SUPER_FLEX'])).toEqual(['ALL', 'QB', 'RB', 'WR', 'TE', 'FLEX', 'SFLEX', 'K', 'DEF'])
    expect(takes(['SUPER_FLEX'], 'SFLEX')).toEqual(['QB', 'RB', 'WR', 'TE'])
    expect(names(['QB', 'SUPER_FLEX'])).not.toContain('FLEX')
  })

  it("goes by the league's own flex spots", () => {
    expect(takes(['WRRB_FLEX'], 'FLEX')).toEqual(['RB', 'WR'])
    expect(takes(['REC_FLEX'], 'FLEX')).toEqual(['WR', 'TE'])
    expect(takes(['REC_FLEX', 'WRRB_FLEX'], 'FLEX')).toEqual(['RB', 'WR', 'TE'])
    expect(names(['IDP_FLEX'])).not.toContain('FLEX')
  })

  it('takes everyone under All, and only offers positions that are there', () => {
    expect(posFilters(['FLEX'], ALL)[0]).toMatchObject({ v: 'ALL', label: 'All', takes: null })
    expect(names(['FLEX'], ['RB', 'WR', 'LB'])).toEqual(['ALL', 'RB', 'WR', 'FLEX', 'LB'])
  })
})
