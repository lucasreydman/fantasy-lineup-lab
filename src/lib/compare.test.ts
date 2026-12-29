import { describe, expect, it } from 'vitest'
import { edge } from './compare'

describe('edge over Sleeper', () => {
  it('is the gap between the numbers as shown', () => {
    expect(edge(16.64, 15.16)).toBe(1.4)
    expect(edge(9.96, 12.04)).toBe(-2)
    expect(edge(12.01, 12.04)).toBe(0)
  })
})
