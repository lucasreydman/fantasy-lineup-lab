import type { Player } from './types'
import { makeScorer, type PointsFn } from './scoring'
import { injuryStart, missedGames, outlook, stepAvailability, withAvailability } from './availability'
import { describe, expect, it, vi } from 'vitest'
import { playoffWeeks, tradesOpen } from './season'
import { optimizeLineup, rosterLimit } from './lineup'
import { scoreStats } from './scoring'
import { emptyPlan, evaluateTeam, moveTags, planPickups, type EvalContext, type TeamEnv, type TeamPlan } from './trade'
import type { Team } from './types'
import { freeAgentShortlist } from './waivers'
import { restOfWeek } from './week.fixture'

const p = (id: string, pos: string, points: number) => ({ id, positions: [pos], points })

describe('optimizeLineup', () => {
  it('fills fixed slots then flex with the best leftover', () => {
    const lu = optimizeLineup(
      ['QB', 'RB', 'WR', 'TE', 'FLEX'],
      [p('qb', 'QB', 20), p('rb1', 'RB', 15), p('rb2', 'RB', 12), p('wr1', 'WR', 14), p('te', 'TE', 8), p('wr2', 'WR', 9)],
    )
    expect(lu.slots.map((s) => s.playerId)).toEqual(['qb', 'rb1', 'wr1', 'te', 'rb2'])
    expect(lu.bench).toEqual(['wr2'])
    expect(lu.total).toBe(69)
  })

  it('beats greedy on overlapping flexes', () => {
    // Greedy filling W/T first with the WR (18) leaves W/R to the bad RB.
    const lu = optimizeLineup(
      ['WRRB_FLEX', 'REC_FLEX'],
      [p('wr', 'WR', 18), p('te', 'TE', 10), p('rb', 'RB', 3)],
    )
    expect(lu.total).toBe(28)
  })

  it('starts a 0-point player over leaving a slot empty, and leaves it empty when nobody fits', () => {
    const lu = optimizeLineup(['TE', 'K'], [p('te', 'TE', 0)])
    expect(lu.slots[0].playerId).toBe('te')
    expect(lu.slots[1].playerId).toBeNull()
  })

  it('orders same-type slots by projection', () => {
    const lu = optimizeLineup(['RB', 'RB'], [p('a', 'RB', 5), p('b', 'RB', 11)])
    expect(lu.slots.map((s) => s.playerId)).toEqual(['b', 'a'])
  })
})

describe('scoring', () => {
  it('dots stats with scoring settings', () => {
    expect(scoreStats({ rec: 5, rec_yd: 80, rec_td: 1, unknown: 9 }, { rec: 1, rec_yd: 0.1, rec_td: 6 })).toBe(19)
  })
  it('roster limit ignores IR and taxi', () => {
    expect(rosterLimit(['QB', 'RB', 'BN', 'BN', 'IR', 'TAXI'])).toBe(4)
  })
})

describe('evaluateTeam', () => {
  const pos: Record<string, string> = {
    qb: 'QB', rb1: 'RB', rb2: 'RB', rb3: 'RB', wr1: 'WR', wr2: 'WR', wrX: 'WR', star: 'WR', hurt: 'RB', late: 'WR', fa1: 'RB', fa2: 'WR',
  }
  const pts: Record<string, number> = { qb: 20, rb1: 15, rb2: 12, rb3: 4, wr1: 14, wr2: 9, wrX: 2, star: 25, hurt: 0, fa1: 8, fa2: 3 }
  const points = (id: string, week: number) => {
    if (id === 'star' && week === 2) return 0 // bye
    if (id === 'late') return week >= 3 ? 16 : 0 // back from injury in week 3
    return pts[id] ?? 0
  }
  const view: EvalContext = { slots: ['QB', 'RB', 'WR', 'FLEX'], limit: 6, weeks: [1, 2], points, positionsOf: (id) => [pos[id]] }
  const team: Team = {
    rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 },
    active: ['qb', 'rb1', 'rb2', 'rb3', 'wr1', 'wr2'], reserve: [], taxi: [],
  }
  const env = (over: Partial<TeamEnv> = {}): TeamEnv => ({
    view,
    decide: { ...view, weeks: [1, 2, 3, 4, 5] },
    irSlots: 0,
    irEligible: () => false,
    pool: [],
    posOf: (id) => pos[id],
    ...over,
  })
  const plan = (p: Partial<TeamPlan>): TeamPlan => ({ ...emptyPlan(), ...p })

  it('2-for-1: elevates a bench player and fills the open spot with the best pickup', () => {
    const ev = evaluateTeam(team, plan({ incoming: ['star'], outgoing: ['rb1', 'wr1'] }), env({ pool: ['fa1', 'fa2'] }))
    expect(ev.drops).toEqual([])
    expect(ev.autoAdds).toEqual(['fa1']) // fa1 starts over rb3; fa2 would never start
    expect(ev.rosterAfter).toHaveLength(6)
    const wk1 = ev.weeks[0]
    const tags = moveTags(wk1, ev.incoming)
    expect(tags.get('star')).toBe('acquired')
    expect(tags.get('wr2')).toBe('elevated')
  })

  it('a declined pickup is skipped for the next best', () => {
    const ev = evaluateTeam(team, plan({ incoming: ['star'], outgoing: ['rb1', 'wr1'], declined: ['fa1'] }), env({ pool: ['fa1', 'fa2'] }))
    expect(ev.autoAdds).not.toContain('fa1')
  })

  it('1-for-2: cuts the least valuable player, never the one just acquired', () => {
    const ev = evaluateTeam(team, plan({ incoming: ['star', 'wrX'], outgoing: ['wr2'] }), env())
    expect(ev.autoDrops).toEqual(['rb3'])
  })

  it('judges cuts on rest of season, not the weeks on screen', () => {
    // 'late' scores 0 in the viewed weeks but 16 from week 3 on: rb3 goes, not him.
    const roster: Team = { ...team, active: [...team.active.slice(0, 5), 'late'] }
    const ev = evaluateTeam(roster, plan({ incoming: ['star'], outgoing: [] }), env())
    expect(ev.autoDrops).toEqual(['rb3'])
  })

  it('plans a pickup through an open IR slot before cutting anyone, only when the league takes his tag', () => {
    // Full roster, one bench player ruled out this week and done for the horizon.
    const roster: Team = { ...team, active: [...team.active.slice(0, 5), 'hurt'] }
    // A receiver who'd start at flex over rb2 (12).
    pos.fa3 = 'WR'
    pts.fa3 = 13
    const freeAgent = { ...env(), decide: view }
    const withSlot = planPickups(roster, ['fa3'], { ...freeAgent, irSlots: 1, irEligible: (id) => id === 'hurt' })
    expect(withSlot[0]).toMatchObject({ id: 'fa3', drops: [], toIr: ['hurt'] })
    // A league whose IR slots don't take "Out": the room has to come from a cut.
    const noSlot = planPickups(roster, ['fa3'], { ...freeAgent, irSlots: 1, irEligible: () => false })
    expect(noSlot[0].drops).toHaveLength(1)
    expect(noSlot[0].toIr).toEqual([])
  })

  it('stashes an IR-eligible player instead of cutting someone', () => {
    const roster: Team = { ...team, active: [...team.active.slice(0, 5), 'hurt'] }
    const ev = evaluateTeam(
      roster,
      plan({ incoming: ['star'], outgoing: [] }),
      env({ irSlots: 1, irEligible: (id) => id === 'hurt' }),
    )
    expect(ev.autoIr).toEqual(['hurt'])
    expect(ev.drops).toEqual([])
    expect(ev.irAfter).toEqual(['hurt'])
  })

  it('cuts a player with no NFL team before a stash who also projects nothing', () => {
    // Both project 0 and never start; the stash comes first on the roster.
    const roster: Team = { ...team, active: [...team.active.slice(0, 4), 'stash', 'cut'] }
    pos.stash = pos.cut = 'WR'
    const ctx = { ...view, noTeam: (id: string) => id === 'cut' }
    expect(evaluateTeam(roster, plan({ incoming: ['star'] }), env({ view: ctx, decide: ctx })).autoDrops).toEqual(['cut'])
  })

  it('respects manual drops and keeps', () => {
    expect(evaluateTeam(team, plan({ incoming: ['star', 'wrX'], outgoing: ['wr2'], drops: ['wrX'] }), env()).autoDrops).toEqual([])
    const kept = evaluateTeam(team, plan({ incoming: ['star', 'wrX'], outgoing: ['wr2'], keeps: ['rb3'] }), env())
    expect(kept.autoDrops).not.toContain('rb3')
  })
})

describe('IR returns', () => {
  // 'rice' is out now (IR-eligible) and back from week 3; 'fine' sits on IR but is healthy.
  const pos: Record<string, string> = { qb: 'QB', rb1: 'RB', rb2: 'RB', wr1: 'WR', wr2: 'WR', wr3: 'WR', rice: 'WR', fine: 'WR', x: 'WR' }
  const pts: Record<string, number> = { qb: 20, rb1: 15, rb2: 12, wr1: 14, wr2: 9, wr3: 2, fine: 11, x: 1 }
  const points = (id: string, week: number) => (id === 'rice' ? (week >= 3 ? 16 : 0) : pts[id] ?? 0)
  const view: EvalContext = { slots: ['QB', 'RB', 'WR', 'FLEX'], limit: 6, weeks: [1, 2, 3, 4], points, positionsOf: (id) => [pos[id]] }
  const team: Team = {
    rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 },
    active: ['qb', 'rb1', 'rb2', 'wr1', 'wr2', 'wr3'], reserve: ['rice'], taxi: [],
  }
  const env = (over: Partial<TeamEnv> = {}): TeamEnv => ({
    view, decide: view, irSlots: 2, irEligible: (id) => id === 'rice', pool: [], posOf: (id) => pos[id], ...over,
  })

  it('a player you get back anyway is not credited to the trade', () => {
    const ev = evaluateTeam(team, emptyPlan(), env())
    expect(ev.returns).toEqual([{ id: 'rice', week: 3, drop: 'wr3' }])
    expect(ev.delta).toBe(0)
    // He starts once he's back, in both the before and after lineups.
    expect(ev.weeks[2].before.slots.some((s) => s.playerId === 'rice')).toBe(true)
  })

  it('a long shot to return cuts nobody, and comes back later if his odds improve', () => {
    // 'rice' may play from week 2, but at odds that make him worth less than wr3 until week 4.
    const odds = (late: number): PointsFn => (id, week) => (id === 'rice' ? [0, 0.5, 0.5, late][week - 1] : pts[id] ?? 0)
    const at = (late: number, over: Partial<Team> = {}) => {
      const ctx = { ...view, points: odds(late) }
      return evaluateTeam({ ...team, ...over }, emptyPlan(), env({ view: ctx, decide: ctx })).returns
    }
    expect(at(0.5)).toEqual([])
    expect(at(0.5, { active: team.active.slice(0, 5) })).toEqual([{ id: 'rice', week: 2, drop: null }])
    expect(at(16)).toEqual([{ id: 'rice', week: 4, drop: 'wr3' }])
  })

  it('trading away a player on IR costs the weeks he would have started', () => {
    const ev = evaluateTeam(team, { ...emptyPlan(), outgoing: ['rice'] }, env())
    expect(ev.weeks[0].after.total - ev.weeks[0].before.total).toBe(0)
    expect(ev.delta).toBeLessThan(0)
    expect(ev.weeks[2].after.slots.some((s) => s.playerId === 'rice')).toBe(false)
  })

  it('an injured player received and stashed on IR still counts from his return', () => {
    const roster: Team = { ...team, reserve: [] }
    const ev = evaluateTeam(roster, { ...emptyPlan(), incoming: ['rice'] }, env())
    expect(ev.autoIr).toEqual(['rice'])
    expect(ev.returns.map((r) => r.id)).toEqual(['rice'])
    expect(ev.delta).toBeGreaterThan(0)
  })

  it('a healthy player on IR comes off now, cutting the cheapest', () => {
    const roster: Team = { ...team, reserve: ['fine'] }
    const ev = evaluateTeam(roster, emptyPlan(), env())
    expect(ev.autoActivations).toEqual(['fine'])
    expect(ev.autoDrops).toEqual(['wr3'])
    expect(ev.rosterAfter).toContain('fine')
  })

  it('a healthy player leaves his IR slot to a bench player who is out, and nobody is cut', () => {
    const roster: Team = { ...team, active: ['qb', 'rb1', 'rb2', 'wr1', 'wr2', 'rice'], reserve: ['fine'] }
    const ev = evaluateTeam(roster, emptyPlan(), env({ irSlots: 1 }))
    expect(ev).toMatchObject({ autoActivations: ['fine'], autoIr: ['rice'], drops: [], irAfter: ['rice'] })
  })

  it('reports every cut of a pickup, apart from the moves the roster needs anyway', () => {
    // Activating 'fine' costs wr3 whatever else happens; the pickup costs wr2 on top.
    const roster: Team = { ...team, reserve: ['fine'] }
    pos.fa = 'RB'
    pts.fa = 13
    const [pick] = planPickups(roster, ['fa'], env({ irSlots: 1 }))
    expect(pick.ev.anyway).toEqual({ activations: ['fine'], toIr: [], drops: ['wr3'] })
    expect(pick).toMatchObject({ id: 'fa', drops: ['wr2'], toIr: [], net: 4 })
    expect(pick.ev.drops).toEqual(['wr3', 'wr2'])
  })

  it('a healthy player on IR who is the least use to the team is dropped, not activated over someone better', () => {
    const weak: PointsFn = (id) => (id === 'fine' ? 1 : pts[id] ?? 0)
    const ctx = { ...view, points: weak }
    const ev = evaluateTeam({ ...team, reserve: ['fine'] }, emptyPlan(), env({ view: ctx, decide: ctx }))
    expect(ev.anyway).toEqual({ activations: [], toIr: [], drops: ['fine'] })
    expect(ev.rosterAfter).toEqual(team.active)
    expect(ev.irAfter).toEqual([])
  })

  it('keeping a player on IR skips his return', () => {
    const ev = evaluateTeam(team, { ...emptyPlan(), declined: ['rice'] }, env())
    expect(ev.returns).toEqual([])
  })
})

describe('pickups at a position that has its starters', () => {
  // One defense, one kicker: a better one takes the first one's place, unless holding both adds more.
  const pos: Record<string, string> = { qb: 'QB', rb: 'RB', d1: 'DEF', d2: 'DEF', d3: 'DEF', k1: 'K', k2: 'K' }
  const pts: Record<string, number[]> = {
    qb: [20, 20], rb: [10, 10], d1: [7, 7], d2: [11, 17], d3: [9, 0], k1: [0, 8], k2: [9, 8],
  }
  const ctx = (over: Partial<EvalContext> = {}): EvalContext => ({
    slots: ['QB', 'RB', 'K', 'DEF'], limit: 6, weeks: [16, 17],
    points: (id, w) => pts[id][w - 16], positionsOf: (id) => [pos[id]], ...over,
  })
  const env = (view = ctx(), over: Partial<TeamEnv> = {}): TeamEnv => ({
    view, decide: view, irSlots: 0, irEligible: () => false, pool: [], posOf: (id) => pos[id], ...over,
  })
  const team: Team = {
    rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 },
    active: ['qb', 'rb', 'd1', 'k1'], reserve: [], taxi: [],
  }

  it('replaces the defense even with open spots, counting later weeks at their measured share', () => {
    const [pick] = planPickups(team, ['d2'], env())
    // +4 this week, and 0.14 of +10 next week.
    expect(pick).toMatchObject({ id: 'd2', drops: ['d1'], net: 5.4 })
    expect(pick.ev.rosterAfter.filter((id) => pos[id] === 'DEF')).toEqual(['d2'])
  })

  it('counts the gain over a kicker on bye in full, and stashes a hurt one instead of cutting him', () => {
    expect(planPickups(team, ['k2'], env())[0]).toMatchObject({ drops: ['k1'], net: 9 })
    const hurt = planPickups(team, ['k2'], env(ctx(), { irSlots: 1, irEligible: (id) => id === 'k1' }))[0]
    expect(hurt).toMatchObject({ drops: [], toIr: ['k1'] })
  })

  it('adds a third QB who starts, and cuts whoever costs the lineup least for him', () => {
    pos.qb2 = pos.qb3 = 'QB'
    pts.qb2 = [15, 15]
    pts.qb3 = [25, 25]
    const deep = { ...team, active: [...team.active, 'qb2'] }
    const ids = (limit: number, over: Partial<TeamEnv> = {}) => planPickups(deep, ['qb3', 'd2'], env(ctx({ limit }), over)).map((x) => [x.id, x.drops, x.full])
    expect(ids(6)).toEqual([['qb3', [], false], ['d2', ['d1'], false]])
    expect(ids(5)[0]).toEqual(['qb3', ['qb2'], false])
    // The league's own limit is another matter: a QB goes, even with a spot open.
    expect(ids(6, { positionLimit: (p) => (p === 'QB' ? 2 : Infinity) })[0]).toEqual(['qb3', ['qb2'], true])
  })

  it('looks past this week: one who is better now and on bye next week never costs the other, but both fit an open spot', () => {
    expect(planPickups(team, ['d3'], env())[0]).toMatchObject({ drops: [], net: 2 })
    expect(planPickups(team, ['d3'], env(ctx({ limit: 4 })))).toEqual([])
    expect(planPickups(team, ['d3'], env(ctx({ weeks: [16] })))[0].net).toBe(2)
  })
})

describe('freeAgentShortlist', () => {
  it('asks again after a failed request instead of keeping an empty wire', async () => {
    const players = new Map([['fa', { id: 'fa', pos: 'RB', team: 'TB', injury: null } as Player]])
    const ask = () => freeAgentShortlist('2026', 16, new Set(), players, ['RB'], { rush_yd: 0.1 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    fetch.mockResolvedValueOnce({ ok: false, status: 503 })
    await expect(ask()).rejects.toThrow('503')
    fetch.mockResolvedValue({ ok: true, headers: new Headers(), json: async () => [{ player_id: 'fa', stats: { rush_yd: 50 } }, ...restOfWeek] })
    expect(await ask()).toEqual(['fa'])
    await ask()
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})

describe('bench order', () => {
  it('reads QB, RB, WR, TE, K, then by projection', () => {
    const lu = optimizeLineup(['FLEX'], [p('te', 'TE', 9), p('wr', 'WR', 8), p('k', 'K', 7), p('qb', 'QB', 3), p('rb2', 'RB', 4), p('rb1', 'RB', 6), p('star', 'WR', 30)])
    expect(lu.bench).toEqual(['qb', 'rb1', 'rb2', 'wr', 'te', 'k'])
  })
})

describe('playoffWeeks', () => {
  it('reads the bracket from league settings', () => {
    expect(playoffWeeks({ playoff_week_start: 15, playoff_teams: 6 })).toEqual({ start: 15, end: 17 })
    expect(playoffWeeks({ playoff_week_start: 14, playoff_teams: 6 })).toEqual({ start: 14, end: 16 })
    expect(playoffWeeks({ playoff_week_start: 15, playoff_teams: 4 })).toEqual({ start: 15, end: 16 })
    expect(playoffWeeks({ playoff_week_start: 15, playoff_teams: 4, playoff_round_type: 1 })).toEqual({ start: 15, end: 17 })
    expect(playoffWeeks({ playoff_week_start: 14, playoff_teams: 8, playoff_round_type: 2 })).toEqual({ start: 14, end: 18 })
    expect(playoffWeeks({})).toEqual({ start: 15, end: 17 })
  })
})

describe('evaluateTeam robustness', () => {
  it('a player already on the roster arriving again is counted once', () => {
    const view: EvalContext = { slots: ['RB'], limit: 3, weeks: [1], points: () => 5, positionsOf: () => ['RB'] }
    const team: Team = { rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 }, active: ['a', 'b'], reserve: [], taxi: [] }
    const ev = evaluateTeam(team, { ...emptyPlan(), incoming: ['a'] }, {
      view, decide: view, irSlots: 0, irEligible: () => false, pool: [], posOf: () => 'RB',
    })
    expect(ev.rosterAfter.filter((x) => x === 'a')).toHaveLength(1)
  })
})

describe('tradesOpen', () => {
  it('closes after the deadline week, when switched off, and once the league is done', () => {
    const league = (settings: Record<string, unknown>, status = 'in_season') => ({ status, settings })
    expect(tradesOpen(league({ trade_deadline: 12 }), 12)).toBe(true)
    expect(tradesOpen(league({ trade_deadline: 12 }), 15)).toBe(false)
    expect(tradesOpen(league({ trade_deadline: 99 }), 16)).toBe(true)
    expect(tradesOpen(league({ trade_deadline: 99, disable_trades: 1 }), 3)).toBe(false)
    expect(tradesOpen(league({ trade_deadline: 99 }, 'complete'), 17)).toBe(false)
  })
})

describe('injuryStart and outlook', () => {
  const player = (over: Partial<Player>): Player =>
    ({ id: 'x', first: 'A', last: 'B', pos: 'RB', positions: ['RB'], team: 'TB', injury: null, status: 'Active', practice: null, espnId: null, rank: null, bodyPart: null, injuryNotes: null, injuryStart: null, practiceNote: null, newsUpdated: null, ...over }) as Player
  const pre = { started: false, played: false }
  const hurtInGame = { started: true, played: true }

  it('leaves healthy and Questionable players alone', () => {
    expect(injuryStart(player({}), 1, pre)).toBeNull()
    expect(injuryStart(player({ injury: 'Questionable' }), 1, pre)).toBeNull()
  })

  it('a first game Out: the measured rate, moved by the injury', () => {
    expect(injuryStart(player({ injury: 'Out' }), 1, pre)!.first).toBeCloseTo(0.35, 2)
    for (const injury of ['Sus', 'NA', 'DNR']) expect(injuryStart(player({ injury }), 1, pre)!.first).toBeCloseTo(0.35, 2)
    expect(injuryStart(player({ injury: 'Out', pos: 'QB' }), 1, pre)!.first).toBeCloseTo(0.21, 2)
    expect(injuryStart(player({ injury: 'Out', bodyPart: 'Concussion' }), 1, pre)!.first).toBeCloseTo(0.35 * 1.34, 2)
    expect(injuryStart(player({ injury: 'Out', bodyPart: 'Ankle' }), 1, pre)!.first).toBeCloseTo(0.35 * 0.71, 2)
  })

  it('hurt in this week\'s game: the in-game rate for his injury, QBs about half', () => {
    expect(injuryStart(player({ injury: 'Out', bodyPart: 'Concussion' }), 0, hurtInGame)).toMatchObject({ first: 0.46, missed: 0 })
    expect(injuryStart(player({ injury: 'Out', bodyPart: 'Hamstring' }), 0, hurtInGame)!.first).toBeCloseTo(0.23, 2)
    expect(injuryStart(player({ injury: 'Out', pos: 'QB' }), 0, hurtInGame)!.first).toBeCloseTo(0.195, 3)
  })

  it('Out again after missing games comes back more often than a first miss; IR far less', () => {
    expect(injuryStart(player({ injury: 'Out' }), 3, pre)!.first).toBe(0.43)
    expect(injuryStart(player({ injury: 'Out' }), 5, pre)!.first).toBe(0.36)
    expect(injuryStart(player({ injury: 'IR', status: 'Injured Reserve' }), 6, pre)).toMatchObject({ first: 0.1, ir: true })
  })

  it('odds rise week by week, and the first game back after a long absence counts for less', () => {
    const start = injuryStart(player({ injury: 'Out' }), 4, pre)!
    const weeks = outlook(start, 'RB', 3)
    expect(weeks[0].plays).toBeCloseTo(0.36, 2)
    expect(weeks[1].plays).toBeGreaterThan(weeks[0].plays)
    expect(weeks[0].kept).toBeCloseTo(0.75, 2)
    // Week 2 mixes a first game back with second games back.
    expect(weeks[1].kept).toBeGreaterThan(0.75)
    expect(weeks[1].kept).toBeLessThan(0.83)
  })

  it('a concussion costs about a tenth in the game back; playing hurt costs more', () => {
    const conc = outlook(injuryStart(player({ injury: 'Out', bodyPart: 'Concussion' }), 1, pre)!, 'RB', 1)[0]
    expect(conc.kept).toBeCloseTo(0.9, 2)
    const hurt = outlook(injuryStart(player({ injury: 'Out', bodyPart: 'Ankle' }), 0, hurtInGame)!, 'RB', 1)[0]
    expect(hurt.kept).toBeCloseTo(0.7, 2)
  })

  it('counts missed games, not weeks: a bye is not a miss', () => {
    const all = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    // Last played Week 13; out for Week 14 and this week (15): two games.
    expect(missedGames(13, all, 15)).toBe(2)
    // Week 14 was his team's bye: only this week's game missed.
    const bye14 = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    expect(missedGames(13, bye14, 15)).toBe(1)
    expect(missedGames(14, all, 15)).toBe(1)
    expect(missedGames(null, undefined, 14)).toBe(8)
    expect(missedGames(undefined, undefined, 14)).toBeUndefined()
  })
})

describe('withAvailability', () => {
  it.each(['Out', 'Sus', 'NA', 'DNR'])('scales a starter tagged %s next week and hands his backup the measured share', (injury) => {
    const players = new Map<string, Player>([
      ['star', { id: 'star', pos: 'RB', team: 'TB', injury, status: 'Active', bodyPart: null, injuryNotes: null } as Player],
      ['back', { id: 'back', pos: 'RB', team: 'TB', injury: null, status: 'Active' } as Player],
    ])
    const raw: Record<string, number> = { star: 18, back: 6 }
    const base = { ...makeScorer(new Map(), {}), points: (id: string) => raw[id] ?? 0, proj: (id: string) => raw[id] ?? 0, ahead: (id: string) => raw[id] ?? 0 }
    const s = withAvailability(base, { players, week: 15, missed: () => 1, playedNow: () => false })
    expect(s.points('star', 15)).toBe(18)
    // 0.35 to play, and a first game back after one missed counts 0.95.
    expect(s.points('star', 16)).toBeCloseTo(18 * 0.35 * 0.95, 1)
    expect(s.points('back', 16)).toBeCloseTo(6 + 0.46 * 0.65 * 18, 1)
  })

  it('gives this week the same odds when the tag is about the last one', () => {
    const at = (carried: boolean, week: number) => {
      const star = { id: 'star', pos: 'RB', team: 'TB', injury: 'Out', status: 'Active', bodyPart: null, injuryNotes: null, week: { status: 'Out', fromReport: false, practice: null, cleared: false, plays: 0, ...(carried && { carried }) } } as Player
      const players = new Map<string, Player>([['star', star], ['back', { id: 'back', pos: 'RB', team: 'TB', injury: null, status: 'Active' } as Player]])
      const pts = (id: string) => (id === 'star' ? 18 : 6)
      return withAvailability({ ...makeScorer(new Map(), {}), points: pts, proj: pts, ahead: pts }, { players, week, missed: () => 1, playedNow: () => false })
    }
    const [before, after] = [at(false, 15), at(true, 16)]
    for (const w of [16, 17]) for (const id of ['star', 'back']) expect(after.points(id, w)).toBe(before.points(id, w))
    expect(after.points('star', 16)).toBeCloseTo(18 * 0.35 * 0.95, 1)
    expect(after.points('star', 15)).toBe(18)
    expect(at(false, 16).points('star', 16)).toBe(18)
  })

  describe('a starter who is out with no projection next week', () => {
    const run = (raw: Record<string, [number, number]>, pos = 'RB') => {
      const players = new Map(
        Object.keys(raw).map((id) => [id, { id, pos, team: 'TB', injury: id === 'star' ? 'Out' : id === 'onIr' ? 'IR' : null, status: 'Active', bodyPart: null, injuryNotes: null } as Player]),
      )
      const at = (id: string, week: number) => raw[id]?.[week - 16] ?? 0
      return withAvailability({ ...makeScorer(new Map(), {}), points: at, proj: at, ahead: at }, { players, week: 16, missed: () => 1, playedNow: () => false })
    }

    it("keeps his backups at this week's work and gives him no chance of playing", () => {
      const s = run({ star: [0, 0], back: [16, 2], third: [7, 2] })
      expect(s.points('back', 16)).toBe(16)
      expect(s.availability('star', 17).plays).toBe(0)
      expect(s.points('back', 17)).toBe(16)
      expect(s.points('third', 17)).toBe(7)
    })

    it('says what covering for a starter adds, so the title odds can count it too', () => {
      const s = run({ star: [0, 0], back: [16, 2] })
      expect([s.covers('back', 16), s.covers('back', 17), s.covers('star', 17)]).toEqual([0, 14, 0])
      expect(run({ star: [0, 18], back: [9, 6] }).covers('back', 17)).toBeCloseTo(0.46 * 0.65 * 18, 1)
    })

    it('hands out no more than what is missing when someone else is back', () => {
      const s = run({ star: [0, 0], back: [16, 2], other: [0, 8] })
      expect(s.points('back', 17)).toBeCloseTo(8, 1)
      expect(s.points('other', 17)).toBe(8)
    })

    it('still does when another hurt back has a line, which he is unlikely to use', () => {
      // TB, Week 16 of 2026: Irving out with no line, Gainwell on IR with one, Tucker starting.
      const s = run({ star: [0, 0], onIr: [0, 5], back: [16, 2] })
      expect(s.points('back', 17)).toBeCloseTo(2 + 13.5, 1)
    })

    it('leaves a bye, a small dip and receivers alone', () => {
      expect(run({ star: [0, 0], back: [16, 0] }).points('back', 17)).toBe(0)
      expect(run({ star: [0, 0], back: [16, 13] }).points('back', 17)).toBe(13)
      expect(run({ star: [0, 0], back: [16, 2] }, 'WR').points('back', 17)).toBe(2)
    })
  })
})

describe('stepAvailability', () => {
  it('healthy players miss at the healthy rate; the out come back at the rate for how long they have been out', () => {
    expect(stepAvailability(0, 'RB', 0.5, 0.06)).toEqual({ plays: true, state: 0 })
    expect(stepAvailability(0, 'RB', 0.97, 0.06)).toEqual({ plays: false, state: 1 })
    expect(stepAvailability(1, 'RB', 0.39, 0.06).plays).toBe(true)
    expect(stepAvailability(1, 'RB', 0.41, 0.06)).toEqual({ plays: false, state: 2 })
    expect(stepAvailability(5, 'WR', 0.2, 0.06)).toEqual({ plays: false, state: 6 })
    // The first game after an injury known now uses its own odds.
    expect(stepAvailability(0, 'QB', 0.19, 0.09, 0.2).plays).toBe(true)
    expect(stepAvailability(0, 'QB', 0.21, 0.09, 0.2)).toEqual({ plays: false, state: 1 })
  })
})

