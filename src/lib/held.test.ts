import { describe, expect, it } from 'vitest'
import { buildBlendCtx, blendPlayer } from './blend'
import { backLater, heldLines } from './held'
import type { StatRow } from './sleeper'
import type { Player } from './types'

type Over = { tag?: string; back?: string; team?: string; pos?: string }
const row = (id: string, pts: number | null, { tag, back, team = 'TB', pos = 'RB' }: Over = {}): StatRow => ({
  player_id: id, team, date: pts === null ? null : '2027-01-03', opponent: pts === null ? null : 'LAR',
  stats: pts === null ? {} : { pts_ppr: pts, rush_yd: pts * 10 },
  player: { position: pos, team, injury_status: tag ?? null, metadata: back ? { injury_return_date: back } : null },
})

describe('a backup whose line has not caught up with the starter being out', () => {
  // TB, going into Week 17 of 2026.
  const last = [row('irving', null), row('tucker', 16.6), row('williams', 7.2), row('gainwell', null)]
  const starting = [row('irving', 19.6), row('tucker', 1.4)]
  const before = [last, last, starting]
  const now = [row('irving', null, { tag: 'Out', back: '2027-02-15' }), row('tucker', 2.4), row('williams', 1.6), row('gainwell', 4.7, { tag: 'IR', back: '2027-01-03' })]

  it("is held at last week's", () => {
    const held = heldLines(before, now)
    expect(held.get('tucker')!.stats.pts_ppr).toBeCloseTo(16.6, 5)
    expect(held.get('williams')!.stats.rush_yd).toBeCloseTo(72, 5)
    expect(held.has('gainwell')).toBe(false)
  })

  it('goes by the return date once the tag is cleared', () => {
    expect(heldLines(before, [row('irving', null, { back: '2027-02-15' }), ...now.slice(1)]).has('tucker')).toBe(true)
    expect(heldLines(before, [row('irving', null), ...now.slice(1)]).has('tucker')).toBe(false)
  })

  it('is let go when Sleeper catches up, the starter is back, or someone else takes the work', () => {
    expect(heldLines(before, [now[0], row('tucker', 14), row('williams', 6)]).size).toBe(0)
    expect(heldLines(before, [row('irving', 18), ...now.slice(1, 3)]).size).toBe(0)
    expect(heldLines(before, [...now, row('new', 17)]).size).toBe(0)
  })

  it('takes a starter who played lately, not just anyone on injured reserve', () => {
    expect(heldLines([last, last, last], now).size).toBe(0)
    expect(heldLines([last, last, [row('irving', 3)]], now).size).toBe(0)
  })

  it("doesn't bring last week's work from another team, or do this for receivers", () => {
    expect(heldLines([[row('tucker', 16.6, { team: 'NYG' })], ...before.slice(1)], now).size).toBe(0)
    const wr = (rows: StatRow[]) => rows.map((r) => ({ ...r, player: { ...r.player, position: 'WR' } }))
    expect(heldLines(before.map(wr), wr(now)).size).toBe(0)
  })

  it('takes only a date past the week as saying he is out', () => {
    expect(backLater(now[0], '2027-01-04')).toBe(true)
    expect(backLater(now[3], '2027-01-04')).toBe(false)
    expect(backLater(now[0], null)).toBe(false)
  })
})

describe('the held line in the projection', () => {
  const kickoff = Date.UTC(2027, 0, 3, 18)
  const tucker = { id: 'tucker', first: 'Sean', last: 'Tucker', pos: 'RB', team: 'TB', injury: null, status: 'Active' } as Player
  const mate = { ...tucker, id: 'williams', first: 'Josh', last: 'Williams' } as Player
  const wk = { stats: { rush_yd: 24 }, opponent: null, held: { stats: { rush_yd: 166 }, peers: ['tucker', 'williams'] } }
  const at = (hours: number, priced?: Player, week = 17) => {
    const market = {
      season: '2026', week: 17, updatedAt: 0, espn: [], sources: {},
      games: [{ home: 'TB', away: 'LAR', kickoff, spread: null, total: null }],
      props: priced ? [{ name: `${priced.first} ${priced.last}`, home: 'TB', away: 'LAR', market: 'rush_yds', line: 60, overProb: 0.5, books: 2, sources: ['pinnacle', 'underdog'] }] : [],
    }
    const ctx = buildBlendCtx(market as never, null, new Map([[tucker.id, tucker], [mate.id, mate]]))
    return blendPlayer(ctx, 'tucker', tucker, week, wk, { rush_yd: 0.1 }, kickoff - hours * 3_600_000)
  }

  it('stands in early in the week, and says so', () => {
    expect(at(72)).toMatchObject({ points: 16.6, sleeper: 2.4, contrib: { covering: 14.2 } })
  })
  it("gives way to Sleeper's the day before the game, and to the books when they price a teammate and not him", () => {
    expect(at(20).points).toBe(2.4)
    expect(at(72, mate).points).toBe(2.4)
    // Priced himself: mostly the books' 60 yards, the rest from the held 166.
    expect(at(72, tucker).points).toBeGreaterThan(7)
    expect(at(72, tucker).points).toBeLessThan(at(72).points)
    expect(at(72, undefined, 18).points).toBe(2.4)
  })
})
