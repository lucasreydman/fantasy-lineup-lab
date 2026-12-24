import { describe, expect, it } from 'vitest'
import { picksLookRight, pickKey, readIds, readValues, type DynastySnapshot } from '../../shared/dynasty'
import { gradeDynastyTrade, longTermDeal, pickId, picksHeld, pickTiers, pickValue, startsTwoQbs, valueDay, type DynastyCtx } from './dynasty'
import { traderRankings } from './history'
import { chooseDrops, planPickups, type EvalContext, type TeamEnv } from './trade'
import type { RawTrade, Team } from './types'

const day = (d: string) => Date.parse(`${d}T12:00:00Z`)
const trade = (id: string, on: string, more: Partial<RawTrade>): RawTrade => ({
  transaction_id: id, type: 'trade', status: 'complete', status_updated: day(on), created: day(on), leg: 1, roster_ids: [1, 2],
  adds: null, drops: null, draft_picks: null, waiver_budget: null, ...more,
})
const first = { season: '2026', round: 1, roster_id: 2 }
const firstId = pickId({ season: '2026', round: 1, from: 2 })

/** Team 1 sends a star to team 2 for team 2's first, which becomes `rookie` in May. */
const deal = trade('t', '2025-10-08', { adds: { star: 2 }, drops: { star: 1 }, draft_picks: [{ ...first, previous_owner_id: 2, owner_id: 1 }] })
const ctx = (over: Partial<DynastyCtx> = {}): DynastyCtx => ({
  then: (id) => ({ star: 5000, [firstId]: 2100, rookie: 3000 })[id] ?? 0,
  now: (id) => ({ star: 3500, [firstId]: 2500, rookie: 6000 })[id] ?? 0,
  became: () => null,
  trades: [deal],
  drops: [],
  ...over,
})
const side = (t: ReturnType<typeof gradeDynastyTrade>, id: number) => t.sides.find((s) => s.rosterId === id)!

describe('grading a dynasty trade', () => {
  it('prices a pick on the day and today', () => {
    const t = gradeDynastyTrade(deal, ctx())
    expect(t.ungraded).toBeNull()
    expect([side(t, 1).thenNet, side(t, 1).nowNet]).toEqual([-2900, -1000])
    expect(side(t, 2).nowNet).toBe(1000)
    expect(side(t, 1).gets[0]).toMatchObject({ id: firstId, pick: { season: '2026', round: 1, from: 2 } })
  })
  it('counts a used pick as the player it became', () => {
    const t = gradeDynastyTrade(deal, ctx({ became: () => ({ id: 'rookie', at: day('2026-05-10') }) }))
    expect(side(t, 1).gets[0]).toMatchObject({ id: 'rookie', thenValue: 2100, nowValue: 6000 })
    expect(t.kind).toBe('flipped')
    expect(t.winnerNow).toBe(1)
  })
  it('stops counting a pick, or the player it became, the day it was traded on', () => {
    const pickSold = trade('u', '2026-01-10', { roster_ids: [1, 3], draft_picks: [{ ...first, previous_owner_id: 1, owner_id: 3 }] })
    const became = () => ({ id: 'rookie', at: day('2026-05-10') })
    expect(side(gradeDynastyTrade(deal, ctx({ became, trades: [deal, pickSold] })), 1).gets[0]).toMatchObject({ id: firstId, nowValue: 2100, flip: { value: 2100 } })
    const rookieSold = trade('v', '2026-09-01', { roster_ids: [1, 3], adds: { rookie: 3 }, drops: { rookie: 1 } })
    expect(side(gradeDynastyTrade(deal, ctx({ became, trades: [deal, rookieSold] })), 1).gets[0]).toMatchObject({ id: 'rookie', nowValue: 3000, flip: { value: 3000 } })
  })
  it('gives nothing for a player who was dropped', () => {
    const cut = trade('w', '2026-02-01', { type: 'free_agent', roster_ids: [2], drops: { star: 2 } })
    expect(side(gradeDynastyTrade(deal, ctx({ drops: [cut] })), 2).gets[0]).toMatchObject({ nowValue: 0, dropped: day('2026-02-01') })
  })
  it('has no verdict without values for the day, or when one side only got FAAB', () => {
    expect(gradeDynastyTrade(deal, ctx({ then: () => null })).ungraded).toBe('picks')
    expect(gradeDynastyTrade(trade('x', '2025-10-08', { adds: { star: 2 }, drops: { star: 1 }, waiver_budget: [{ sender: 2, receiver: 1, amount: 40 }] }), ctx()).ungraded).toBe('faab')
  })
  it('grades managers on the same letters', () => {
    const ranks = traderRankings([gradeDynastyTrade(deal, ctx())], 40)
    expect(ranks.map((r) => [r.rosterId, r.grade])).toEqual([[2, 'A'], [1, 'F']])
  })
})

describe('what a pick is worth', () => {
  const snap: DynastySnapshot = { day: '2026-12-18', players: {}, picks: { '2027 1': [2100, 2500], '2027 1 early': [4600, 5200], '2027 1 late': [1000, 1200], '2028 1': [1700, 2000], '2026 1.05': [3000, 3400], '2026 1.06': [2400, 2800], '2026 2.01': [700, 800] } }
  it('uses the exact spot, then the part of the round, then the round', () => {
    expect(pickValue(snap, 0, { season: '2026', round: 1 }, 12, { slot: 5 })).toBe(3000)
    expect(pickValue(snap, 1, { season: '2027', round: 1 }, 12, { tier: 'early' })).toBe(5200)
    expect(pickValue(snap, 0, { season: '2027', round: 1 }, 12)).toBe(2100)
    expect(pickValue(snap, 0, { season: '2026', round: 1 }, 12)).toBe(2400)
  })
  it('counts overall picks in a league of another size', () => expect(pickValue(snap, 0, { season: '2026', round: 2 }, 10, { slot: 3 })).toBe(700))
  it('prices a pick past the last year covered as that year', () => expect(pickValue(snap, 0, { season: '2030', round: 1 }, 12)).toBe(1700))
  it('puts the worst teams early, once enough has been played', () => {
    const teams = (n: number) => [0, 1, 2].map((i) => ({ rosterId: i + 1, record: { wins: i * n, losses: (2 - i) * n, ties: 0, pf: 0 } }))
    expect([1, 2, 3].map(pickTiers(teams(4)))).toEqual(['early', 'mid', 'late'])
    expect(pickTiers(teams(1))(1)).toBeUndefined()
  })
})

describe("DynastyProcess's files", () => {
  const ids = readIds('mfl_id,fantasypros_id,sleeper_id,name\n1,23133,9509,"Robinson, Bijan"\n2,NA,1,X\n3,55,NA,Y')
  const csv = '"player","pos","value_1qb","value_2qb","fp_id"\n"Bijan Robinson","RB",9580,8439,"23133"\n"Nobody","WR",50,40,"55"\n"2027 Early 1st","PICK",4616,5183,NA\n"2026 Pick 1.05","PICK",2983,3384,NA'
  it('reads players by Sleeper id, and picks', () => {
    expect(readValues(csv, '2026-12-18', ids)).toEqual({ day: '2026-12-18', players: { '9509': [9580, 8439] }, picks: { '2027 1 early': [4616, 5183], '2026 1.05': [2983, 3384] } })
    expect(pickKey('2028 2nd')).toBe('2028 2')
  })
  it('spots the February weeks when second-round picks are priced wrong', () => {
    const at = (second: number) => ({ day: '2026-02-20', players: {}, picks: { '2027 1': [2000, 3000], '2027 2': [second, second] } }) as DynastySnapshot
    expect([picksLookRight(at(250)), picksLookRight(at(840))]).toEqual([true, false])
  })
})

it('looks values up by the Friday they came out', () => {
  expect(['2026-12-18', '2026-12-24', '2026-12-25'].map((d) => valueDay(day(d)))).toEqual(['2026-12-18', '2026-12-18', '2026-12-25'])
  expect([startsTwoQbs(['QB', 'SUPER_FLEX']), startsTwoQbs(['QB', 'FLEX'])]).toEqual([true, false])
})

describe('dropping a player in a dynasty league', () => {
  // One WR slot, three spots. 'star' starts, 'vet' backs him up on his bye, 'kid' never plays this season.
  const pts: Record<string, number[]> = { star: [15, 0], vet: [8, 8], kid: [0, 0], scrub: [1, 1], fa: [9, 12] }
  const ctx = (keep?: (id: string) => number): EvalContext => ({ slots: ['WR'], limit: 4, weeks: [1, 2], points: (id, w) => pts[id]?.[w - 1] ?? 0, positionsOf: () => ['WR'], keep })
  const worth = (id: string) => ({ star: 90, kid: 50, vet: 1 })[id] ?? 0
  it('cuts the one with nothing ahead of him, not the stash', () => {
    expect(chooseDrops(['star', 'vet', 'kid', 'scrub'], 1, new Set(), ctx())).toEqual(['kid'])
    expect(chooseDrops(['star', 'vet', 'kid', 'scrub'], 1, new Set(), ctx(worth))).toEqual(['scrub'])
  })
  it("suggests no pickup that isn't worth who has to go", () => {
    const team = { rosterId: 1, active: ['star', 'kid'], reserve: [], taxi: [] } as unknown as Team
    const env = (keep?: (id: string) => number): TeamEnv => {
      const c = { ...ctx(keep), limit: 2 }
      return { view: c, decide: c, irSlots: 0, irEligible: () => false, pool: [], posOf: () => 'WR', keepers: true }
    }
    expect(planPickups(team, ['fa'], env()).map((p) => p.drops)).toEqual([['kid']])
    expect(planPickups(team, ['fa'], env(worth))).toEqual([])
  })
})

describe('picks a team holds', () => {
  const teams = [{ rosterId: 1 }, { rosterId: 2 }]
  const swap = [{ season: '2027', round: 1, roster_id: 1, owner_id: 2 }]
  const names = (m: ReturnType<typeof picksHeld>, id: number) => m.get(id)!.map(pickId)
  it("follows trades, and leaves out this year's once they're used", () => {
    const held = picksHeld({ season: '2026', status: 'in_season', settings: { draft_rounds: 2 } }, teams, swap, [])
    expect(names(held, 1)).not.toContain('pick:2027:1:1')
    expect(names(held, 2)).toEqual(expect.arrayContaining(['pick:2027:1:1', 'pick:2027:1:2', 'pick:2029:2:2']))
    expect(names(held, 2)).not.toContain('pick:2026:1:2')
    expect(held.get(1)!.length + held.get(2)!.length).toBe(12)
  })
  it("counts this year's until the draft", () => {
    const held = picksHeld({ season: '2026', status: 'pre_draft', settings: { draft_rounds: 2 } }, teams, [], [])
    expect(names(held, 1)).toContain('pick:2026:1:1')
    expect(names(held, 1)).not.toContain('pick:2029:1:1')
  })
})

describe('a trade by long-term value', () => {
  const worth = (id: string) => ({ a: 5000, b: 4800, c: 1000 })[id] ?? 0
  it('says when it is close and when it is not', () => {
    expect(longTermDeal(['a'], ['b'], worth)).toMatchObject({ net: -200, even: true, lopsided: false })
    expect(longTermDeal(['c'], ['a'], worth)).toMatchObject({ net: 4000, even: false, lopsided: true })
  })
})
