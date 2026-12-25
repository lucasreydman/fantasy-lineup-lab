import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FLOOR, FULL_Y, levelAt, Liquid, POUR, POUR_X, swing, walls } from './liquid'
import { newDay } from './when'

describe('the pour', () => {
  it('goes down the neck without touching the glass', () => {
    for (let y = 32; y < 74; y += 2) {
      const [l, r] = walls(y)
      expect(POUR_X - l).toBeGreaterThan(3)
      expect(r - POUR_X).toBeGreaterThan(3)
    }
  })

  it('fills by volume: quick in the narrow bottom, slower in the wide middle', () => {
    expect(levelAt(0)).toBe(FLOOR)
    expect(levelAt(1)).toBeCloseTo(FULL_Y, 0)
    expect(levelAt(0) - levelAt(0.2)).toBeGreaterThan(1.5 * (levelAt(0.8) - levelAt(1)))
  })

  it('only ever rises, stays in the flask, and ends still at the mark', () => {
    const l = new Liquid(-250)
    let last = FLOOR
    for (let t = 0; t < 4; t += 1 / 60) {
      l.run(t)
      expect(l.level).toBeLessThanOrEqual(last)
      last = l.level
      expect(Math.abs(l.tilt)).toBeLessThan(t < 0.4 ? 7.1 : 3.5)
      expect([...l.h].every((h) => Number.isFinite(h) && Math.abs(h) <= 11)).toBe(true)
    }
    expect(l.share).toBe(1)
    expect(Math.max(...l.h.map(Math.abs))).toBeLessThan(1.5)
    expect(Math.abs(l.tilt)).toBeLessThan(0.3)
  })

  it('rocks when the stream lands', () => {
    const l = new Liquid(-250)
    let most = 0
    for (let t = 0; t < 1.3; t += 1 / 60) {
      l.run(t)
      if (t > 0.75) most = Math.max(most, Math.abs(l.tilt))
    }
    expect(most).toBeGreaterThan(1)
  })

  it('has filled up soon after the bottle is tipped back', () => {
    const l = new Liquid(-250)
    for (let t = 0; t < POUR.to + 0.3; t += 1 / 60) l.run(t)
    expect(l.share).toBeGreaterThan(0.99)
  })
})

it('pushes the doors open slowly at first, never back', () => {
  const a = swing(1000)
  expect(a.at(-1)).toBeCloseTo(100)
  expect(a[5]).toBeLessThan(8)
  expect(a.every((x, i) => !i || x >= a[i - 1])).toBe(true)
})

describe('when it plays', () => {
  const script = [...readFileSync('index.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('dataset.intro'))!
  const now = 1_800_000_000_000
  const start = (o: { installed?: boolean; type?: string; reduced?: boolean; store?: Record<string, string> } = {}) => {
    const { installed = true, type = 'navigate', reduced = false, store = {} } = o
    const saved: Record<string, string> = { account: '{}', ...store }
    const dataset: { intro?: string } = {}
    new Function('localStorage', 'navigator', 'matchMedia', 'performance', 'document', 'Date', script)(
      { getItem: (k: string) => saved[k] ?? null },
      {},
      (q: string) => ({ matches: q.includes('standalone') ? installed : reduced }),
      { getEntriesByType: () => [{ type }] },
      { documentElement: { dataset } },
      { now: () => now },
    )
    return dataset.intro
  }

  it('is long after a while away, short if you were just here', () => {
    expect(start()).toBe('full')
    expect(start({ store: { seen: String(now - 3_600_000) } })).toBe('full')
    expect(start({ store: { seen: String(now - 20_000) } })).toBe('quick')
  })

  it("isn't for a browser tab, an update, someone signed out, less motion, or when it's off", () => {
    expect(start({ installed: false })).toBeUndefined()
    expect(start({ type: 'reload' })).toBeUndefined()
    expect(start({ store: { account: '' } })).toBeUndefined()
    expect(start({ reduced: true })).toBeUndefined()
    expect(start({ store: { intro: 'off' } })).toBeUndefined()
  })

  it('plays on coming back only on a new day', () => {
    const night = new Date(2026, 11, 24, 23, 30).getTime()
    expect(newDay(night, night + 9 * 3_600_000)).toBe(true)
    expect(newDay(night, night + 40 * 60_000)).toBe(false)
    expect(newDay(night - 8 * 3_600_000, night)).toBe(false)
    expect(newDay(0, night)).toBe(false)
  })
})
