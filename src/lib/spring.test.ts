import { describe, expect, it } from 'vitest'
import { creep } from './loading'
import { glide, settled, type Spring } from './spring'

const run = (to: number, frames: number, dt: number, s: Spring = { x: 0, v: 0 }) => {
  const seen = [s.x]
  for (let i = 0; i < frames; i++) seen.push((s = glide(s, to, dt)).x)
  return { s, seen }
}

describe('glide', () => {
  it('gets there in half a second or so, without going past', () => {
    const { s, seen } = run(500, 48, 1 / 60)
    expect(settled(s, 500)).toBe(true)
    expect(Math.max(...seen)).toBeLessThanOrEqual(500)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })
  it('ends up in the same place whether or not frames are dropped', () => {
    expect(run(500, 4, 1 / 20).s.x).toBeCloseTo(run(500, 24, 1 / 120).s.x, 6)
  })
})

describe('a loading bar', () => {
  it('never claims the step it is still on', () => {
    expect(creep(0.5, 0.25)).toBeLessThan(0.75)
    expect(creep(1, 0.25)).toBeLessThan(1)
  })
})
