import { describe, expect, it } from 'vitest'
import { aliveTeams, describeStatus, inPlayoffs, matchName, playoffSeeds, roundOfWeek, seasonStatus, standingOrder, stillAlive, survivalWeights, titleGames, type Brackets } from './bracket'
import { inGameFactor, liveLine, liveTotal, liveWinChance, roundExtra, withRound } from './liveMatchup'
import { powerRankings, projectLiveBracket, type PowerInput } from './power'
import type { BracketMatch, Team } from './types'

// A real 10-team, 6-seed league in Week 15 (Sleeper's own JSON): rosters 6 and 1 have byes.
const winners: BracketMatch[] = [
  { m: 1, r: 1, l: null, w: null, t1: 10, t2: 3 },
  { m: 2, r: 1, l: null, w: null, t1: 5, t2: 7 },
  { m: 3, r: 2, l: null, w: null, t1: 6, t2: null, t2_from: { w: 1 } },
  { m: 4, r: 2, l: null, w: null, t1: 1, t2: null, t2_from: { w: 2 } },
  { p: 5, m: 5, r: 2, l: null, w: null, t1: null, t2: null, t2_from: { l: 2 }, t1_from: { l: 1 } },
  { p: 1, m: 6, r: 3, l: null, w: null, t1: null, t2: null, t2_from: { w: 4 }, t1_from: { w: 3 } },
  { p: 3, m: 7, r: 3, l: null, w: null, t1: null, t2: null, t2_from: { l: 4 }, t1_from: { l: 3 } },
]
const losers: BracketMatch[] = [
  { m: 1, r: 1, l: null, w: null, t1: 2, t2: 4 },
  { m: 2, r: 1, l: null, w: null, t1: 9, t2: 8 },
  { p: 1, m: 3, r: 2, l: null, w: null, t1: null, t2: null, t2_from: { w: 2 }, t1_from: { w: 1 } },
]
const settings = { playoff_week_start: 15, playoff_teams: 6, playoff_round_type: 0 }
const week15: Brackets = { winners, losers }
// Week 16, after round one: 3 and 5 won, so 10 and 7 play for fifth.
const decided = (list: BracketMatch[], results: Record<number, [number, number]>) =>
  list.map((m) => (results[m.m] ? { ...m, w: results[m.m][0], l: results[m.m][1] } : m))
const fill = (list: BracketMatch[], sides: Record<number, [number | null, number | null]>) =>
  list.map((m) => (sides[m.m] ? { ...m, t1: sides[m.m][0], t2: sides[m.m][1] } : m))
const week16: Brackets = {
  winners: fill(decided(winners, { 1: [3, 10], 2: [5, 7] }), { 3: [6, 3], 4: [1, 5], 5: [10, 7] }),
  losers: decided(losers, { 1: [2, 4], 2: [9, 8] }),
}

describe('seasonStatus', () => {
  it("doesn't call the season over with a game for a place still to come", () => {
    // Beaten in round one, off in Week 16, playing for fifth in Week 17.
    const late = { ...week16, winners: week16.winners.map((m) => (m.p === 5 ? { ...m, r: 3 } : m)) }
    const out = seasonStatus(10, late, settings, 16)
    expect(out).toMatchObject({ kind: 'eliminated', next: '5th place game in Week 17', nextWeek: 17 })
    expect(describeStatus(out, () => '').detail).toBe('Out in the quarterfinal. Next: 5th place game in Week 17.')
    // Lost the consolation opener, with nothing left.
    const done = seasonStatus(4, week16, settings, 16)
    expect(done).toEqual({ kind: 'missed' })
    expect(describeStatus(done, () => '').detail).toBe('Season over')
  })

  it('reads the playoff round off the week', () => {
    expect(roundOfWeek(settings, 14)).toBe(0)
    expect(roundOfWeek(settings, 15)).toBe(1)
    expect(roundOfWeek(settings, 17)).toBe(3)
    expect(roundOfWeek(settings, 18)).toBe(4)
    expect(roundOfWeek({ ...settings, playoff_round_type: 2 }, 16)).toBe(1)
  })

  it('tells a bye from a game, a consolation game and a team with nothing left', () => {
    expect(seasonStatus(1, week15, settings, 14)).toEqual({ kind: 'regular' })
    const bye = seasonStatus(1, week15, settings, 15)
    expect(bye).toEqual({ kind: 'bye', label: 'Semifinal', nextWeek: 16, opponent: null, feeder: 2 })
    const names = (id: number) => `T${id}`
    expect(describeStatus(bye, names, week15)).toEqual({ pill: 'Bye', tone: 'brand', detail: 'Semifinal in Week 16 vs the winner of T5 and T7' })
    expect(seasonStatus(10, week15, settings, 15)).toMatchObject({ kind: 'game', title: true, label: 'Quarterfinal', opponent: 3 })
    expect(seasonStatus(2, week15, settings, 15)).toMatchObject({ kind: 'game', bracket: 'losers', title: false, opponent: 4 })
    expect(describeStatus(seasonStatus(2, week15, settings, 15), names).pill).toBe('Missed playoffs')
  })

  it('knocks out the loser, who then plays for a place, and finishes the season', () => {
    expect(seasonStatus(1, week16, settings, 16)).toMatchObject({ kind: 'game', title: true, label: 'Semifinal', opponent: 5 })
    const fifth = seasonStatus(10, week16, settings, 16)
    expect(fifth).toMatchObject({ kind: 'game', title: false, label: '5th place game', opponent: 7 })
    expect(describeStatus(fifth, (id) => `T${id}`).pill).toBe('Eliminated')
    // The consolation winners' game is in round 2; the losers of round 1 there are done.
    expect(seasonStatus(4, week16, settings, 16)).toEqual({ kind: 'missed' })
    expect(aliveTeams(week16.winners)).toEqual(new Set([6, 3, 1, 5]))
    const done = { ...week16, winners: decided(fill(week16.winners, { 6: [6, 1], 7: [3, 5] }), { 3: [6, 3], 4: [1, 5], 6: [1, 6], 7: [5, 3] }) }
    expect(seasonStatus(1, done, settings, 18)).toEqual({ kind: 'finished', place: 1 })
    expect(seasonStatus(6, done, settings, 18)).toEqual({ kind: 'finished', place: 2 })
    expect(seasonStatus(3, done, settings, 18)).toEqual({ kind: 'finished', place: 4 })
    expect(seasonStatus(9, done, settings, 18)).toEqual({ kind: 'missed' })
  })
})

describe('still alive filter', () => {
  const alive = (id: number, b: Brackets, week: number) => stillAlive(id, seasonStatus(id, b, settings, week), b)

  it('keeps title games and byes, and drops placement, consolation and beaten teams', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((id) => alive(id, week15, 15))).toEqual([1, 3, 5, 6, 7, 10])
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((id) => alive(id, week16, 16))).toEqual([1, 3, 5, 6])
    // Results posted before the week turns over: the losers are out already.
    expect([3, 5, 7, 10].filter((id) => alive(id, week16, 15))).toEqual([3, 5])
    expect(alive(2, week15, 14)).toBe(true)
  })

  it('is offered only while the playoffs are on', () => {
    expect([14, 15, 17, 18].map((w) => inPlayoffs(settings, w))).toEqual([false, true, true, false])
  })
})

describe('a 7-team bracket, where two beaten teams meet on the way to fifth place', () => {
  // As Sleeper sends it in the semifinal week of a league that reseeds: the semifinals have lost their feeding links.
  const semis: BracketMatch[] = [
    { m: 1, r: 1, w: 8, l: 3, t1: 3, t2: 8 },
    { m: 2, r: 1, w: 1, l: 7, t1: 7, t2: 1 },
    { m: 3, r: 1, w: 5, l: 4, t1: 5, t2: 4 },
    { m: 4, r: 2, w: null, l: null, t1: 9, t2: 1 },
    { m: 5, r: 2, w: null, l: null, t1: 5, t2: 8 },
    { m: 6, r: 2, w: null, l: null, t1: 3, t2: 4 },
    { m: 7, p: 1, r: 3, w: null, l: null, t1: null, t2: null, t1_from: { w: 4 }, t2_from: { w: 5 } },
    { m: 8, p: 3, r: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 4 }, t2_from: { l: 5 } },
    { m: 9, p: 5, r: 3, w: null, l: null, t1: 7, t2: null, t2_from: { w: 6 } },
  ]
  const s7 = { ...settings, playoff_teams: 7 }
  const b: Brackets = { winners: semis, losers: [] }
  const path = (list: BracketMatch[]) => titleGames(list).map((m) => m.m)

  it('leaves that game off the title path, before and after the teams are known', () => {
    expect(path(semis)).toEqual([1, 2, 3, 4, 5, 7])
    // The final week: every link gone, only who has lost tells.
    expect(path(semis.map((m) => ({ ...m, t1_from: null, t2_from: null })))).toEqual([1, 2, 3, 4, 5, 7])
    // Week one of the playoffs: nobody has lost yet, only the links tell.
    const drawn = semis.map((m) => (m.r === 1 ? { ...m, w: null, l: null } : { ...m, t1: null, t2: null }))
    expect(path(drawn.map((m) => (m.m === 6 ? { ...m, t1_from: { l: 1 }, t2_from: { l: 3 } } : m)))).toEqual([1, 2, 3, 4, 5, 7])
    expect(path(winners)).toEqual([1, 2, 3, 4, 6])
  })

  it('calls its teams eliminated and gives their later weeks no weight', () => {
    const out = seasonStatus(3, b, s7, 16)
    expect(out).toMatchObject({ kind: 'game', title: false, label: '5th place semifinal', opponent: 4 })
    expect(stillAlive(3, out, b)).toBe(false)
    expect(Object.fromEntries(survivalWeights({ weeks: [16, 17], settings: s7, currentWeek: 16, status: out, currentWin: 0.5, futureWin: () => 0.5 }))).toEqual({ 16: 1, 17: 0 })
    expect(seasonStatus(9, b, s7, 16)).toMatchObject({ title: true, label: 'Semifinal', opponent: 1 })
    expect(matchName(semis[8], semis)).toBe('5th place game')
  })
})

describe('playoff seeds and what each week is worth', () => {
  it("reads the seeds off Sleeper's bracket: byes on top, then the standings", () => {
    // Records, then points for: 6 (23-5), 1 and 7 (21-7, 1 more points), 10, 3, 5 ...
    const standing = [6, 1, 7, 10, 3, 5, 4, 8, 2, 9]
    expect(Object.fromEntries(playoffSeeds(winners, standing)!)).toEqual({ 6: 1, 1: 2, 7: 3, 10: 4, 3: 5, 5: 6 })
    // Which matches the bracket: 1 plays the 4/5 winner (10 v 3), 2 the 3/6 winner (5 v 7).
    // After round one, the winners sit in round two, but they aren't byes.
    expect(playoffSeeds(week16.winners, standing)!.get(3)).toBe(5)
    const t = (rosterId: number, wins: number, pf: number) => ({ rosterId, record: { wins, ties: 0, pf } })
    expect(standingOrder([t(1, 9, 100), t(2, 10, 50), t(3, 9, 120)])).toEqual([2, 3, 1])
  })

  it('counts each week at the chance the team is still playing then', () => {
    const weeks = [15, 16, 17]
    const run = (rosterId: number, b: Brackets, week: number, currentWin: number | null) =>
      Object.fromEntries(
        survivalWeights({ weeks, settings, currentWeek: week, status: seasonStatus(rosterId, b, settings, week), currentWin, futureWin: () => 0.5 }),
      )
    // On a bye: this week counts for nothing, the semi in full, the final at the semi's odds.
    expect(run(1, week15, 15, null)).toEqual({ 15: 0, 16: 1, 17: 0.5 })
    // Playing: this week in full, then the chance of winning it, then again.
    expect(run(10, week15, 15, 0.8)).toEqual({ 15: 1, 16: 0.8, 17: 0.4 })
    // Knocked out but playing for fifth: only this week. Missed the playoffs: nothing.
    expect(run(10, week16, 16, 0.6)).toEqual({ 15: 0, 16: 1, 17: 0 })
    expect(run(4, week16, 16, null)).toEqual({ 15: 0, 16: 0, 17: 0 })
    // Before the playoffs every week counts.
    expect(run(4, week15, 14, null)).toEqual({ 15: 1, 16: 1, 17: 1 })
  })
})

describe('live scoring', () => {
  it('stops projecting a player the news has out of his game', () => {
    const kickoff = 1_000
    const n = (title: string, published: number) => ({ title, description: null, published })
    expect(inGameFactor([n('Chase (ankle) ruled out for remainder of game', 2_000)], kickoff)).toBe(0)
    expect(inGameFactor([n('Kelce questionable to return with knee injury', 2_000)], kickoff)).toBe(0.5)
    expect(inGameFactor([n('Doubtful to return (hamstring)', 2_000)], kickoff)).toBe(0.2)
    // Old news (before kickoff) isn't about this game.
    expect(inGameFactor([n('Ruled out for Week 14', 500)], kickoff)).toBe(1)
    // Back in: the older report no longer counts. Not back yet, or hurt again: it does.
    const doubt = n('Kelce questionable to return with knee injury', 2_000)
    expect(inGameFactor([n("Kelce (knee) has returned to Sunday's game", 3_000), doubt], kickoff)).toBe(1)
    expect(inGameFactor([n('Kelce, questionable to return earlier, is back in the game', 3_000)], kickoff)).toBe(1)
    expect(inGameFactor([n('Kelce has not returned to the game', 3_000), doubt], kickoff)).toBe(0.5)
    expect(inGameFactor([n("Kelce hasn't returned to the game", 3_000), doubt], kickoff)).toBe(0.5)
    expect(inGameFactor([n('Kelce ruled out after he returned to the game', 4_000), doubt], kickoff)).toBe(0)
    // Kickoff unknown: today's news counts, last week's doesn't.
    const now = 10 * 86_400_000
    expect(inGameFactor([n('Ruled out for Week 14', now - 7 * 86_400_000)], 0, now)).toBe(1)
    expect(inGameFactor([n('Ruled out for the rest of the game', now - 3600_000)], 0, now)).toBe(0)
    const games = new Map([['CIN', { state: 'in' as const, remaining: 0.5, label: 'Q2', kickoff }]])
    const hurt = liveLine('chase', 6, 20, 'CIN', games, false, 0)
    expect(hurt.live).toBe(6)
    expect(hurt.remaining).toBe(0)
  })

  it('folds the other week of a two-week round into the matchup', () => {
    const base = liveTotal([liveLine('a', 30, 30, 'KC', new Map([['KC', { state: 'post' as const, remaining: 0, label: 'Final', kickoff: 0 }]]), false)], () => 'WR')
    const x = roundExtra(95, [17], ['WR'], ['a', 'b'], (id) => (id === 'a' ? 12 : 18), () => ['WR'], () => 'WR')!
    expect(x).toMatchObject({ banked: 95, projected: 18 })
    const t = withRound(base, x)
    expect(t.actual).toBe(125)
    expect(t.live).toBe(143)
    expect(t.variance).toBeGreaterThan(0)
  })

  it('projects what is left of each game', () => {
    const games = new Map([
      ['KC', { state: 'post' as const, remaining: 0, label: 'Final', kickoff: 0 }],
      ['BUF', { state: 'in' as const, remaining: 0.5, label: 'Q2', kickoff: 0 }],
      ['DAL', { state: 'pre' as const, remaining: 1, label: 'Sun', kickoff: 0 }],
    ])
    // A defense has its shutout points at kickoff: on pace for its projection, not the two added up.
    const def = (left: number) => liveLine('KC', 10, 7, 'KC', new Map([['KC', { state: 'in' as const, remaining: left, label: '', kickoff: 0 }]]), false, 1, 'DEF')
    expect([1, 0.5, 0].map((left) => def(left).live)).toEqual([7, 8.5, 10])
    const done = liveLine('a', 21, 15, 'KC', games, false)
    const half = liveLine('b', 8, 16, 'BUF', games, false)
    const pre = liveLine('c', 0, 12, 'DAL', games, false)
    const bye = liveLine('d', 0, 0, 'NYJ', games, false)
    expect([done.live, half.live, pre.live, bye.live]).toEqual([21, 16, 12, 0])
    expect(bye.bye).toBe(true)
    const a = liveTotal([done, half, pre], () => 'WR')
    expect(a.actual).toBe(29)
    expect(a.yetToPlay).toBe(2)
    expect(a.share).toBeCloseTo((8 + 12) / 43)
    // All final: whoever has more has won.
    const finalA = liveTotal([done], () => 'WR')
    const finalB = liveTotal([liveLine('e', 20, 30, 'KC', games, false)], () => 'WR')
    expect(liveWinChance(finalA, finalB)).toBe(1)
  })
})

describe('power rankings in the playoffs', () => {
  const team = (rosterId: number, active: string[]): Team => ({
    rosterId, name: `T${rosterId}`, ownerName: '', avatarUrl: null, ownerIds: [], active, reserve: [], taxi: [],
    record: { wins: 0, losses: 0, ties: 0, pf: 0 },
  })
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  // Team 2 is the strongest roster in the league, but it missed the playoffs.
  const pts: Record<string, number> = Object.fromEntries(ids.map((i) => [`p${i}`, i === 2 ? 40 : 10 + i]))
  const input: PowerInput = {
    teams: ids.map((i) => team(i, [`p${i}`])),
    slots: ['RB'],
    weeks: [15, 16, 17],
    points: (id) => pts[id] ?? 0,
    posOf: () => 'RB',
    positionsOf: () => ['RB'],
    replacement: () => 0,
    schedule: new Map(),
    playoffStart: 15,
    playoffTeams: 6,
    playoffRounds: [[15], [16], [17]],
    medianGame: false,
    bestBall: false,
    liveBracket: { matches: winners, round: 1 },
    sims: 3000,
    seed: 3,
  }

  it("plays out Sleeper's bracket: only the six in it can win, and the rest are Eliminated, never Bubble", () => {
    const r = powerRankings(input)
    const of = (id: number) => r.teams.find((t) => t.rosterId === id)!
    expect(r.bracket).toBeNull()
    expect(r.teams.reduce((sum, t) => sum + (t.titlePct ?? 0), 0)).toBeCloseTo(1, 6)
    for (const id of [2, 4, 8, 9]) {
      expect(of(id).titlePct).toBe(0)
      expect(of(id).alive).toBe(false)
      expect(of(id).tier).toBe('Eliminated')
    }
    expect(of(2).rank).toBe(1)
    // Byes are through round one for sure.
    expect(of(1).advance![0]).toBe(1)
    expect(of(6).advance![0]).toBe(1)
    expect(r.teams.filter((t) => t.alive).every((t) => t.tier !== 'Bubble' && t.tier !== 'Eliminated')).toBe(true)
    const q1 = r.live!.games.find((g) => g.m === 1)!
    // Roster 10 projects 20 a week against roster 3's 13.
    expect(q1.t1WinPct).toBeGreaterThan(0.5)
  })

  it('projects every later game: favourites advance, each meeting judged on the seasons it happened', () => {
    const r = powerRankings({ ...input, sims: 6000 })
    const { games, champion } = projectLiveBracket(r.live!.games)
    const of = (m: number) => games.find((g) => g.m === m)!
    // Quarterfinals: 10 (20 a week) beats 3; 7 (17) beats 5 (15). Byes 6 (16) and 1 (11) wait.
    expect(of(1).winner).toBe(10)
    expect(of(2).winner).toBe(7)
    expect(of(3).sides).toEqual([6, 10])
    expect(of(3).projected).toEqual([false, true])
    expect(of(4).sides).toEqual([1, 7])
    expect(of(6).sides).toEqual([10, 7])
    expect(champion).toBe(10)
    expect(of(6).firstWinPct!).toBeGreaterThan(0.5)
    // The champion's title odds agree with being the favourite.
    const best = [...r.teams].sort((a, b) => b.titlePct! - a.titlePct!)[0]
    expect(best.rosterId).toBe(10)
  })

  it('decides a round already scored on its points while Sleeper has yet to post the result', () => {
    // Week 15 is in: 3 beat 10 and 5 beat 7, against the projections.
    const r = powerRankings({ ...input, weeks: [16, 17], roundBanked: { 3: 120, 10: 90, 5: 101, 7: 100 } })
    const won = (m: number) => r.live!.games.find((g) => g.m === m)!.t1WinPct
    expect([won(1), won(2)].every((x) => x === 0 || x === 1)).toBe(true)
    const of = (id: number) => r.teams.find((t) => t.rosterId === id)!
    expect([3, 5].map((id) => of(id).advance![0])).toEqual([1, 1])
    expect([10, 7].map((id) => of(id).titlePct)).toEqual([0, 0])
  })

  it('keeps results that are in and counts points already scored this week', () => {
    const r = powerRankings({
      ...input,
      liveBracket: { matches: decided(winners, { 1: [3, 10] }), round: 1 },
      // Team 7 is up 90 to nothing with almost nothing left to play.
      live: { week: 15, banked: { 7: 90, 5: 0 }, open: { 7: [], 5: [] }, started: [] },
    })
    const of = (id: number) => r.teams.find((t) => t.rosterId === id)!
    expect(of(10).alive).toBe(false)
    expect(of(10).titlePct).toBe(0)
    expect(of(3).advance![0]).toBe(1)
    expect(r.live!.games.find((g) => g.m === 2)!.t1WinPct).toBe(0)
  })
})
