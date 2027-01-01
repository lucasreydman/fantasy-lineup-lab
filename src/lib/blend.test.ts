import { describe, expect, it } from 'vitest'
import type { MarketSnapshot } from '../../shared/market'
import { blendPlayer, buildBlendCtx, healthFactor, marketMean, missingBooks } from './blend'
import type { EvalContext } from './trade'
import type { Player } from './types'
import { rankPickups } from './waivers'

const player = (id: string, first: string, last: string, pos: string, team: string, extra: Partial<Player> = {}): Player => ({
  id, first, last, pos, positions: [pos], team, injury: null, status: 'Active', practice: null, espnId: null, rank: 1,
  bodyPart: null, injuryNotes: null, injuryStart: null, practiceNote: null, newsUpdated: null, ...extra,
})

const PPR = { rec: 1, rec_yd: 0.1, rec_td: 6, rush_yd: 0.1, rush_td: 6, pass_yd: 0.04, pass_td: 4 }

describe('marketMean', () => {
  it('is the line at even juice and shifts toward the favored side', () => {
    // Passing yards: the median game is the mean game, so an even line is the expectation.
    expect(marketMean('pass_yds', 240.5, 0.5)).toBeCloseTo(240.5, 5)
    expect(marketMean('pass_yds', 240.5, 0.6)).toBeGreaterThan(240.5)
    expect(marketMean('pass_yds', 240.5, 0.4)).toBeLessThan(240.5)
    // Receiving yards are skewed: the mean sits 9% above the line's median (20% for a back).
    expect(marketMean('rec_yds', 60.5, 0.5)).toBeCloseTo(60.5 * 1.09, 5)
    expect(marketMean('rec_yds', 20.5, 0.5, 'RB')).toBeCloseTo(20.5 * 1.2, 5)
    // A touchdown-pass line is a count: 0.5 at 61.6% over is 0.96 expected, 1.5 at even money about 1.68.
    expect(marketMean('pass_tds', 0.5, 0.616)).toBeCloseTo(0.957, 2)
    expect(marketMean('pass_tds', 1.5, 0.5)).toBeCloseTo(1.678, 2)
    expect(marketMean('pass_int', 0.5, 0.45)).toBeCloseTo(0.598, 2)
  })
  it('caps the shift at 15% of the line', () => {
    expect(marketMean('rec_yds', 50, 0.999)).toBeCloseTo(57.5 * 1.09, 5)
  })
})

describe('healthFactor', () => {
  it('reads practice reports on Questionable tags', () => {
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Questionable', practice: 'Did Not Participate' }))).toBe(0.46)
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Questionable', practice: 'Limited' }))).toBe(0.91)
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Questionable', practice: 'Full' }))).toBe(0.97)
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Questionable' }))).toBe(0.73)
    expect(healthFactor(player('1', 'A', 'B', 'QB', 'DAL', { injury: 'Questionable' }))).toBe(0.52)
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Doubtful' }))).toBe(0.02)
    expect(healthFactor(player('1', 'A', 'B', 'WR', 'DAL', { injury: 'Out' }))).toBe(0)
    expect(healthFactor(player('1', 'A', 'B', 'WR', null as unknown as string))).toBe(0)
  })
})

describe('blendPlayer', () => {
  const wr = player('100', 'Ceedee', 'Lamb', 'WR', 'DAL')
  const market: MarketSnapshot = {
    updatedAt: 0, season: '2026', week: 5,
    games: [{ home: 'DAL', away: 'TB', kickoff: 0, spread: -3, total: 50, homeTT: 26.5, awayTT: 23.5, source: 'pinnacle' }],
    props: [{ name: 'CeeDee Lamb', home: 'DAL', away: 'TB', market: 'rec_yds', line: 90.5, overProb: 0.5, books: 2, sources: ['pinnacle', 'underdog'] }],
    espn: [],
    sources: {} as MarketSnapshot['sources'],
  }
  const ctx = buildBlendCtx(market, null, new Map([[wr.id, wr]]))
  const wk = { stats: { rec: 6, rec_yd: 70, rec_td: 0.5 }, opponent: 'TB', away: false }

  it('matches props by normalized name and anchors the priced stat to the book', () => {
    expect(ctx.stats.propsMatched).toBe(1)
    const r = blendPlayer(ctx, wr.id, wr, 5, wk, PPR)
    expect(r.sleeper).toBe(16)
    // rec_yd: 0.85 * 90.5 + 0.15 * 70 = 87.43; receptions dragged up with it
    expect(r.contrib.vegas).toBeGreaterThan(1.7)
    expect(r.points).toBeGreaterThan(r.sleeper)
  })

  const consensus = (posted: number, extra: Partial<Player> = {}) => {
    const p = player('7', 'Carnell', 'Tate', 'WR', 'TEN', { espnId: 7, ...extra })
    const others = Array.from({ length: posted }, (_, i) => player(`x${i}`, 'A', `Player${i}`, 'WR', 'NYG', { espnId: 1000 + i }))
    const all = new Map([p, ...others].map((x) => [x.id, x]))
    const espn = [
      { espnId: 7, name: 'Carnell Tate', team: 'TEN', pos: 'WR', stats: {}, status: 'QUESTIONABLE' },
      ...others.map((x) => ({ espnId: x.espnId!, name: 'x', team: 'NYG', pos: 'WR', stats: { rec: 3 }, status: 'ACTIVE' })),
    ]
    const c = buildBlendCtx({ ...market, props: [], games: [], espn }, null, all)
    return blendPlayer(c, '7', p, 5, { ...wk, opponent: null }, PPR)
  }
  it('counts an ESPN listing with no projection as zero, once ESPN has the week up', () => {
    expect(consensus(250).points).toBe(8)
    expect(consensus(50).points).toBe(16)
    expect(consensus(250, { pos: 'DEF' }).points).toBe(16)
  })

  it("counts ESPN's zero and a health doubt once, as the lower chance of the two", () => {
    const week = (plays: number) => ({ week: { status: 'Questionable', fromReport: true, practice: 'limited' as const, cleared: false, plays } })
    expect(consensus(250, week(0.8))).toMatchObject({ points: 8, ifPlays: 16 })
    expect(consensus(250, week(0.11))).toMatchObject({ points: 1.76, ifPlays: 16 })
    expect(consensus(50, week(0.8))).toMatchObject({ points: 12.8, ifPlays: 16 })
  })

  it("lets a book that still prices a doubtful player overrule ESPN's zero", () => {
    const others = Array.from({ length: 250 }, (_, i) => player(`x${i}`, 'A', `Player${i}`, 'WR', 'NYG', { espnId: 1000 + i }))
    const hurt = { ...wr, espnId: 7, week: { status: 'Questionable', fromReport: true, practice: 'limited' as const, cleared: false, plays: 0.8 } }
    const all = new Map([hurt, ...others].map((x) => [x.id, x as Player]))
    const lines = others.map((x) => ({ espnId: x.espnId!, name: 'x', team: 'NYG', pos: 'WR', stats: { rec: 3 }, status: 'ACTIVE' }))
    const zero = { espnId: 7, name: `${wr.first} ${wr.last}`, team: wr.team, pos: 'WR', stats: {}, status: 'QUESTIONABLE' }
    const at = (espn: typeof lines) => blendPlayer(buildBlendCtx({ ...market, espn } as typeof market, null, all), wr.id, hurt, 5, wk, PPR).points
    expect(at([...lines, zero as unknown as (typeof lines)[number]])).toBe(at(lines))
  })

  it('keeps the number without the odds for a player who takes the field', () => {
    const week = { status: 'Questionable', fromReport: false, practice: 'none' as const, cleared: false, plays: 0.02 }
    const r = blendPlayer(ctx, wr.id, { ...wr, week }, 5, wk, PPR)
    expect(r.points).toBeCloseTo(r.ifPlays * 0.02, 1)
    expect(blendPlayer(ctx, wr.id, { ...wr, week: { ...week, status: 'Out', plays: 0 } }, 5, wk, PPR)).toMatchObject({ points: 0, ifPlays: 0, healthy: r.ifPlays })
  })

  it("doesn't take a player out of next week for being out of this one, once the books have moved on", () => {
    const tagged = (injury: string, plays: number) => ({ ...wr, injury, week: { status: injury, fromReport: false, practice: null, cleared: false, plays } }) as Player
    const full = blendPlayer(ctx, wr.id, wr, 5, wk, PPR).points
    for (const p of [tagged('Out', 0), tagged('Doubtful', 0.02)]) {
      expect(blendPlayer(ctx, wr.id, p, 5, wk, PPR, undefined, 4).points).toBe(full)
      expect(blendPlayer(ctx, wr.id, p, 5, wk, PPR, undefined, 5).points).toBeLessThan(full)
    }
    expect(blendPlayer(ctx, wr.id, tagged('Questionable', 0.73), 5, wk, PPR, undefined, 4).points).toBeCloseTo(full * 0.73, 1)
    expect(blendPlayer(ctx, wr.id, { ...wr, team: null }, 5, wk, PPR, undefined, 4).points).toBe(0)
  })

  it('shows implied points that add up to the over/under', () => {
    const { game } = blendPlayer(ctx, wr.id, wr, 5, wk, PPR).market!
    expect([game!.implied, game!.oppImplied]).toEqual([26.5, 23.5])
    const juiced = { ...market, games: [{ ...market.games[0], homeTT: 28.5, awayTT: 24.5 }] }
    const c = buildBlendCtx(juiced, null, new Map([[wr.id, wr]]))
    expect(blendPlayer(c, wr.id, wr, 5, wk, PPR).market!.game).toMatchObject({ implied: 26.5, oppImplied: 23.5 })
    expect(blendPlayer(ctx, wr.id, wr, 6, wk, PPR).market).toBeUndefined()
  })

  it('leaves weeks the books are not pricing at Sleeper (no DvP loaded)', () => {
    expect(blendPlayer(ctx, wr.id, wr, 6, wk, PPR).points).toBe(16)
  })

  it('zeros a bye week', () => {
    expect(blendPlayer(ctx, wr.id, wr, 5, null, PPR).points).toBe(0)
  })
})

describe('missingBooks', () => {
  const [up, quiet, dead, old] = [{ ok: true, count: 900 }, { ok: true, count: 0 }, { ok: false, count: 0 }, { ok: false, count: 900 }]
  it('names prices that could not be had, not a quiet Tuesday or an older copy still in use', () => {
    expect(missingBooks({ pinnacle: dead, underdog: dead })).toBe('all')
    expect(missingBooks({ pinnacle: up, underdog: dead })).toBe('most')
    for (const s of [up, quiet, old]) expect(missingBooks({ pinnacle: s, underdog: s })).toBeNull()
    expect(missingBooks({ pinnacle: dead, underdog: up })).toBeNull() // a small share of the prices
  })
})

describe('rankPickups', () => {
  const pos: Record<string, string> = { qb1: 'QB', qb2: 'QB', rb1: 'RB', wr1: 'WR', wr2: 'WR', wr3: 'WR', faQB: 'QB', faRB: 'RB', faWR: 'WR' }
  const pts: Record<string, number> = { qb1: 20, qb2: 15, rb1: 12, wr1: 14, wr2: 11, wr3: 9, faQB: 30, faRB: 6, faWR: 5 }
  const ctx: EvalContext = {
    slots: ['QB', 'RB', 'RB', 'WR', 'WR', 'FLEX'],
    limit: 9,
    weeks: [5],
    points: (id) => pts[id] ?? 0,
    positionsOf: (id) => [pos[id]],
  }
  const roster = ['qb1', 'qb2', 'rb1', 'wr1', 'wr2', 'wr3']

  it('never suggests a third QB, even one who would outscore the starter', () => {
    // faQB (30) would beat qb1 (20), but two QBs is the cap in a one-QB league
    const out = rankPickups(roster, ['faQB', 'faRB', 'faWR'], ctx, (id) => pos[id])
    expect(out.map((p) => [p.id, p.gain])).toEqual([['faRB', 6], ['faWR', 0]])
  })

  it('does suggest a backup QB when there is only one', () => {
    const out = rankPickups(['qb1', 'rb1', 'wr1', 'wr2', 'wr3'], ['faQB'], ctx, (id) => pos[id])
    expect(out.map((p) => p.id)).toEqual(['faQB'])
  })
})
