// The rules that keep the grades and values honest: each one here was a way the numbers
// used to mislead, found by auditing them against real results.

import { describe, expect, it } from 'vitest'
import type { MarketSnapshot, PropLine } from '../../shared/market'
import {
  fallbackFaabRate, firstUnplayed, firstWeek, gradeTrade, replacementByPosition, seasonStartFrom, traderBoard, traderRankings, type HistoryCtx,
} from './history'
import { withPreKick } from './market'
import { rankPlayers } from './playerRanks'
import { powerRankings, type PowerInput } from './power'
import { weekLock, makeScorer } from './scoring'
import type { RawTrade, Team } from './types'

const start = Date.parse('2026-09-09T00:00:00Z') // a Wednesday
const day = 24 * 3600 * 1000
const hour = 3600 * 1000
const trade = (over: Partial<RawTrade>): RawTrade => ({
  transaction_id: 't', type: 'trade', status: 'complete', status_updated: start + 15 * day, created: 0, leg: 3,
  roster_ids: [1, 2], adds: { a: 1, b: 2 }, drops: { a: 2, b: 1 }, draft_picks: [], waiver_budget: [], ...over,
})
const base: HistoryCtx = {
  currentWeek: 7, endWeek: 8, projected: () => 8, actual: () => 8, replacement: () => 8, posOf: () => 'WR', seasonStart: start,
}

describe('trade grades are measured the same way on the day and since', () => {
  it("doesn't turn week-to-week variance into value: three replacement-level players are worth nothing, then and now", () => {
    // Each is projected right at replacement and averages exactly that, up one week and down the next.
    const swing: HistoryCtx = { ...base, actual: (_, w) => (w % 2 ? 14 : 2) }
    const e = gradeTrade(trade({ adds: { a: 1, b: 1, c: 1, d: 2 }, drops: { a: 2, b: 2, c: 2, d: 1 } }), swing)
    expect(e.sides[0]).toMatchObject({ thenNet: 0, nowNet: 0 })
    expect(e.kind).toBe('even')
  })

  it('counts a dud from a player you would have started against him', () => {
    // Projected 18 (10 over replacement), scores 2 one week: that's -6, not a free pass.
    const ctx: HistoryCtx = { ...base, projected: (id) => (id === 'a' ? 18 : 8), actual: (id, w) => (id === 'a' ? (w === 4 ? 2 : 18) : 8) }
    const a = gradeTrade(trade({}), ctx).sides[0].gets[0]
    // Weeks 3-6 played: 10 + (-6) + 10 + 10; Weeks 7-8 still to come at 10.
    expect(a).toMatchObject({ banked: 24, ahead: 20, nowValue: 44, thenValue: 60 })
  })

  it("gives no credit for a big game from a player who wasn't projected to start", () => {
    const ctx: HistoryCtx = { ...base, projected: () => 6, actual: (_, w) => (w === 4 ? 30 : 5) }
    expect(gradeTrade(trade({}), ctx).sides[0].gets[0]).toMatchObject({ banked: 0, nowValue: 0, thenValue: 0, scored: 45 })
  })

  it("doesn't call a known absence bad luck", () => {
    // Out the week of the deal (everyone knew), back the week after.
    const ctx: HistoryCtx = { ...base, projected: (id, w) => (id === 'a' ? (w === 3 ? 0 : 18) : 8), actual: (id, w) => (id === 'a' ? (w === 3 ? null : 18) : 8) }
    const a = gradeTrade(trade({}), ctx).sides[0].gets[0]
    expect(a).toMatchObject({ missed: 0, injuryLoss: 0, thenValue: 50 }) // five weeks at 10 over, not six
  })
})

describe('a move counts from each player\'s next kickoff', () => {
  // Week 3: Thursday night game for `thu`, Sunday 1pm for `sun`, Monday night for `mon`.
  const kick: Record<string, number> = { thu: start + 15 * day + 24 * hour + 20 * hour, sun: start + 18 * day + 17 * hour, mon: start + 20 * day }
  const ctx: HistoryCtx = {
    ...base,
    kickoff: (id, w) => (w === 3 ? (kick[id] ?? null) : start + (w - 1) * 7 * day + 4 * day + 17 * hour),
    projected: () => 18,
    actual: () => 18,
  }
  const friday = start + 16 * day + 30 * hour // Friday of Week 3, after Thursday's game
  const sundayNight = start + 18 * day + 26 * hour // after the 1pm games, before Monday's

  it('leaves a game already played with the team that had him', () => {
    const t = trade({ status_updated: friday, adds: { thu: 1, sun: 2 }, drops: { thu: 2, sun: 1 } })
    expect(firstWeek(t, 'thu', ctx)).toBe(4)
    expect(firstWeek(t, 'sun', ctx)).toBe(3)
    const e = gradeTrade(t, ctx)
    expect(e.week).toBe(3)
    const [one, two] = e.sides
    // Six weeks left for the Sunday player, five for the one who'd already played.
    expect(two.gets[0]).toMatchObject({ id: 'sun', thenValue: 60, games: 4 })
    expect(one.gets[0]).toMatchObject({ id: 'thu', thenValue: 50, games: 3 })
    expect(one.curve[0]).toBe(0)
  })

  it('still counts a Monday player this week in a deal done on Sunday night', () => {
    const t = trade({ status_updated: sundayNight, adds: { mon: 1, sun: 2 }, drops: { mon: 2, sun: 1 } })
    expect(firstWeek(t, 'mon', ctx)).toBe(3)
    expect(firstWeek(t, 'sun', ctx)).toBe(4)
    // Without kickoff times the old rule sends everyone to next week.
    expect(firstWeek(t, 'mon', { seasonStart: start })).toBe(4)
  })
})

describe('verdicts only where they can be backed', () => {
  const star: HistoryCtx = { ...base, projected: (id) => (id === 'a' ? 20 : 8), actual: (id) => (id === 'a' ? 20 : 8) }

  it("doesn't grade a deal with draft picks in it, or put it on anyone's record", () => {
    const e = gradeTrade(trade({ draft_picks: [{ season: '2027', round: 1, roster_id: 1, previous_owner_id: 1, owner_id: 2 }] }), star)
    expect(e).toMatchObject({ ungraded: 'picks', kind: 'ungraded', winnerNow: null, winnerThen: null, mood: null })
    expect(e.sides.map((s) => s.result)).toEqual(['even', 'even'])
    expect(traderBoard([e])).toEqual([])
    expect(traderRankings([e])).toEqual([])
  })

  it("doesn't grade a deal with FAAB in it when the league can't price FAAB, and does when it can", () => {
    const money = trade({ waiver_budget: [{ sender: 1, receiver: 2, amount: 30 }] })
    expect(gradeTrade(money, star).ungraded).toBe('faab')
    expect(gradeTrade(money, { ...star, faabValue: () => 0.3 }).ungraded).toBeNull()
  })

  it('prices a few dollars of FAAB in a thin-spending league instead of holding up the verdict', () => {
    // $100 budget: 0.02 points a dollar a week. $5 with 6 weeks left is 0.6 points.
    expect(fallbackFaabRate(100)).toBeCloseTo(0.02, 6)
    expect(fallbackFaabRate(200)).toBeCloseTo(0.01, 6)
    expect(fallbackFaabRate(0)).toBe(0)
    const e = gradeTrade(trade({ waiver_budget: [{ sender: 1, receiver: 2, amount: 5 }] }), { ...star, faabValue: (w) => fallbackFaabRate(100) * (8 - w + 1) })
    expect(e.ungraded).toBeNull()
    expect(e.winnerNow).toBe(1)
    expect(e.sides[1].faabValue).toBe(0.6)
  })

  it("doesn't call it a fleece when the lead is the other side's injuries", () => {
    // Team 1 gets a 12-over player for an 8-over one: +24 on the day over six weeks.
    // The 8-over player then misses every week: team 1 is up big, all of it luck.
    const ctx: HistoryCtx = {
      ...base, currentWeek: 9,
      projected: (id) => (id === 'a' ? 20 : 16),
      actual: (id) => (id === 'a' ? 12 : null),
    }
    const e = gradeTrade(trade({}), ctx)
    expect(e.winnerThen).toBe(1)
    expect(e.winnerNow).toBe(1)
    expect(e.sides[0].injury).toBe(48)
    expect(e).toMatchObject({ kind: 'held', notFleece: 'injuries' })
  })

  it("doesn't blame injuries for a lead that has simply shrunk", () => {
    // +60 on the day over six weeks (lopsided is 24); `a` has scored 9 a week since, nobody missed a game.
    const shrank: HistoryCtx = { ...base, currentWeek: 9, projected: (id) => (id === 'a' ? 18 : 8), actual: (id) => (id === 'a' ? 9 : 8) }
    expect(gradeTrade(trade({}), shrank)).toMatchObject({ kind: 'held', marginThen: 60, marginNow: 6, notFleece: 'shrank' })
    // The winner's own player missing games cut the lead: that isn't injuries making it either.
    const hurt: HistoryCtx = { ...shrank, actual: (id, w) => (id === 'a' ? (w < 5 ? 18 : null) : 8) }
    const e = gradeTrade(trade({}), hurt)
    expect(e.sides[0].injury).toBe(-40)
    expect(e).toMatchObject({ kind: 'held', marginNow: 20, notFleece: 'shrank' })
    // And one that was never lopsided.
    const small: HistoryCtx = { ...shrank, projected: (id) => (id === 'a' ? 10 : 8), actual: (id) => (id === 'a' ? 10 : 8) }
    expect(gradeTrade(trade({}), small)).toMatchObject({ kind: 'held', notFleece: 'small' })
    expect(gradeTrade(trade({}), star).notFleece).toBeNull()
  })

  it('judges each side of a three-team deal on its own net', () => {
    // 1 gets a star from 3, 2 gets a solid player from 1, 3 gets a scrub from 2.
    const ctx: HistoryCtx = {
      ...base, currentWeek: 9,
      projected: (id) => ({ star: 26, solid: 17, scrub: 8 })[id] ?? 8,
      actual: (id) => ({ star: 26, solid: 17, scrub: 8 })[id] ?? 8,
    }
    const e = gradeTrade(trade({ roster_ids: [1, 2, 3], adds: { star: 1, solid: 2, scrub: 3 }, drops: { star: 3, solid: 1, scrub: 2 } }), ctx)
    const by = new Map(e.sides.map((s) => [s.rosterId, s]))
    // 1: +108 - 54 = +54. 2: +54 - 0 = +54. 3: 0 - 108 = -108.
    expect(by.get(1)).toMatchObject({ nowNet: 54, result: 'won' })
    expect(by.get(2)).toMatchObject({ nowNet: 54, result: 'won' })
    expect(by.get(3)).toMatchObject({ nowNet: -108, result: 'lost' })
    const ranks = traderRankings([e])
    expect(ranks.find((r) => r.rosterId === 2)).toMatchObject({ fleeced: 0, now: { won: 1, lost: 0, even: 0 } })
    expect(ranks.find((r) => r.rosterId === 3)).toMatchObject({ fleeced: 1, now: { won: 0, lost: 1, even: 0 } })
  })
})

describe('weeks still to come', () => {
  // `a` is dealt at 18 (10 over replacement); Weeks 7 and 8 are left, 7 the one under way.
  const healthy: HistoryCtx = { ...base, projected: (id) => (id === 'a' ? 18 : 8), actual: (id) => (id === 'a' ? 18 : 8) }
  const hurt: HistoryCtx = { ...healthy, outlook: (id, w) => (id === 'a' && w === 8 ? { plays: 0.25, points: 0.25 * 18 } : { plays: 1, points: healthy.projected(id, w)! }) }

  it('counts a hurt player at his chance of playing, not in full', () => {
    expect(gradeTrade(trade({}), healthy).sides[0].gets[0]).toMatchObject({ banked: 40, ahead: 20 })
    // 10 this week, then 10 over a streamer a quarter of the time.
    expect(gradeTrade(trade({}), hurt).sides[0].gets[0]).toMatchObject({ banked: 40, ahead: 12.5, thenValue: 60 })
  })

  it("counts those odds once, as luck and not as a bad read, like a week he's projected to miss", () => {
    const e = gradeTrade(trade({}), hurt)
    expect(e.sides[0]).toMatchObject({ nowNet: 52.5, injury: -7.5 })
    expect(traderBoard([e]).find((b) => b.rosterId === 1)).toMatchObject({ nowNet: 52.5, thenNet: 60, injury: -7.5, read: 0 })
    // Sleeper has him at nothing in Week 8: one missed game, nothing left for the odds to take.
    const out: HistoryCtx = { ...healthy, projected: (id, w) => (id === 'a' ? (w === 8 ? 0 : 18) : 8), outlook: (id, w) => (id === 'a' && w === 8 ? { plays: 0.25, points: 0 } : { plays: 1, points: healthy.projected(id, w)! }) }
    expect(gradeTrade(trade({}), out).sides[0]).toMatchObject({ nowNet: 50, injury: -10 })
  })

  it("doesn't mark a buyer down for a player who got hurt after a fair deal, before or after he misses the games", () => {
    const both = (id: string, w: number) => (id === 'a' && w > 4 ? { plays: 0.1, points: 1.8 } : { plays: 1, points: 18 })
    const fair: HistoryCtx = { ...base, currentWeek: 5, projected: () => 18, actual: (id, w) => (id === 'a' && w > 4 ? null : 18), outlook: both }
    for (const ctx of [fair, { ...fair, currentWeek: 7 }, { ...fair, currentWeek: 9 }]) {
      const mine = traderRankings([gradeTrade(trade({}), ctx)]).find((r) => r.rosterId === 1)!
      expect(mine).toMatchObject({ thenNet: 0, read: 0, grade: 'C' })
      expect(mine.injury).toBeLessThan(-30)
    }
  })

  it("doesn't call a healthy player's slow game, or his backup's extra work, an injury", () => {
    const odds: HistoryCtx = { ...healthy, outlook: (id, w) => ({ plays: 1, points: id === 'b' ? 14 : w === 7 ? 9 : 18 }) }
    expect(gradeTrade(trade({}), odds).sides[0]).toMatchObject({ nowNet: 39, injury: 0 })
  })
})

describe('a season that is over', () => {
  it('has no week left to project', () => {
    expect(firstUnplayed({ season: '2025', status: 'complete' }, '2026', 1, 17)).toBe(18)
    expect(firstUnplayed({ season: '2025', status: 'in_season' }, '2026', 1, 17)).toBe(18) // never closed out by its commissioner
    expect(firstUnplayed({ season: '2026', status: 'complete' }, '2026', 1, 17)).toBe(18) // the NFL's own offseason
    expect(firstUnplayed({ season: '2026', status: 'post_season' }, '2026', 16, 17)).toBe(16)
    expect(firstUnplayed({ season: '2026', replay: 10 }, '2027', 10, 17)).toBe(10) // the demo out of season
    // The same deal, graded on what was scored instead of on projections alone.
    const ctx: HistoryCtx = { ...base, projected: () => 18, actual: () => 13, currentWeek: 9 }
    expect(gradeTrade(trade({}), ctx).sides[0].gets[0]).toMatchObject({ games: 6, scored: 78, banked: 30, ahead: 0 })
  })

  it('finds its first Wednesday from the first kickoff', () => {
    expect(seasonStartFrom([Date.parse('2025-09-07T17:00:00Z'), Date.parse('2025-09-05T00:20:00Z')])).toBe(Date.parse('2025-09-03T00:00:00Z')) // a Thursday opener
    expect(seasonStartFrom([Date.parse('2026-09-10T00:20:00Z')])).toBe(start) // a Wednesday one
    expect(seasonStartFrom([])).toBeNull()
  })
})

describe('replacement level', () => {
  it('uses how many of a position the league really starts, not an even split of every flex', () => {
    const rates = Array.from({ length: 40 }, (_, i) => ({ pos: 'TE', rate: 40 - i }))
    const slots = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX']
    // An even split puts 12 x (1 + 2/3) x 1.5 = 30 tight ends above the bar...
    expect(replacementByPosition(rates, slots, 12)('TE')).toBe(10)
    // ...when the league really starts about 13 of them: the bar is the 20th.
    expect(replacementByPosition(rates, slots, 12, new Map([['TE', 13]]))('TE')).toBe(20)
  })
})

describe('player values while a week is under way', () => {
  const posOf = () => 'RB'
  const ids = Array.from({ length: 30 }, (_, i) => `p${i}`)
  const points = (id: string) => 30 - Number(id.slice(1))
  const input = { teams: 10, slots: ['RB', 'RB'], weeks: [12, 13], ids, points, posOf }

  it('keeps the replacement bar where it was when games finish', () => {
    const before = rankPlayers(input)
    // Half the league has played: they have nothing left this week.
    const after = rankPlayers({ ...input, left: (id, w) => (w === 12 && Number(id.slice(1)) % 2 === 0 ? 0 : 1) })
    expect(after.positions[0]).toEqual(before.positions[0])
  })

  it('rates a player on what is still to be played, over the same games as everyone else', () => {
    const before = rankPlayers(input).byId.get('p0')!
    const half = rankPlayers({ ...input, left: (id, w) => (id === 'p0' && w === 12 ? 0.5 : 1) }).byId.get('p0')!
    const done = rankPlayers({ ...input, left: (id, w) => (id === 'p0' && w === 12 ? 0 : 1) }).byId.get('p0')!
    // Two games each, whether the first has kicked off or not: kickoff times don't add or remove a game.
    expect(before.games).toBe(2)
    expect(half.games).toBe(2)
    expect(done.games).toBe(2)
    // 20 over replacement a game, from whatever is left to play: the same player throughout.
    expect(before.vor).toBe(40)
    expect(half.vor).toBe(40)
    expect(done.vor).toBe(40)
    expect(half.vorPerGame).toBe(before.vorPerGame)
    expect(done.vorPerGame).toBe(before.vorPerGame)
  })

  it('a game already played does not move the rate, however big it was', () => {
    const done = (points: (id: string, w: number) => number) =>
      rankPlayers({ ...input, points, left: (id, w) => (id === 'p0' && w === 12 ? 0 : 1) }).byId.get('p0')!
    const normal = (id: string) => input.points(id)
    const big = (id: string, w: number) => (id === 'p0' && w === 12 ? 60 : input.points(id))
    expect(done(big).vorPerGame).toBe(done(normal).vorPerGame)
  })
})

describe('power simulation in a live week', () => {
  const team = (rosterId: number, active: string[]): Team => ({
    rosterId, name: `T${rosterId}`, ownerName: 'o', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [], starters: active,
    record: { wins: 0, losses: 0, ties: 0, pf: 0 },
  })
  const input = (over: Partial<PowerInput>): PowerInput => ({
    teams: [team(1, ['x']), team(2, ['y'])], slots: ['WR'], weeks: [12], points: () => 15,
    posOf: () => 'WR', positionsOf: () => ['WR'], replacement: () => 0,
    schedule: new Map([[12, [[1, 2]]]]), playoffStart: 15, playoffTeams: 2, playoffRounds: [[15]],
    medianGame: false, bestBall: false, sims: 600, seed: 3, ...over,
  })

  it('keeps a game that has only just kicked off uncertain', () => {
    // Team 1's starter is on the field with nothing scored and nearly the whole game to play.
    const out = powerRankings(input({ live: { week: 12, banked: { 1: 0, 2: 0 }, open: { 1: [], 2: ['WR'] }, started: ['x'], inPlay: { 1: [{ mean: 14.5, sd: 8 }] } } }))
    const t1 = out.teams.find((t) => t.rosterId === 1)!
    expect(t1.weekly[0]).toBeGreaterThan(13)
    expect(t1.weekly[0]).toBeLessThan(16)
    expect(t1.weeklySd[0]).toBeGreaterThan(6)
  })

  it("doesn't replay a finished game in best ball", () => {
    const out = powerRankings(input({ bestBall: true, live: { week: 12, banked: {}, open: {}, started: [], fixed: { x: 31.4 } } }))
    const t1 = out.teams.find((t) => t.rosterId === 1)!
    expect(t1.weekly[0]).toBeCloseTo(31.4, 1)
    expect(t1.weeklySd[0]).toBe(0)
  })
})

describe('locks', () => {
  it("doesn't lock a team with no lineup on file", () => {
    const scorer = { ...makeScorer(new Map(), {}), liveWeek: 12 }
    const none: Team = { rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], active: ['a'], reserve: [], taxi: [], starters: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 } }
    expect(weekLock(scorer, none)).toBeNull()
    expect(weekLock(scorer, { ...none, starters: ['0', '0'] })).toBeNull()
    expect(weekLock(scorer, { ...none, starters: ['a', '0'] })).not.toBeNull()
  })
})

describe('prices from before kickoff', () => {
  const prop = (name: string, home: string, away: string): PropLine => ({ name, home, away, market: 'rec_yds', line: 60.5, overProb: 0.5, books: 2, sources: ['pinnacle'] })
  const snap = (over: Partial<MarketSnapshot>): MarketSnapshot => ({
    updatedAt: 0, season: '2026', week: 12, games: [], props: [], espn: [],
    sources: { pinnacle: { ok: true, count: 0 }, underdog: { ok: true, count: 0 }, espnLines: { ok: true, count: 0 }, espnProj: { ok: true, count: 0 } },
    ...over,
  })
  const game = (home: string, away: string, kickoff: number) => ({ home, away, kickoff, spread: -3, total: 44, homeTT: null, awayTT: null, source: 'pinnacle' as const })
  const kept = snap({ games: [game('CLE', 'LV', 1000), game('TB', 'CAR', 9000)], props: [prop('A', 'CLE', 'LV'), prop('B', 'TB', 'CAR')] })

  it('keeps a kicked-off game priced as it was, and lets go of a prop the books pulled before kickoff', () => {
    // CLE-LV has kicked off and the books have dropped it; TB-CAR hasn't, and B's prop is gone (he was ruled out).
    const fresh = snap({ games: [game('TB', 'CAR', 9000)], props: [] })
    const out = withPreKick(fresh, kept, 5000)
    expect(out.games.map((g) => g.home)).toEqual(['TB', 'CLE'])
    expect(out.props.map((p) => p.name)).toEqual(['A'])
  })

  it('puts the kept line back when the game is still listed without its numbers', () => {
    const bare = { spread: null, total: null, source: 'espn' as const }
    const fresh = snap({ games: [{ ...game('CLE', 'LV', 1000), ...bare }, { ...game('TB', 'CAR', 9000), ...bare }] })
    const out = withPreKick(fresh, kept, 5000)
    expect(out.games[0]).toEqual(kept.games[0])
    // Not kicked off yet: no price is what the books say now.
    expect(out.games[1]).toEqual(fresh.games[1])
    // What's kept from here still has the line, so the next look has it too.
    expect(withPreKick(fresh, out, 6000).games[0]).toEqual(kept.games[0])
    // A line that's really there wins.
    const moved = snap({ games: [{ ...game('CLE', 'LV', 1000), spread: -7 }] })
    expect(withPreKick(moved, kept, 5000).games[0].spread).toBe(-7)
  })

  it('starts clean in a new week', () => {
    const next = snap({ week: 13 })
    expect(withPreKick(next, kept, 5000)).toBe(next)
  })
})
