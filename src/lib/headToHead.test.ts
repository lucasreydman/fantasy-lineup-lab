import { describe, expect, it } from 'vitest'
import type { Game, WeekPlayer } from '../../shared/lazer/lazer'
import { cardSteps } from './cardSteps'
import { adviceOn, bestLineup, gapOf, headsOf, leans, noLineYet, otherThanList, rangeOf, reasons, seasonRead, seatOf, startOf, stillOpen, topChance, weekRead, type HeadCtx, type Say } from './headToHead'
import type { Lazer } from './lazer'
import { starterSlots } from './lineup'
import { buildLive } from './live'
import { shownGain } from './moves'
import { leagueNumbers, sharedTeam, teamNow } from './myTeam'
import { chanceToPlay, edgeReliability, rankPlayers } from './playerRanks'
import { makeScorer, weekNumbers, withLive } from './scoring'
import type { SharedTeam } from './trade'
import type { League, Player, PlayerProjections, Team } from './types'

const PPR = { rec: 1, rec_yd: 0.1, rush_yd: 0.1, rec_td: 6, rush_td: 6, pass_yd: 0.04, pass_td: 4, pass_int: -1, fgm: 3, xpm: 1 }
const WEEK = 16
const tenths = (x: number) => Math.round(Number(x.toFixed(1)) * 10)
const text = (say: Say) => say.map((x) => (typeof x === 'string' ? x : x.id)).join('')
const sum = (list: { tenths: number }[]) => list.reduce((s, x) => s + x.tenths, 0)

/** Ids carry the position, and the team: a 9 at the end plays for CCC, whose game is the second one. */
const posOf = (id: string) => id.replace(/\d+$/, '').toUpperCase()
const teamOf = (id: string) => (id.endsWith('9') ? 'CCC' : 'AAA')
type Line = { start: Record<string, number>; /** Every step as LAZER sends it, in place of the ones below. */ steps?: [part: string, delta: Record<string, number>][]; books?: Record<string, number>; weather?: Record<string, number>; plays?: number; status?: string; priced?: boolean }

const POOL: Record<string, Line> = {
  qb1: { start: { pass_yd: 240, pass_td: 1.6, pass_int: 0.8 }, books: { pass_yd: 20 }, weather: { pass_yd: -15 } },
  qb2: { start: { pass_yd: 230, pass_td: 1.5, pass_int: 0.7 }, books: { pass_yd: 8 } },
  wr1: { start: { rec: 6, rec_yd: 75, rec_td: 0.5 }, books: { rec: 0.4, rec_yd: 6 } },
  wr2: { start: { rec: 4, rec_yd: 60, rec_td: 0.4 }, books: { rec_yd: -3 }, weather: { rec_yd: -5 } },
  wr3: { start: { rec: 3.9, rec_yd: 58, rec_td: 0.38 }, priced: false },
  wr4: { start: { rec: 5, rec_yd: 70, rec_td: 0.5 }, plays: 0.57, status: 'Questionable' },
  wr5: { start: { rec: 5, rec_yd: 62, rec_td: 0.4 }, plays: 0, status: 'IR' },
  wr6: { start: { rec: 7, rec_yd: 85, rec_td: 0.6 } },
  wr9: { start: { rec: 5, rec_yd: 61, rec_td: 0.4 } },
  rb1: { start: { rush_yd: 70, rush_td: 0.5, rec: 2, rec_yd: 15 } },
  rb2: { start: { rush_yd: 52, rush_td: 0.33, rec: 1.7, rec_yd: 12 } },
  rb9: { start: { rush_yd: 60, rush_td: 0.4, rec: 2, rec_yd: 15 } },
  // LAZER's own model: three start from its own number, one from Sleeper's, one from the books.
  te1: { start: { rec: 4, rec_yd: 40 }, steps: [['own', { rec: 5, rec_yd: 60 }], ['sleeper', { rec: -0.5, rec_yd: -8 }], ['espn', { rec_yd: 3 }], ['books', { rec_yd: 4 }], ['team', { rec_yd: -2 }]] },
  te2: { start: { rec: 4, rec_yd: 50 }, steps: [['own', { rec: 3, rec_yd: 42 }], ['sleeper', { rec: 0.5, rec_yd: 4 }], ['espn', { rec_yd: -6 }], ['alone', { rec_yd: -12 }]], priced: false },
  te3: { start: { rec: 4, rec_yd: 45 }, steps: [['sleeper', { rec: 4, rec_yd: 45 }]], priced: false },
  te4: { start: {}, steps: [['books', { rec_yd: 30 }]], priced: false },
  k1: { start: { fgm: 1.8, xpm: 2.4 } },
  k2: { start: { fgm: 1.3, xpm: 2 } },
}

function setup({ lab = true, mine = ['qb1', 'wr1', 'wr2', 'wr3', 'wr4', 'rb1', 'rb2'], starters = ['qb1', 'rb1', 'wr1', 'wr2', 'rb2'], played = false as boolean | 'live', weeks = [WEEK, 17] } = {}) {
  const add = (...of: (Record<string, number> | undefined)[]) => of.reduce<Record<string, number>>((t, x) => (Object.entries(x ?? {}).forEach(([k, v]) => (t[k] = Number(((t[k] ?? 0) + v).toFixed(4)))), t), {})
  const row = (id: string): WeekPlayer => {
    const { start, books, weather, plays = 1, status = null, priced = true, steps: sent } = POOL[id]
    const steps = sent ? sent.map(([part, delta]) => ({ part, delta })) : [{ part: 'sleeper', delta: start }, ...(books ? [{ part: 'books', delta: books }] : []), ...(weather ? [{ part: 'weather', delta: weather }] : [])]
    return { team: teamOf(id), opp: teamOf(id) === 'CCC' ? 'DDD' : 'BBB', pos: posOf(id), stats: sent ? add(...sent.map(([, delta]) => delta)) : add(start, books, weather), plays, hurt: plays && plays < 1 ? 0.95 : 1, status, reasons: [], priced, steps, baselines: { sleeper: start, espn: null } } as unknown as WeekPlayer
  }
  const ids = Object.keys(POOL)
  const sky = { temp: 50, wind: 17, gust: 25, rain: 0, snow: 0, chance: 0, cloudy: false, night: false }
  const games = [
    { home: 'AAA', away: 'BBB', kickoff: 9e12, state: 'pre', roof: null, sky, lines: { pinnacle: { spread: -3, total: 47, homeTT: null, awayTT: null } } },
    { home: 'CCC', away: 'DDD', kickoff: 1000, state: 'pre', roof: 'dome', sky: null, lines: { pinnacle: { spread: 4, total: 40, homeTT: null, awayTT: null } } },
  ] as unknown as Game[]
  const lazer = {
    week: { season: 2026, week: WEEK, games, players: Object.fromEntries(ids.map((id) => [id, row(id)])) }, before: null,
    ros: { season: 2026, week: WEEK, weeks: { 17: Object.fromEntries(ids.map((id) => [id, { ...row(id), kept: 1 }])) } },
  } as unknown as Lazer
  const players = new Map(ids.map((id) => [id, { id, first: id, last: id, pos: posOf(id), positions: [posOf(id)], team: teamOf(id), injury: POOL[id].status ?? null, ...(POOL[id].plays !== undefined && { week: { status: POOL[id].status, plays: POOL[id].plays, fromReport: false, practice: null, cleared: false } }) } as unknown as Player]))
  const projections = new Map<string, PlayerProjections>(ids.map((id) => [id, Object.fromEntries([WEEK, 17].map((w) => [w, { stats: POOL[id].start, opponent: 'BBB' }]))]))
  const game = (home: string, away: string, state: 'pre' | 'live' | 'final') => ({ home, away, kickoff: 1000, state, left: state === 'final' ? 0 : state === 'live' ? 0.5 : 1, period: 0, clock: '', halftime: false, homeScore: 0, awayScore: 0 })
  const live = buildLive('2026', WEEK, [game('AAA', 'BBB', 'pre'), game('CCC', 'DDD', played === 'live' ? 'live' : played ? 'final' : 'pre')], played ? ([{ player_id: 'wr9', team: 'CCC', opponent: 'DDD', stats: { gp: 1, rec: 8, rec_yd: 104 } }] as never) : [])
  const scorer = withLive(makeScorer(projections, PPR, { lazer, players, lab }), live, players, PPR)
  const league = { league_id: 'L', season: '2026', roster_positions: ['QB', 'RB', 'WR', 'WR', 'FLEX', 'BN', 'BN', 'BN'], scoring_settings: PPR, settings: { playoff_week_start: 16, playoff_teams: 2, type: 0, reserve_slots: 1 } } as unknown as League
  const team = (rosterId: number, active: string[], set: string[]) => ({ rosterId, name: `T${rosterId}`, ownerIds: [], active, reserve: [], taxi: [], starters: set, record: { wins: 1, losses: 1, ties: 0, pf: 1 } }) as unknown as Team
  const teams = [team(1, mine, starters), team(2, mine.includes('wr6') ? ['qb2'] : ['qb2', 'wr6'], ['qb2', '0', '0', '0', '0'])]
  const slots = starterSlots(league.roster_positions)
  const board = { projections, scorer, lab }
  const ctx = { league, teams, players, currentWeek: WEEK, rosWeeks: weeks, slots, bestBall: false, board }
  const leagueView = leagueNumbers({ ...ctx, rankWeeks: weeks, live })
  const factorOf = () => 1
  const now = teamNow({ ...ctx, team: teams[0], leagueView, pairings: [[1, 2]], week: { rows: null, roundWeeks: [WEEK], earlier: new Map(), factorOf }, dropped: new Map(), brackets: null, status: null, seeds: null, noGame: false, live })
  const shared = JSON.parse(JSON.stringify(sharedTeam(now, teams[0], { noGame: false, bestBall: false, factorOf, points: (id) => scorer.points(id, WEEK) }))) as SharedTeam
  // As Player rankings has it.
  const ranks = rankPlayers({ teams: 2, slots, weeks, ids, points: scorer.proj, posOf, left: scorer.left, reliability: edgeReliability(WEEK), plays: chanceToPlay(scorer, WEEK) })
  const head: HeadCtx = { week: WEEK, currentWeek: WEEK, players, board, ranks: ranks.byId, scoring: PPR }
  const seat = { team: shared, board, slots, positionsOf: (id: string) => players.get(id)!.positions, week: WEEK, currentWeek: WEEK }
  return { ids, scorer, now, shared, leagueView, ranks, seat, heads: (...who: string[]) => headsOf(who, head) }
}

describe('the numbers in a comparison', () => {
  it('are the ones on My team, Player rankings and his card', () => {
    for (const over of [{}, { played: true }, { played: 'live' as const }, { lab: false }]) {
      const { ids, scorer, heads, ranks, leagueView, now, seat } = setup(over)
      for (const h of heads(...ids)) {
        const lv = scorer.live(h.id)!
        // My team's row and this week's rankings.
        expect(h.points, h.id).toBe(scorer.points(h.id, WEEK))
        expect({ main: h.main, note: h.note }).toEqual(weekNumbers(lv.state, lv))
        // His card's steps, and what they come to.
        const card = cardSteps(scorer.detail(h.id, WEEK), lv.state === 'pre' ? null : lv)
        expect(h.steps.filter((s) => s.part !== 'played').map((s) => s.tenths)).toEqual(card.steps.map((s) => tenths(s.points)))
        if (h.steps.length) expect(sum(h.steps), h.id).toBe(tenths(h.points))
        if (h.from.length) expect(sum(h.from), h.id).toBe(tenths(h.points))
        // Player rankings' row, and My team's rank for him.
        expect(h.rank).toBe(ranks.byId.get(h.id))
        expect(h.rank?.posRank).toBe(leagueView.ranks.byId.get(h.id)?.posRank)
      }
      // My team's best lineup is the one used, and every starter's place in it.
      expect(bestLineup(seat).total).toBe(now.lineup.total)
      for (const s of now.lineup.slots) if (s.playerId) expect(seatOf(s.playerId, seat).slot).toBe(s.slot)
    }
  })
  it('say what a gap is made of, and it adds up to the gap shown', () => {
    const { ids, heads } = setup({ played: true })
    const all = heads(...ids)
    for (const a of all) for (const b of all) for (const of of ['steps', 'from'] as const) {
      if (!a[of].length || !b[of].length) continue
      const why = reasons(a, b, of)
      expect(why.reduce((s, r) => s + r.gap, 0), `${a.id} ${b.id}`).toBe(gapOf(a, b))
      expect(why.map((r) => Math.abs(r.gap))).toEqual(why.map((r) => Math.abs(r.gap)).sort((x, y) => y - x))
    }
    const [qb1, qb2] = heads('qb1', 'qb2')
    expect(reasons(qb1, qb2, 'steps').map((r) => [r.label, r.gap])).toEqual([['Sleeper’s starting number', 7], ['Weather', -6], ['Betting lines', 5]])
  })
})

describe("LAZER's own model in a comparison", () => {
  const { heads } = setup()
  const [own, held, sleeper, books] = heads('te1', 'te2', 'te3', 'te4')
  const said = (a: typeof own, b: typeof own) => reasons(a, b, 'steps').map((r) => [r.label, r.a, r.b, r.gap])
  it('holds own number against own number, and every later step against the same one', () => {
    expect(said(own, held)[0]).toEqual(['LAZER’s own number', 110, 72, 38])
    expect(said(own, held)).toContainEqual(['Sleeper’s view', -13, 9, -22])
    expect(said(own, held)).toContainEqual(['Held down if only LAZER likes him', null, -12, 12])
    expect(reasons(own, held, 'steps').reduce((t, r) => t + r.gap, 0)).toBe(gapOf(own, held))
  })
  it('puts first steps together when they are not the same, so a start is never held against a change', () => {
    expect(said(own, sleeper)).toContainEqual(['Where each one starts', 110, 85, 25])
    expect(said(own, sleeper)).toContainEqual(['Sleeper’s view', -13, null, -13])
    expect([own, sleeper, books].map(startOf)).toEqual(['LAZER’s own', 'Sleeper’s', 'betting lines'])
    for (const [a, b] of [[own, sleeper], [sleeper, own], [books, own], [sleeper, books]]) expect(reasons(a, b, 'steps').reduce((t, r) => t + r.gap, 0)).toBe(gapOf(a, b))
    expect([own, held, sleeper, books].map(noLineYet)).toEqual([false, true, true, false])
  })
  it('never says what Sleeper thinks off a step that is only what mixing it in changed', () => {
    for (const a of [own, held, sleeper, books]) for (const b of [own, held, sleeper, books]) {
      const all = Object.values(leans(a, b, PPR)).flat().join()
      expect(all).not.toMatch(/Sleeper/)
    }
    expect(leans(own, held, PPR).a).toEqual(expect.arrayContaining(['LAZER’s own number on him is higher (11.0 to 7.2)', 'ESPN’s view does more for him (+0.3 to −0.6)']))
  })
})

describe('who to start', () => {
  it('is a coin flip by the rule every page uses, and says who is further back', () => {
    const { heads } = setup()
    const r = weekRead(heads('wr3', 'wr1', 'wr2'))
    expect(r).toMatchObject({ order: [{ id: 'wr1' }, { id: 'wr3' }, { id: 'wr2' }], close: [] })
    expect(text(r.say)).toBe('wr1 is ahead: 5.5 points more than wr3.')
    expect(weekRead(heads('wr2', 'wr3')).close).toEqual(['wr3', 'wr2'])
    expect(text(weekRead(heads('wr2', 'wr3')).say)).toMatch(/^wr3 and wr2 are a coin flip: 0\.\d points apart, too close/)
    // Kickers take three points.
    expect(weekRead(heads('k1', 'k2')).close).toEqual(['k1', 'k2'])
    expect(topChance(heads('k1', 'k2'))).toBeNull()
  })
  it('leaves out who has played, is on a bye or is out', () => {
    const { heads } = setup({ played: true })
    const r = weekRead(heads('wr9', 'wr1', 'wr5'))
    expect(text(r.say)).toMatch(/^wr1 is the only one still to play/)
    expect(r.also.map(text)).toEqual(['wr9 has played. He scored 18.4.', 'wr5 isn’t expected to play (IR), so he counts for nothing.'])
    expect(heads('wr9')[0]).toMatchObject({ state: 'final', main: 18.4 })
    expect(text(weekRead(heads('wr5', 'wr4')).say)).toMatch(/^wr4 is the only one/)
  })
  it('gives each a chance to score the most that adds up to 100, whoever was picked first', () => {
    const { heads } = setup({ played: true })
    const p = topChance(heads('wr1', 'wr4', 'wr5', 'qb1'))!
    expect(p.reduce((a, b) => a + b, 0)).toBe(100)
    expect(p[2]).toBe(0)
    expect(p[0]).toBeGreaterThan(p[1])
    expect(topChance(heads('qb1', 'wr1'))![1]).toBe(topChance(heads('wr1', 'qb1'))![0])
    const [x, y] = topChance(heads('wr2', 'wr3'))!
    expect(Math.abs(x - y)).toBeLessThan(6)
    expect(rangeOf(heads('wr9')[0])).toBeNull()
  })
  it('says what speaks for each, and what isn’t settled yet', () => {
    const { heads } = setup()
    const [a, b, c] = heads('wr2', 'wr3', 'wr4')
    expect(leans(a, b, PPR).b.join()).toContain('loses less to the weather (−0.5 for the other one)')
    expect(leans(a, c, PPR)).toMatchObject({ a: [expect.stringMatching(/^surer to play \(100% to 57%\)/)], b: expect.arrayContaining(['more catches (5.0 to 4.0)']) })
    expect(stillOpen(b)).toEqual(['No betting line on him yet. One could move his number.', 'Strong wind in the forecast, which can still change.'])
    expect(stillOpen(c)[0]).toBe('He’s questionable, 57% to play. Who’s out is named 90 minutes before kickoff.')
  })
})

describe('the rest of the season', () => {
  it('goes by the value Player rankings has, and is left out in the last week', () => {
    const { heads, ranks } = setup()
    const r = seasonRead(heads('wr2', 'wr1'), [16, 17])!
    expect(r.order.map((h) => h.id)).toEqual(['wr1', 'wr2'])
    expect(r.order[0].rank!.value).toBe(ranks.byId.get('wr1')!.value)
    expect(seasonRead(heads('wr2', 'wr1'), [17])).toBeNull()
  })
})

describe('your team', () => {
  it('has each player where My team has him, and what he is worth there', () => {
    const { seat, now, scorer } = setup()
    const wr1 = seatOf('wr1', seat)
    expect(wr1).toMatchObject({ mine: true, slot: 'WR', locked: false })
    expect(tenths(wr1.adds!)).toBe(tenths(scorer.points('wr1', WEEK)) - tenths(scorer.points(wr1.over!, WEEK)))
    const sits = now.bench.find((id) => id !== 'wr4')!
    const s = seatOf(sits, seat)
    expect(s.slot).toBeNull()
    expect(s.adds!).toBeLessThanOrEqual(0)
    expect(tenths(s.adds!)).toBe(tenths(scorer.points(sits, WEEK)) - tenths(scorer.points(s.over!, WEEK)))
    // A free agent, and one who has already played.
    expect(seatOf('wr9', seat)).toMatchObject({ mine: false, slot: expect.any(String) })
    expect(seatOf('wr9', setup({ played: true }).seat)).toMatchObject({ locked: true, adds: null })
  })
  it('names the player My team\'s list has a pickup start over, and says why the best lineup has someone else', () => {
    // wr2 is in the lineup set in Sleeper, wr3 a hair ahead of him on the bench, and wr9 is free and better than both.
    const { now, shared, seat } = setup({ mine: ['qb1', 'rb1', 'wr1', 'wr6', 'wr2', 'wr3'], starters: ['qb1', 'rb1', 'wr1', 'wr6', 'wr2'] })
    const add = now.todo.add!
    const swap = now.todo.moves.find((m) => m.swap?.in === add.id)!.swap!
    expect([add.id, swap.out, shared.over[add.id]]).toEqual(['wr9', 'wr2', 'wr3'])
    const pickup = [{ id: 'wr9', net: add.net, drops: ['rb2'] }]
    const told = (claim: string | null) => adviceOn(['wr9', 'wr2'], { ...shared, claim }, pickup, 'points', () => tenths(add.net)).map((x) => [x.pair, text(x.say)])
    expect(told('wr9')).toEqual([[['wr9', 'wr2'], 'My team suggests adding wr9 and dropping rb2. If you get him, he starts over wr2, who’s in your Sleeper lineup now.']])
    expect(told(null)[0][1]).toContain('. Once added, he starts over wr2, who’s')
    // Without a swap on the list, the best lineup is all there is to go by.
    expect(text(adviceOn(['wr9'], { ...shared, swaps: [] }, pickup, 'points', () => 0)[0].say)).toContain('In your best lineup he’d start over wr3.')
    const s = seatOf('wr9', seat)
    expect(s.over).toBe('wr3')
    expect(text(otherThanList('wr9', s, seat)!)).toMatch(/^Your best lineup already has wr3 in over wr2, by 0\.\d\.$/)
    expect(otherThanList('wr1', seatOf('wr1', seat), seat)).toBeNull()
  })
  it('repeats its own moves with the same points', () => {
    const { now, shared, scorer } = setup({ starters: ['qb1', 'rb2', 'wr3', 'wr2', 'wr4'] })
    const swap = now.todo.moves.find((m) => m.swap)!.swap!
    const [says] = adviceOn([swap.in, swap.out!], shared, [], 'pts', () => 0)
    expect(says).toMatchObject({ kind: 'start', pair: [swap.in, swap.out], missing: [] })
    expect(text(says.say)).toContain(`+${shownGain(swap, (id) => scorer.points(id, WEEK)).toFixed(1)} this week`)
    expect(adviceOn([swap.in], shared, [], 'pts', () => 0)[0].missing).toEqual([swap.out])
    const toss = setup({ starters: ['qb1', 'rb1', 'wr1', 'wr2', 'rb2'] })
    for (const x of toss.now.todo.close) expect(adviceOn([x.in, x.out!], toss.shared, [], 'pts', () => 0)[0].kind).toBe('toss')
  })
})
