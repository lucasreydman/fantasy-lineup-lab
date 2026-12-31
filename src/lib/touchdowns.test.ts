import { describe, expect, it } from 'vitest'
import { fairTouchdowns } from '../../api/_lib/books'
import type { GameLine, PropLine } from '../../shared/market'

const game = (home: string, away: string, total: number): GameLine => ({ home, away, total, kickoff: 0, spread: -3, homeTT: null, awayTT: null, source: 'pinnacle' })
const atd = (i: number, asked: number, home = 'DAL', away = 'TB'): PropLine => ({ name: `P${i}`, home, away, market: 'atd', line: null, overProb: asked * 0.955, asked, books: 1, sources: ['underdog'] })
const expected = (ps: PropLine[]) => ps.reduce((n, p) => n - Math.log(1 - p.overProb!), 0)
const slate = [0.7, 0.62, 0.55, 0.5, 0.45, 0.42, 0.4, 0.35, 0.33, 0.3, 0.28, 0.25, 0.2, 0.2, 0.17, 0.15, 0.12, 0.1, 0.08, 0.05].map((p, i) => atd(i, p))

describe('fairTouchdowns', () => {
  it("makes the touchdowns add up to the game's over/under", () => {
    const out = fairTouchdowns(slate, [game('DAL', 'TB', 50)])
    expect(expected(slate)).toBeGreaterThan(6.5)
    expect(expected(out)).toBeCloseTo(50 * 0.106, 2)
  })
  it('takes more off a longshot than off a favorite', () => {
    const out = fairTouchdowns(slate, [game('DAL', 'TB', 50)])
    const kept = (i: number) => out[i].overProb! / slate[i].asked!
    expect(kept(0)).toBeGreaterThan(0.85)
    expect(kept(19)).toBeLessThan(0.65)
  })
  it('uses the usual margin when too few players are up, and leaves two-sided prices and other markets alone', () => {
    const fair = { ...atd(1, 0.4), asked: undefined, overProb: 0.35 }
    const yards: PropLine = { ...atd(2, 0.5), market: 'rec_yds', line: 50.5, overProb: 0.5, asked: undefined }
    const out = fairTouchdowns([atd(0, 0.5), fair, yards], [game('DAL', 'TB', 50)])
    expect(out[0].overProb).toBeCloseTo(0.5 ** 1.2, 6)
    expect(out.slice(1)).toEqual([fair, yards])
  })
})
