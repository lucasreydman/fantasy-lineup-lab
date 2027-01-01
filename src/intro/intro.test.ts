import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FLOOR, FULL_Y, levelAt, Liquid, POUR, POUR_X, walls } from './liquid'
import { aged } from '../lib/refresh'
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
    for (let t = 0; t < 4.5; t += 1 / 60) {
      l.run(t)
      expect(l.level).toBeLessThanOrEqual(last)
      last = l.level
      expect([...l.h].every((h) => Number.isFinite(h) && Math.abs(h) <= 11)).toBe(true)
    }
    expect(l.share).toBe(1)
    expect(Math.max(...l.h.map(Math.abs))).toBeLessThan(1.5)
  })

  it('has filled up soon after the bottle is tipped back', () => {
    const l = new Liquid(-250)
    for (let t = 0; t < POUR.to + 0.3; t += 1 / 60) l.run(t)
    expect(l.share).toBeGreaterThan(0.99)
  })
})

describe('when it plays', () => {
  const script = [...readFileSync('index.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('d.intro'))!
  const now = 1_800_000_000_000
  const start = (o: { installed?: boolean; type?: string; reduced?: boolean; store?: Record<string, string>; again?: boolean } = {}) => {
    const { installed = true, type = 'navigate', reduced = false, store = {}, again = false } = o
    const saved: Record<string, string> = { account: '{}', ...store }
    const dataset: { intro?: string } = {}
    new Function('localStorage', 'sessionStorage', 'navigator', 'matchMedia', 'performance', 'document', 'Date', script)(
      { getItem: (k: string) => saved[k] ?? null },
      { getItem: () => (again ? '1' : null), removeItem: () => undefined },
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

  it('plays anywhere after "Refresh and check for updates", unless it is off', () => {
    expect(start({ again: true, installed: false, type: 'reload', store: { account: '' } })).toBe('refresh')
    expect(start({ again: true, store: { intro: 'off' } })).toBeUndefined()
    expect(start({ again: true, reduced: true })).toBeUndefined()
  })

  it('has the player list fetched again, but keeps the old one', () => {
    expect(aged(`{"t":${now - 7_200_000},"v":[1]}`, now)).toBe(`{"t":${now - 90_000_000},"v":[1]}`)
    expect(aged(`{"t":${now - 60_000},"v":[1]}`, now)).toBeNull()
    expect(aged('', now)).toBeNull()
  })

  it('plays on coming back only on a new day', () => {
    const night = new Date(2026, 11, 24, 23, 30).getTime()
    expect(newDay(night, night + 9 * 3_600_000)).toBe(true)
    expect(newDay(night, night + 40 * 60_000)).toBe(false)
    expect(newDay(night - 8 * 3_600_000, night)).toBe(false)
    expect(newDay(0, night)).toBe(false)
  })
})
