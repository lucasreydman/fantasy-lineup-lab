import { describe, expect, it } from 'vitest'
import { describeStatus, seasonStatus, stillAlive, unofficialWeek, type Brackets } from './bracket'
import { pairFromBracket, settlePlayed } from './settle'
import { pairRows } from './sleeper'
import type { BracketMatch, MatchupRow } from './types'

const g = (m: number, r: number, t1: number | null, t2: number | null, x: Partial<BracketMatch> = {}): BracketMatch => ({ m, r, t1, t2, w: null, l: null, ...x })
// A real bracket the night the semifinals ended: Week 16 played, nothing posted.
const winners = [
  g(1, 1, 5, 4, { w: 5, l: 4 }), g(2, 1, 1, 2, { w: 2, l: 1 }),
  g(3, 2, 3, 5, { t2_from: { w: 1 } }), g(4, 2, 7, 2, { t2_from: { w: 2 } }), g(5, 2, 4, 1, { p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } }),
  g(6, 3, null, null, { p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }), g(7, 3, null, null, { p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } }),
]
const settings = { playoff_week_start: 15, playoff_teams: 6, playoff_seed_type: 0 }
const week16: Record<number, number> = { 1: 120.94, 2: 174.34, 3: 112.74, 4: 134.88, 5: 179.44, 7: 114.8 }
const feeds = (pts: Record<number, number>, standing = [3, 7, 2, 5, 1, 4]) => {
  const asked: number[][] = []
  return { asked, points: async (w: number[]) => (asked.push(w), new Map(Object.entries(pts).map(([k, v]) => [Number(k), v]))), standing: async () => standing }
}
const b = (w = winners): Brackets => ({ winners: w, losers: [] })
const rows = (n = 8, id: number | null = null) => Array.from({ length: n }, (_, i) => ({ roster_id: i + 1, matchup_id: id, points: 0 }) as MatchupRow)
const nameOf = (id: number) => `T${id}`

describe('a round Sleeper has yet to post', () => {
  it('puts the winners through on the final scores, with an asterisk', async () => {
    const raw = seasonStatus(2, b(), settings, 17)
    expect(raw.kind).toBe('eliminated')
    const now = await settlePlayed(b(), settings, 17, feeds(week16))
    const s = seasonStatus(2, now, settings, 17)
    expect(s).toMatchObject({ kind: 'game', title: true, label: 'Championship', opponent: 5 })
    expect(stillAlive(2, s, now)).toBe(true)
    expect(describeStatus(s, nameOf, now)).toEqual({ pill: 'Playoffs*', tone: 'up', detail: 'Championship vs T5', unofficial: 16 })
    expect(unofficialWeek(now)).toBe(16)
    // The beaten semifinalists play for third; the rest are done.
    expect(seasonStatus(7, now, settings, 17)).toMatchObject({ kind: 'game', title: false, opponent: 3 })
    // Out since last round, official or not.
    expect(describeStatus(seasonStatus(4, now, settings, 17), nameOf, now).pill).toBe('Eliminated')
    expect(describeStatus(seasonStatus(8, now, settings, 17), nameOf, now).pill).toBe('Missed playoffs')
  })

  it("leaves this week's games and posted results alone", async () => {
    const f = feeds(week16)
    const before = b()
    expect(await settlePlayed(before, settings, 16, f)).toBe(before)
    const posted = b(winners.map((m) => (m.r === 2 ? { ...m, w: m.t1, l: m.t2 } : m)))
    expect(await settlePlayed(posted, settings, 17, f)).toBe(posted)
    expect(f.asked).toEqual([])
    expect(describeStatus(seasonStatus(3, posted, settings, 17), nameOf, posted).pill).toBe('Playoffs')
  })

  it('gives a tie to the better seed, but takes no scores for no result', async () => {
    const tied = await settlePlayed(b(), settings, 17, feeds({ ...week16, 2: 114.8 }))
    expect(tied.winners.find((m) => m.m === 4)).toMatchObject({ w: 7, l: 2 })
    const none = await settlePlayed(b(), settings, 17, feeds({}))
    expect(none.winners.every((m) => m.r === 1 || m.w == null)).toBe(true)
    expect(unofficialWeek(none)).toBeNull()
  })

  it('adds up both weeks of a two-week round', async () => {
    const two = { ...settings, playoff_round_type: 2, playoff_week_start: 13 }
    const f = feeds(week16)
    await settlePlayed(b(), two, 17, f)
    expect(f.asked).toEqual([[15, 16]])
  })

  it('draws the next round best against worst where the league reseeds', async () => {
    const start = [
      g(1, 1, 3, 6), g(2, 1, 4, 5),
      g(3, 2, 1, null, { t2_from: { w: 2 } }), g(4, 2, 2, null, { t2_from: { w: 1 } }),
      g(6, 3, null, null, { p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }),
    ]
    const pts = { 3: 90, 6: 100, 4: 100, 5: 90 }
    const order = [1, 2, 3, 4, 5, 6]
    // The 6 seed won: the top seed gets it, not the 4 the bracket's links would send.
    const re = await settlePlayed(b(start), { ...settings, playoff_seed_type: 1 }, 16, feeds(pts, order))
    expect(seasonStatus(1, re, settings, 16)).toMatchObject({ kind: 'game', opponent: 6 })
    expect(seasonStatus(4, re, settings, 16)).toMatchObject({ kind: 'game', opponent: 2 })
    const fixed = await settlePlayed(b(start), settings, 16, feeds(pts, order))
    expect(seasonStatus(1, fixed, settings, 16)).toMatchObject({ kind: 'game', opponent: 4 })
  })

  it('pairs the week from the bracket until Sleeper does', async () => {
    const now = await settlePlayed(b(), settings, 17, feeds(week16))
    expect(pairRows(pairFromBracket(rows(), now, settings, 17)).map((p) => p.join('-')).sort()).toEqual(['2-5', '3-7'])
    const theirs = rows(8, 4)
    expect(pairFromBracket(theirs, now, settings, 17)).toBe(theirs)
    const early = rows()
    expect(pairFromBracket(early, now, settings, 14)).toBe(early)
  })
})
