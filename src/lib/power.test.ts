import { describe, expect, it } from 'vitest'
import { injuryStart, outlook } from './availability'
import {
  faabRate, gradeTrade, replacementByPosition, splitReversed, tradeWeek, traderBoard, traderRankings, type HistoryCtx,
} from './history'
import {
  finalPlaces, fromTables, playoffRounds, positionDepth, powerRankings, projectedBracket, replacementLevels, toTables, type PowerInput,
} from './power'
import type { BracketMatch, Player, RawTrade, Team } from './types'

const team = (rosterId: number, active: string[], wins = 0, losses = 0): Team => ({
  rosterId, name: `T${rosterId}`, ownerName: `o${rosterId}`, avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [],
  record: { wins, losses, ties: 0, pf: 0 },
})

describe('powerRankings', () => {
  const pts: Record<string, number> = { a1: 24, a2: 18, b1: 16, b2: 12, c1: 10, c2: 8, d1: 6, d2: 4 }
  const base: PowerInput = {
    teams: [team(1, ['a1', 'a2']), team(2, ['b1', 'b2']), team(3, ['c1', 'c2']), team(4, ['d1', 'd2'])],
    slots: ['RB', 'FLEX'],
    weeks: [12, 13, 14, 15, 16],
    points: (id) => pts[id] ?? 0,
    posOf: () => 'RB',
    positionsOf: () => ['RB'],
    replacement: () => 0,
    schedule: new Map([[12, [[1, 2], [3, 4]]], [13, [[1, 3], [2, 4]]], [14, [[1, 4], [2, 3]]]]),
    playoffStart: 15,
    playoffTeams: 2,
    playoffRounds: [[15], [16]],
    medianGame: false,
    bestBall: false,
    sims: 600,
    seed: 7,
  }

  it('survives being flattened for the worker', () => {
    // Tables carry everything the simulation reads: the same seed gives the same seasons.
    const again = powerRankings(fromTables(JSON.parse(JSON.stringify(toTables(base))), 600, 7))
    expect(again).toEqual(powerRankings(base))
  })

  it('stops at its time budget, and the odds still add up over the seasons it played', () => {
    const r = powerRankings({ ...base, sims: 50_000, budget: 0 })
    expect(r.sims).toBe(1000)
    expect(r.teams.reduce((sum, t) => sum + t.titlePct!, 0)).toBeCloseTo(1, 6)
  })

  it('projects the final standings and a bracket from them', () => {
    const r = powerRankings({ ...base, playoffTeams: 3, playoffRounds: [[15], [16]] })
    const of = (id: number) => r.teams.find((t) => t.rosterId === id)!
    // Every team finishes somewhere, and every place goes to someone.
    for (const t of r.teams) expect(t.seedPct!.reduce((sum, x) => sum + x, 0)).toBeCloseTo(1, 6)
    for (let place = 0; place < 4; place++) expect(r.teams.reduce((sum, t) => sum + t.seedPct![place], 0)).toBeCloseTo(1, 6)
    expect(of(1).avgSeed!).toBeLessThan(of(4).avgSeed!)
    // Three teams in a four-slot bracket: the top seed sits out the first round.
    expect(r.bracket).toEqual({ field: 3, size: 4, rounds: [[15], [16]] })
    expect(of(1).byePct!).toBeCloseTo(of(1).seedPct![0], 10)
    expect(of(1).advance![1]).toBeCloseTo(of(1).titlePct!, 10)
    expect(r.teams.reduce((sum, t) => sum + t.advance![0], 0)).toBeCloseTo(2, 6)
    expect(of(1).projected!.pf).toBeGreaterThan(of(4).projected!.pf)

    const b = projectedBracket(r)!
    expect(b.standings.map((t) => t.rosterId)).toEqual([1, 2, 3, 4])
    // Round 1: the 1 seed's bye, then 2 v 3. Final: 1 v the winner.
    expect(b.rounds[0].games.map((g) => g.slots.map((x) => x.seed))).toEqual([[1], [2, 3]])
    expect(b.rounds[0].games[1].winner).toBe(2)
    expect(b.rounds[1].games[0].slots.map((x) => x.rosterId)).toEqual([1, 2])
    expect(b.rounds[1].games[0].slots[0].winPct).toBeGreaterThan(0.5)
    expect(b.champion).toBe(1)
    // Once the playoffs have started there's nothing to project.
    expect(projectedBracket(powerRankings({ ...base, weeks: [16], sims: 100 }))).toBeNull()
  })

  it('ranks teams by simulated strength and gives the best team the best odds', () => {
    const r = powerRankings(base)
    expect(r.teams.map((t) => t.rosterId)).toEqual([1, 2, 3, 4])
    expect(r.teams[0].titlePct!).toBeGreaterThan(r.teams[1].titlePct!)
    expect(r.teams[0].playoffPct!).toBeGreaterThan(0.8)
    expect(r.teams[3].playoffPct!).toBeLessThan(0.1)
    expect(r.teams.reduce((s, t) => s + t.titlePct!, 0)).toBeCloseTo(1, 5)
    expect(r.teams.reduce((s, t) => s + t.playoffPct!, 0)).toBeCloseTo(2, 5)
    expect(r.teams[0].positions.RB.rank).toBe(1)
  })

  it('is the same every time for the same seed', () => {
    expect(powerRankings(base)).toEqual(powerRankings(base))
  })

  it('simulated power sits below the raw projection: injuries and calibration cost points', () => {
    const top = powerRankings(base).teams[0]
    expect(top.power).toBeLessThan(42)
    expect(top.power).toBeGreaterThan(30)
  })

  it('a waiver streamer props up a thin roster', () => {
    const lone = { ...base, teams: [team(1, ['a1']), team(2, ['b1', 'b2'])], playoffTeams: 2 }
    const without = powerRankings(lone).teams.find((t) => t.rosterId === 1)!.power
    const withOne = powerRankings({ ...lone, replacement: () => 7 }).teams.find((t) => t.rosterId === 1)!.power
    expect(withOne).toBeGreaterThan(without + 4)
  })

  it('counts the median game and the record already banked', () => {
    const r = powerRankings({ ...base, medianGame: true, teams: [team(1, ['a1', 'a2'], 10, 12), ...base.teams.slice(1)] })
    const t1 = r.teams.find((t) => t.rosterId === 1)!
    expect(t1.projected!.wins + t1.projected!.losses).toBeCloseTo(22 + 6, 5)
    expect(t1.projected!.wins).toBeGreaterThan(14)
  })

  it('drops the odds once the playoffs are underway', () => {
    const r = powerRankings({ ...base, weeks: [16, 17], playoffRounds: [[15], [16]] })
    expect(r.teams[0].playoffPct).toBeNull()
  })

  it("doesn't take this week's big games for how strong a team is from here", () => {
    // Perine, Week 16 of 2026: 31.6 points, then projected for 8.9.
    const points: PowerInput['points'] = (id, w) => (id === 'a2' ? (w === 12 ? 31.6 : 8.9) : (pts[id] ?? 0))
    const of = (live: PowerInput['live']) => powerRankings({ ...base, weeks: [12, 13], points, live }).teams.find((t) => t.rosterId === 1)!
    for (const live of [
      { week: 12, banked: { 1: 31.6 }, open: { 1: ['RB'] }, started: ['a2'] },
      { week: 12, banked: {}, open: {}, started: [], fixed: { a2: 31.6 } },
    ] as PowerInput['live'][]) {
      const t = of(live)
      expect(t.core.map((c) => c.id)).toEqual(['a1', 'a2'])
      expect(t.core[1].avg).toBeCloseTo(8.9 * 0.96, 1)
      expect(t.positions.RB.value).toBeCloseTo((24 + 8.9) * 0.96, 1)
      expect(t.power).toBeLessThan((24 + 8.9) * 0.96)
      expect(t.weekly[0]).toBeGreaterThan(t.weekly[1] + 10)
    }
  })

  it('reads lineup depth and playoff rounds from the league', () => {
    expect(positionDepth(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX'])).toEqual({ QB: 2, RB: 3, WR: 3, TE: 2 })
    expect(playoffRounds({ playoff_week_start: 15, playoff_teams: 6 })).toEqual([[15], [16], [17]])
    expect(playoffRounds({ playoff_week_start: 14, playoff_teams: 4, playoff_round_type: 1 })).toEqual([[14], [15, 16]])
  })

  it('takes the second-best free agent as the streamer', () => {
    const repl = replacementLevels([12], ['x', 'y', 'z'], (id) => ({ x: 9, y: 7, z: 5 })[id] ?? 0, () => 'K')
    expect(repl(12, 'K')).toBe(7)
    expect(repl(12, 'QB')).toBe(0)
  })
})

describe('injuries in the simulation', () => {
  // One RB slot, one team that matters: `star` projects for 20 a week, calibrated to 19.2.
  const run = (over: Partial<PowerInput>) =>
    powerRankings({
      teams: [team(1, ['star']), team(2, ['other'])], slots: ['RB'], weeks: [15, 16], points: () => 20,
      posOf: () => 'RB', positionsOf: () => ['RB'], replacement: () => 0, schedule: new Map(),
      playoffStart: 15, playoffTeams: 2, playoffRounds: [[15], [16]], medianGame: false, bestBall: false,
      sims: 20_000, seed: 11, ...over,
    }).teams.find((t) => t.rosterId === 1)!
  const hurt = (injury: string, missed: number, played = false, ahead = 2) => {
    const start = injuryStart({ id: 'star', pos: 'RB', injury } as Player, missed, { started: played, played })!
    return { star: { first: start.first, missed: start.missed, ir: start.ir, ahead: outlook(start, 'RB', ahead) } }
  }

  it("takes this week's projection as it stands, and lets injuries happen after it", () => {
    const t = run({})
    // About 10 of spread over 20,000 seasons: a standard error of 0.07.
    expect(Math.abs(t.weekly[0] - 19.2)).toBeLessThan(0.3)
    // 6% of healthy backs miss the week after.
    expect(Math.abs(t.weekly[1] - 19.2 * 0.94)).toBeLessThan(0.3)
    // A Questionable tag has already cut the projection; it isn't cut again.
    expect(Math.abs(run({ points: (_, w) => (w === 15 ? 15 : 20) }).weekly[0] - 14.4)).toBeLessThan(0.3)
  })

  it('sits an Out player this week and brings him back at the measured rate', () => {
    const t = run({ injured: hurt('Out', 1) })
    expect(t.weekly[0]).toBe(0)
    // 35% to play, at 95% of himself.
    expect(Math.abs(t.weekly[1] - 19.2 * 0.35 * 0.95)).toBeLessThan(0.3)
  })

  it("starts with this week's game for a player only out of the last one", () => {
    const h = hurt('Out', 1)
    const carried = Object.fromEntries(Object.entries(h).map(([id, x]) => [id, { ...x, carried: true }]))
    expect(Math.abs(run({ injured: carried }).weekly[0] - 19.2 * 0.35 * 0.95)).toBeLessThan(0.3)
  })

  it('starts with the next game once Sleeper has scored the week', () => {
    const scored = { weeks: [16, 17], playoffStart: 16, playoffRounds: [[16], [17]], scored: true }
    // Out this week: the 35% is for Week 16, the first week left.
    expect(Math.abs(run({ ...scored, injured: hurt('Out', 1) }).weekly[0] - 19.2 * 0.35 * 0.95)).toBeLessThan(0.3)
    // Hurt during the game just scored: 39% to play the next one, at 70%.
    expect(Math.abs(run({ ...scored, injured: hurt('Out', 0, true) }).weekly[0] - 19.2 * 0.39 * 0.7)).toBeLessThan(0.3)
    // Healthy: that week is a week away, so it carries the usual risk.
    expect(Math.abs(run(scored).weekly[0] - 19.2 * 0.94)).toBeLessThan(0.3)
  })

  it('rates positions and best players on the odds they play', () => {
    const teams = [team(1, ['star', 'spare']), team(2, ['other'])]
    const points = (id: string, w: number) => (id === 'spare' ? 8 : id === 'star' && w === 15 ? 0 : 20)
    const t = run({ teams, points, weeks: [15, 16, 17], playoffRounds: [[15], [16, 17]], injured: hurt('IR', 6) })
    // On IR he's 10% to play the next week and 19% the one after: the healthy spare is worth more.
    expect(t.core.map((c) => c.id)).toEqual(['spare', 'star'])
    expect(t.core[1].avg).toBeLessThan(3)
    expect(t.positions.RB.value).toBeCloseTo(8 * 0.96, 1)
  })
})

describe('finalPlaces', () => {
  const bracket = (w: number | null, l: number | null): BracketMatch[] => [
    { m: 1, r: 1, t1: 1, t2: 4, w: 1, l: 4 },
    { m: 2, r: 1, t1: 2, t2: 3, w: 3, l: 2 },
    { p: 1, m: 3, r: 2, t1: 1, t2: 3, w, l },
    { p: 3, m: 4, r: 2, t1: 4, t2: 2, w: 2, l: 4 },
  ]
  it('reads the finish off the bracket once the final is decided', () => {
    expect([...finalPlaces(bracket(3, 1))!].sort((a, b) => a[1] - b[1])).toEqual([[3, 1], [1, 2], [2, 3], [4, 4]])
  })
  it('has none while the final is open, or without a bracket', () => {
    expect(finalPlaces(bracket(null, null))).toBeNull()
    expect(finalPlaces([])).toBeNull()
  })
})

describe('trade history', () => {
  const start = Date.parse('2026-09-09T00:00:00Z')
  const day = 24 * 3600 * 1000
  const trade = (over: Partial<RawTrade>): RawTrade => ({
    transaction_id: 't', type: 'trade', status: 'complete', status_updated: start + 15 * day, created: 0, leg: 3,
    roster_ids: [1, 2], adds: { star: 1, dud: 2 }, drops: { star: 2, dud: 1 }, draft_picks: [], waiver_budget: [], ...over,
  })
  const ctx: HistoryCtx = {
    currentWeek: 6,
    endWeek: 8,
    // star was projected 10 at the time and has since broken out; dud was projected 18 and got hurt
    projected: (id, w) => (id === 'star' ? (w < 6 ? 10 : 20) : w < 6 ? 18 : 0),
    actual: (id, w) => (id === 'star' ? 22 : w === 3 ? 15 : null),
    replacement: () => 8,
    posOf: () => 'WR',
    seasonStart: start,
  }

  it('dates a trade to the first week its players count', () => {
    expect(tradeWeek(trade({}), start)).toBe(3) // Thursday of Week 3
    expect(tradeWeek(trade({ status_updated: start + 19 * day }), start)).toBe(4) // Monday: Week 3 is gone
    expect(tradeWeek(trade({ status_updated: start - 1000 }), start)).toBe(1)
    expect(tradeWeek(trade({}), null)).toBe(3)
  })

  it('grades the deal on the day and as it stands, and flags a flip', () => {
    const e = gradeTrade(trade({}), ctx)
    expect(e.weeks).toEqual([3, 4, 5, 6, 7, 8])
    const [one, two] = e.sides
    // then: star (10 - 8) x 6 = 12, dud (18 - 8) x 6 = 60
    expect(one.thenNet).toBe(-48)
    expect(e.winnerThen).toBe(2)
    // now: star 3 x 14 banked + 3 x 12 ahead = 78, dud 7 banked
    expect(one.gets[0]).toMatchObject({ id: 'star', scored: 66, games: 3, banked: 42, ahead: 36, nowValue: 78 })
    expect(two.gets[0]).toMatchObject({ id: 'dud', scored: 15, games: 1, nowValue: 7 })
    expect(e.winnerNow).toBe(1)
    expect(e.marginNow).toBe(71)
    expect(e.flipped).toBe(true)
    expect(one.curve).toEqual([14, 28, 42, 54, 66, 78])
    expect(traderBoard([e])[0]).toMatchObject({ rosterId: 1, won: 1, nowNet: 71, thenNet: -48 })
  })

  it('counts the games a traded player missed as luck, separately from the deal', () => {
    const e = gradeTrade(trade({}), ctx)
    const [one, two] = e.sides
    // dud was dealt at 10 over replacement a week, played Week 3, then missed 4-5 and is out for 6-8
    expect(two.gets[0]).toMatchObject({ id: 'dud', missed: 5, injuryLoss: 50 })
    expect(one.gets[0]).toMatchObject({ id: 'star', missed: 0, injuryLoss: 0 })
    expect(two.injury).toBe(-50)
    expect(one.injury).toBe(50)
    // Team 1 is up 71, 50 of it because the player it gave away got hurt.
    // On the day it was a 48-point loss; star's breakout is the read (+69); the rest is the injury.
    expect(traderBoard([e])[0]).toMatchObject({ rosterId: 1, nowNet: 71, thenNet: -48, read: 69, injury: 50, sharp: 21 })
    // A bye isn't a missed game.
    const bye: HistoryCtx = { ...ctx, projected: (id, w) => (w === 4 ? null : ctx.projected(id, w)) }
    expect(gradeTrade(trade({}), bye).sides[1].gets[0].missed).toBe(4)
  })

  it('ranks managers as traders on sharp points per deal, with their records', () => {
    // One flipped deal: team 1 lost it on the day (-48), is up 71 now, 50 of that the other side's injury.
    const flipped = gradeTrade(trade({}), ctx)
    // And one fleece: team 1 takes team 3 on the day and it holds.
    const steady: HistoryCtx = { ...ctx, projected: (id) => (id === 'star' ? 20 : 9), actual: (id) => (id === 'star' ? 20 : 9) }
    const fleece = gradeTrade(trade({ transaction_id: 'f', roster_ids: [1, 3], adds: { star: 1, dud: 3 }, drops: { star: 3, dud: 1 } }), steady)
    const [first, ...rest] = traderRankings([flipped, fleece])
    expect(first).toMatchObject({ rosterId: 1, rank: 1, trades: 2, grade: 'A', fleeces: 1, fleeced: 0 })
    expect(first.now).toEqual({ won: 2, lost: 0, even: 0 })
    expect(first.day).toEqual({ won: 1, lost: 1, even: 0 })
    expect(first.best!.tradeId).toBe('f')
    expect(first.worst).toBeNull()
    // Team 2 won its deal on the day and is behind in it now, but only by 21 once the injury is taken out.
    const two = rest.find((r) => r.rosterId === 2)!
    expect(two).toMatchObject({ sharp: -21, perDeal: -21, grade: 'F', fleeced: 0 })
    expect(two.day).toEqual({ won: 1, lost: 0, even: 0 })
    // Team 3 was fleeced and sits last.
    expect(rest[rest.length - 1]).toMatchObject({ rosterId: 3, fleeced: 1, grade: 'F' })
    expect(rest[rest.length - 1].worst!.tradeId).toBe('f')
  })

  it('stops counting a player for a deal once he is flipped in a later one', () => {
    // Team 1 gets star in Week 3 and sends him to team 3 before Week 5.
    const first = trade({})
    const flip = trade({ transaction_id: 'u', status_updated: start + 29 * day, roster_ids: [1, 3], adds: { star: 3 }, drops: { star: 1 } })
    const fade: HistoryCtx = { ...ctx, projected: () => 18, actual: (id, w) => (id === 'star' ? (w < 5 ? 22 : 2) : 18) }
    const alone = gradeTrade(first, fade).sides[0].gets[0]
    const chained = gradeTrade(first, fade, [first, flip]).sides[0].gets[0]
    // Without the flip he's charged with the collapse: 14 + 14 banked, a dud in Week 5 that
    // counts against him (he was projected to start: 2 - 8 = -6), 10 a week ahead.
    expect(alone.nowValue).toBe(52)
    // With it: 28 banked while held, plus the 40 he was worth on the way out (10 a week x 4).
    expect(chained.flip).toEqual({ week: 5, value: 40 })
    expect(chained.nowValue).toBe(68)
    expect(chained.games).toBe(2)
    // The later deal is graded from Week 5 on its own.
    expect(gradeTrade(flip, fade, [first, flip]).week).toBe(5)
  })

  it('stops counting a player the new team dropped, and says so', () => {
    const first = trade({})
    // Team 1 cuts star before Week 5 for a waiver pickup; he scores for someone else afterwards.
    const cut = trade({ transaction_id: 'w', type: 'waiver', status_updated: start + 29 * day, roster_ids: [1], adds: { other: 1 }, drops: { star: 1 } })
    const g = gradeTrade(first, ctx, [first], [cut]).sides[0].gets[0]
    expect(g.dropped).toBe(5)
    expect(g.flip).toBeNull()
    // Two games held at 14 over replacement; nothing after the cut (he'd have been worth 78 kept).
    expect(g).toMatchObject({ games: 2, banked: 28, ahead: 0, nowValue: 28, injuryLoss: 0 })
    // Somebody else's drop of him, or a drop before the trade, changes nothing.
    const other = trade({ transaction_id: 'x', type: 'free_agent', status_updated: start + 29 * day, roster_ids: [3], adds: null, drops: { star: 3 } })
    const early = trade({ transaction_id: 'y', type: 'free_agent', status_updated: start + 2 * day, roster_ids: [1], adds: null, drops: { star: 1 } })
    expect(gradeTrade(first, ctx, [first], [other, early]).sides[0].gets[0]).toMatchObject({ dropped: null, nowValue: 78 })
  })

  it('counts the markdown on a player sold while hurt as injury luck', () => {
    const first = trade({})
    const flip = trade({ transaction_id: 'u', status_updated: start + 29 * day, roster_ids: [1, 3], adds: { star: 3 }, drops: { star: 1 } })
    // star: 18 a week when dealt, hurt from Week 5, back for Week 8 only.
    const hurt: HistoryCtx = {
      ...ctx,
      projected: (id, w) => (id === 'star' ? (w < 5 || w === 8 ? 18 : 0) : 18),
      actual: (id, w) => (id === 'star' ? (w < 5 ? 18 : null) : 18),
    }
    const g = gradeTrade(first, hurt, [first, flip]).sides[0].gets[0]
    // Sold for one game's worth (10) where four were expected (40): 30 of markdown.
    expect(g.flip).toEqual({ week: 5, value: 10 })
    expect(g.injuryLoss).toBe(30)
    expect(g.missed).toBe(0)
  })

  it('values a player dealt while hurt from the week he is back', () => {
    const hurt: HistoryCtx = { ...ctx, projected: (_, w) => (w >= 6 ? 16 : 0), actual: () => null }
    const e = gradeTrade(trade({ adds: { star: 1 }, drops: { star: 2 } }), hurt)
    expect(e.sides[0].gets[0]).toMatchObject({ thenRate: 16, thenValue: 24, nowValue: 24 })
  })

  it('carries FAAB and picks without pricing them', () => {
    const e = gradeTrade(
      trade({
        waiver_budget: [{ sender: 1, receiver: 2, amount: 20 }],
        draft_picks: [{ season: '2027', round: 2, roster_id: 1, previous_owner_id: 1, owner_id: 2 }],
      }),
      ctx,
    )
    expect(e.sides[0].faab).toBe(-20)
    expect(e.sides[1].picks).toEqual(['2027 Rd 2'])
  })

  it('prices FAAB from what paid claims returned, by weeks of season left', () => {
    const claims = Array.from({ length: 10 }, () => ({ bid: 10, weeksLeft: 10, value: 20 }))
    expect(faabRate(claims)).toBeCloseTo(0.2, 6) // 200 points over 1,000 dollar-weeks
    expect(faabRate(claims.slice(0, 3))).toBe(0) // too little spending to judge by
    const e = gradeTrade(trade({ waiver_budget: [{ sender: 1, receiver: 2, amount: 20 }] }), { ...ctx, faabValue: () => 0.5 })
    expect(e.sides[1].faabValue).toBe(10)
    expect(e.sides[0].thenNet).toBe(-58)
    expect(e.sides[0].nowNet).toBe(61)
  })

  it('sorts deals into bad-then-bad-now, flipped, aged and washed out', () => {
    expect(gradeTrade(trade({}), ctx).kind).toBe('flipped')
    const steady: HistoryCtx = { ...ctx, projected: (id) => (id === 'star' ? 20 : 9), actual: (id) => (id === 'star' ? 20 : 9) }
    const robbery = gradeTrade(trade({}), steady)
    expect(robbery).toMatchObject({ kind: 'robbery', winnerThen: 1, winnerNow: 1 })
    const level: HistoryCtx = { ...ctx, projected: (_, w) => (w < 6 ? 12 : 12), actual: (id) => (id === 'star' ? 30 : 12) }
    expect(gradeTrade(trade({}), level)).toMatchObject({ kind: 'aged', winnerThen: null, winnerNow: 1 })
  })

  it('keeps the labels proportionate and never contradictory', () => {
    // A small lead that holds is "still ahead", not a fleece: 9.5 v 8 over six weeks is a 9-point gap.
    const slight: HistoryCtx = { ...ctx, projected: (id) => (id === 'star' ? 9.5 : 8), actual: (id) => (id === 'star' ? 9.5 : 8) }
    expect(gradeTrade(trade({}), slight)).toMatchObject({ kind: 'held', winnerThen: 1, winnerNow: 1 })
    // Under a point a week it isn't a lead at all.
    const hair: HistoryCtx = { ...ctx, projected: (id) => (id === 'star' ? 8.9 : 8), actual: (id) => (id === 'star' ? 8.9 : 8) }
    expect(gradeTrade(trade({}), hair)).toMatchObject({ kind: 'even', winnerNow: null })
    // Both hauls beat what they were dealt for, but one side is miles ahead: that's a fleece, not a win-win.
    const both: HistoryCtx = { ...ctx, projected: (id, w) => (w < 6 ? (id === 'star' ? 20 : 10) : id === 'star' ? 34 : 14), actual: (id) => (id === 'star' ? 34 : 14) }
    const e = gradeTrade(trade({}), both)
    expect(e.sides.every((x) => x.haulMove >= 15)).toBe(true)
    expect(e.kind).toBe('robbery')
    expect(e.mood).toBeNull()
  })

  it('calls a win-win when both hauls beat what they were dealt for, a lose-lose when both miss', () => {
    const boom: HistoryCtx = { ...ctx, projected: (_, w) => (w < 6 ? 10 : 20), actual: () => 22 }
    expect(gradeTrade(trade({}), boom).mood).toBe('win-win')
    const bust: HistoryCtx = { ...ctx, projected: (_, w) => (w < 6 ? 18 : 0), actual: () => null }
    expect(gradeTrade(trade({}), bust).mood).toBe('lose-lose')
    expect(gradeTrade(trade({}), ctx).mood).toBeNull() // one haul up, one down
  })

  it('sets aside trades the commissioner reversed', () => {
    const deal = trade({ transaction_id: 'a', status_updated: 100 })
    const again = trade({ transaction_id: 'b', status_updated: 300 })
    const undo = trade({ transaction_id: 'c', type: 'commissioner', status_updated: 200, adds: { star: 2, dud: 1 }, drops: { star: 1, dud: 2 } })
    const unrelated = trade({ transaction_id: 'd', type: 'commissioner', status_updated: 250, adds: { star: 2 }, drops: null })
    const { kept, reversed } = splitReversed([deal, again], [undo, unrelated])
    expect(reversed.map((t) => t.transaction_id)).toEqual(['a'])
    expect(kept.map((t) => t.transaction_id)).toEqual(['b'])
  })

  it('sets replacement just past what the league starts', () => {
    const rates = Array.from({ length: 30 }, (_, i) => ({ pos: 'QB', rate: 30 - i }))
    // 10 teams x 1 QB x 1.5 = the 16th-ranked QB
    expect(replacementByPosition(rates, ['QB', 'RB'], 10)('QB')).toBe(15)
  })
})
