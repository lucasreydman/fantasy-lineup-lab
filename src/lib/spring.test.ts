import { describe, expect, it } from 'vitest'
import { drive, pace, spotAt, type Timing } from './loading'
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
  const before: Timing = { steps: [1000, 4000], total: 4000 }
  const at = (marks: (number | null)[], now = 0, here = 0, part?: Parameters<typeof pace>[2]) => drive(pace(before, marks, part), now, here)
  it('goes by the time it took before: quick first, slower later, most of the way when it should be done', () => {
    const spot = at([1000, null], 1000, spotAt(0.25))
    expect(spot(4000)).toBeCloseTo(0.9, 1)
    expect(spot(2000) - spot(1000)).toBeGreaterThan(spot(4000) - spot(3000))
  })
  it('is never at the end, or standing still, while it waits for longer than expected', () => {
    const spot = at([1000, null], 1000, spotAt(0.25))
    expect(spot(8000)).toBeGreaterThan(spot(5000))
    expect(spot(12_000)).toBeLessThan(0.975)
  })
  it('slows down when a step is late, and carries on from where it is', () => {
    const late = at([null, null])
    expect(late(3000)).toBeLessThan(spotAt(0.6))
    const here = late(3000)
    const then = at([3000, null], 3000, here)
    expect(then(3000)).toBeCloseTo(here, 5)
    // Three times as slow as before, for a quarter of it: longer to go than it was, though not three times.
    expect(then(4000)).toBeLessThan(0.85)
    expect(then(7000)).toBeCloseTo(0.9, 1)
  })
  it('goes by the count when there is one', () => {
    // A quarter of the second step took 3 seconds: 12 in all.
    const spot = at([1000, null], 4000, 0.3, { step: 1, since: 1000, at: 4000, share: 0.25 })
    expect(spot(6000)).toBeLessThan(0.7)
    expect(spot(13_000)).toBeCloseTo(0.9, 1)
  })
  it('never goes back', () => {
    const spot = at([1000, null], 1000, 0.8)
    let last = 0
    for (let t = 1000; t < 30_000; t += 250) {
      expect(spot(t)).toBeGreaterThanOrEqual(last)
      last = spot(t)
    }
  })
})
