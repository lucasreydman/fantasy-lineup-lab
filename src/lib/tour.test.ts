import { describe, expect, it } from 'vitest'
import { tourSteps } from './tour'

const league = { name: 'My League', chopped: false, bestBall: false }

describe('the tour', () => {
  it('only points at parts of the page that exist', () => {
    const files = import.meta.glob<string>(['../App.tsx', '../components/*.tsx'], { query: '?raw', import: 'default', eager: true })
    const source = Object.values(files).join('\n')
    for (const s of tourSteps(league)) if (s.target) expect(source).toMatch(new RegExp(`(data-tour|tour)="${s.target}"`))
  })
  it('visits every tab', () => {
    expect(new Set(tourSteps(league).flatMap((s) => s.view ?? []))).toEqual(new Set(['team', 'matchup', 'trade', 'players', 'power', 'history']))
  })
  it("doesn't promise what a league doesn't have", () => {
    const text = (l: Partial<typeof league>) => tourSteps({ ...league, ...l }).map((s) => s.body).join(' ')
    expect(text({ chopped: true })).not.toMatch(/opponent|title/)
    expect(text({ bestBall: true })).toMatch(/sets itself/)
  })
})
