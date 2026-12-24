import { describe, expect, it } from 'vitest'
import {
  chanceToPlay, edgeReliability, leagueStarters, liveReliability, naturalTiers, rankPlayers, returnOdds, type RankInput,
} from './playerRanks'

/** 40 RBs from 20 pts down, 40 WRs from 19.75 down, 20 QBs from 25 down, half a point apart. */
const pool: Record<string, number> = {}
for (let i = 0; i < 40; i++) pool[`rb${i}`] = 20 - i * 0.5
for (let i = 0; i < 40; i++) pool[`wr${i}`] = 19.75 - i * 0.5
for (let i = 0; i < 20; i++) pool[`qb${i}`] = 25 - i * 0.5

const base: RankInput = {
  teams: 10,
  slots: ['QB', 'RB', 'RB', 'WR', 'WR', 'FLEX'],
  weeks: [12, 13],
  ids: Object.keys(pool),
  points: (id) => pool[id] ?? 0,
  posOf: (id) => id.slice(0, 2).toUpperCase(),
}

describe('leagueStarters', () => {
  it('counts fixed slots plus each position’s share of the flex', () => {
    const m = Object.fromEntries(leagueStarters(base).map((p) => [p.pos, p]))
    expect(m.QB.starters).toBe(10)
    // 20 fixed each; the 10 flex spots go to the best leftovers, alternating RB and WR.
    expect(m.RB.starters + m.WR.starters).toBe(50)
    expect(m.RB.starters).toBe(25)
    expect(m.RB.fixed).toBe(20)
    // Replacement is the first man who doesn't start: RB26 = 20 - 25 * 0.5.
    expect(m.RB.replacement).toBe(7.5)
    expect(m.QB.replacement).toBe(20)
  })

  it('widens with the league: twelve teams start more of everything', () => {
    const m = Object.fromEntries(leagueStarters({ ...base, teams: 12 }).map((p) => [p.pos, p]))
    expect(m.QB.starters).toBe(12)
    expect(m.RB.starters + m.WR.starters).toBe(60)
    expect(m.RB.replacement).toBeLessThan(7.5)
  })

  it('sends quarterbacks to the superflex', () => {
    const m = Object.fromEntries(leagueStarters({ ...base, slots: [...base.slots, 'SUPER_FLEX'] }).map((p) => [p.pos, p]))
    expect(m.QB.starters).toBe(20)
  })
})

describe('rankPlayers', () => {
  it('ranks on points over replacement, so a deep position sinks', () => {
    const r = rankPlayers(base)
    // The top back is 12.5 a week over replacement; the top QB only 5.
    expect(r.players[0].id).toBe('rb0')
    expect(r.byId.get('rb0')!.vor).toBe(25)
    expect(r.byId.get('qb0')!.vorPerGame).toBe(5)
    expect(r.byId.get('qb0')!.rank).toBeGreaterThan(r.byId.get('rb10')!.rank)
  })

  it('grades by league size: RB1 is the top ten in a ten-team league, top twelve in twelve', () => {
    const ten = rankPlayers(base)
    expect(ten.byId.get('rb9')!.grade).toBe(1)
    expect(ten.byId.get('rb10')!.grade).toBe(2)
    // Thirds of the band: RB1-4 high-end, RB5-7 mid, RB8-10 low-end, then it starts over at RB2.
    expect(['rb0', 'rb3', 'rb4', 'rb6', 'rb7', 'rb9', 'rb10'].map((id) => ten.byId.get(id)!.shade)).toEqual([
      'High-end', 'High-end', 'Mid', 'Mid', 'Low-end', 'Low-end', 'High-end',
    ])
    expect(ten.byId.get('rb24')!.starter).toBe(true)
    expect(ten.byId.get('rb25')!.starter).toBe(false)
    const twelve = rankPlayers({ ...base, teams: 12 })
    expect(twelve.byId.get('rb11')!.grade).toBe(1)
    expect(twelve.byId.get('rb12')!.grade).toBe(2)
  })

  it('does not charge a player for his bye: the replacement plays that week', () => {
    const points = (id: string, w: number) => (id === 'rb0' && w === 13 ? 0 : (pool[id] ?? 0))
    const r = rankPlayers({ ...base, points })
    const p = r.byId.get('rb0')!
    expect(p.games).toBe(1)
    expect(p.ppg).toBe(20)
    // One game over replacement, not one game minus a zero.
    expect(p.vor).toBeCloseTo(20 - leagueStarters({ ...base, points }).find((x) => x.pos === 'RB')!.replacement, 2)
    expect(rankPlayers({ ...base, points, basis: 'game' }).byId.get('rb0')!.rank).toBe(1)
  })

  it('discounts an edge by how reliable it is: later weeks count less, kickers least', () => {
    const kickers: Record<string, number> = { ...pool }
    for (let i = 0; i < 15; i++) kickers[`k${i}`] = 12 - i * 0.4
    const input: RankInput = {
      ...base,
      slots: [...base.slots, 'K'],
      ids: Object.keys(kickers),
      points: (id) => kickers[id] ?? 0,
      posOf: (id) => (id.startsWith('k') ? 'K' : id.slice(0, 2).toUpperCase()),
    }
    const raw = rankPlayers(input)
    const adj = rankPlayers({ ...input, reliability: edgeReliability(12) })
    // Top kicker: 4 over replacement a week. Raw 8 over two weeks; 0.63 of it this week, 0.23 next.
    expect(raw.byId.get('k0')!.vor).toBe(8)
    expect(adj.byId.get('k0')!.vor).toBeCloseTo(4 * 0.63 + 4 * 0.23, 2)
    expect(adj.byId.get('k0')!.rank).toBeGreaterThan(raw.byId.get('k0')!.rank)
    // A back keeps most of his: 12.5 a week at 0.99 and 0.70.
    expect(adj.byId.get('rb0')!.vor).toBeCloseTo(12.5 * 0.99 + 12.5 * 0.7, 2)
    // Raw points and position order are untouched.
    expect(adj.byId.get('k0')!.total).toBe(24)
    expect(adj.byId.get('k0')!.posRank).toBe(1)
  })

  it('rates a hurt player on the games he plays, and leaves his total alone', () => {
    // rb0 sits out Week 12 and has a 10% chance of playing Week 13, already in his projection.
    const points = (id: string, w: number) => (id === 'rb0' ? (w === 12 ? 0 : 2) : (pool[id] ?? 0))
    const plays = (id: string, w: number) => (id === 'rb0' && w === 13 ? 0.1 : 1)
    const without = rankPlayers({ ...base, points })
    const p = rankPlayers({ ...base, points, plays }).byId.get('rb0')!
    expect(p.ppg).toBe(20)
    expect(p.games).toBe(0.1)
    expect(p.total).toBe(2)
    const repl = without.positions.find((m) => m.pos === 'RB')!.replacement
    expect(p.vorPerGame).toBeCloseTo(20 - repl, 1)
    expect(p.vor).toBe(without.byId.get('rb0')!.vor)
    expect(p.rank).toBe(without.byId.get('rb0')!.rank)
  })

  it('counts points already scored in full: only what is left of a game is discounted', () => {
    const left: Record<string, number> = { k0: 0, k1: 0.5 }
    const rel = liveReliability(12, (id) => left[id] ?? 1)
    expect(rel('K', 12, 'k0')).toBe(1)
    expect(rel('K', 12, 'k1')).toBeCloseTo((1 + 0.63) / 2, 5)
    expect(rel('K', 12, 'k2')).toBeCloseTo(0.63, 5)
    const kickers: Record<string, number> = { k0: 18, k1: 8, k2: 7 }
    const r = rankPlayers({
      ...base, teams: 1, slots: ['K', 'K'], weeks: [12], ids: Object.keys(kickers), points: (id) => kickers[id], posOf: () => 'K', reliability: rel,
    })
    expect(r.byId.get('k0')!.vor).toBe(11)
  })

  it('keeps a player who came away with nothing, but not one on a bye', () => {
    const points = (id: string) => (id === 'rb0' ? 0 : id === 'rb1' ? -1 : id === 'rb2' ? 0 : (pool[id] ?? 0))
    const r = rankPlayers({ ...base, weeks: [12], points, scored: (id) => id === 'rb0' || id === 'rb1' })
    expect(r.byId.get('rb0')).toMatchObject({ total: 0, games: 1 })
    expect(r.byId.get('rb1')!.total).toBe(-1)
    expect(r.byId.get('rb1')!.rank).toBe(r.players.length)
    expect(r.byId.has('rb2')).toBe(false)
  })

  it('leaves out players with nothing projected', () => {
    const r = rankPlayers({ ...base, ids: [...base.ids, 'rb99'] })
    expect(r.byId.has('rb99')).toBe(false)
  })
})

describe('a hurt player', () => {
  // Out in Week 15; the projection for later weeks has his odds in it.
  const odds: Record<number, number> = { 15: 1, 16: 0.35, 17: 0.6 }
  const scorer = {
    proj: (_: string, w: number) => (w === 15 ? 0 : 12 * odds[w]),
    ifPlays: (_: string, w: number) => (w === 15 ? 0 : 12),
    availability: (_: string, w: number) => ({ plays: odds[w], kept: 1 }),
  }

  it('is back the first week he is more likely than not to play, else has his odds of the last one', () => {
    expect(returnOdds(scorer, 'a', [15, 16, 17], true)).toMatchObject({ week: 17, likely: true })
    expect(returnOdds(scorer, 'a', [15, 16], true)).toEqual({ week: 16, plays: 0.35, likely: false })
  })

  it('gets no week when his odds are not measured; a suspended player does', () => {
    const unknown = { ...scorer, availability: () => ({ plays: 1, kept: 1 }) }
    expect(returnOdds(unknown, 'a', [15, 16], true)).toBeNull()
    expect(returnOdds(unknown, 'a', [15, 16], false)).toMatchObject({ week: 16, likely: true })
  })

  it('plays at his odds: from the projection this week, from the return rates later', () => {
    const chance = chanceToPlay({ ...scorer, proj: () => 9, ifPlays: () => 12 }, 15)
    expect(chance('a', 15)).toBe(0.75)
    expect(chance('a', 16)).toBe(0.35)
    expect(chanceToPlay(scorer, 15)('a', 15)).toBe(1)
  })
})

describe('naturalTiers', () => {
  it('breaks at the gaps', () => {
    expect(naturalTiers([20, 19.8, 19.5, 15, 14.9, 10], () => 1)).toEqual([1, 1, 1, 2, 2, 3])
  })
  it('keeps every tier inside the band', () => {
    const values = Array.from({ length: 30 }, (_, i) => 15 - i * 0.5)
    const tiers = naturalTiers(values, () => 2)
    for (let t = 1; t <= Math.max(...tiers); t++) {
      const inTier = values.filter((_, i) => tiers[i] === t)
      expect(inTier[0] - inTier[inTier.length - 1]).toBeLessThanOrEqual(2)
    }
    expect(tiers[0]).toBe(1)
    expect([...tiers].sort((a, b) => a - b)).toEqual(tiers)
  })
  it('is one tier when everything is close', () => {
    expect(naturalTiers([5, 4.9, 4.8], () => 1)).toEqual([1, 1, 1])
  })
})
