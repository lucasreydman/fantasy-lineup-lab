import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import cases from '../../shared/lazer/cases.json'
// @ts-expect-error plain JavaScript, kept as LAZER ships it
import { good } from '../../shared/lazer/check.mjs'
import { pointsOf, viewOf, type Copy, type LaterPlayer, type Manifest, type WeekPlayer } from '../../shared/lazer/lazer'
import { ageText, howMade, lazerGap, lazerNotes, newer, shownSteps, wayOf, weatherTook, withLazer, withOpponents, type Lazer } from './lazer'
import { buildLive } from './live'
import { chanceToPlay } from './playerRanks'
import { makeScorer, withLive } from './scoring'
import type { Player, PlayerProjections } from './types'

const HOUR = 3_600_000
const PPR = { rec: 1, rec_yd: 0.1, rush_yd: 0.1 }
const row = (over: Partial<WeekPlayer> = {}): WeekPlayer => ({
  team: 'DAL', opp: 'TB', pos: 'WR', stats: { rec: 6, rec_yd: 80 }, plays: 1, hurt: 1, status: null, reasons: [], priced: true,
  steps: [{ part: 'sleeper', delta: { rec: 5, rec_yd: 70 } }, { part: 'books', delta: { rec: 1, rec_yd: 10 } }], baselines: { sleeper: { rec: 5, rec_yd: 70 }, espn: null }, ...over,
})
const later = (over: Partial<LaterPlayer> = {}): LaterPlayer => ({ team: 'DAL', opp: 'NYG', pos: 'WR', stats: { rec: 5, rec_yd: 50 }, plays: 1, kept: 1, ...over })
const manifest = (over: Partial<Manifest> = {}) => ({ contract: 1, snapshot: 's1', season: 2026, week: 17, generatedAt: 0, model: 'v0.1', changedAt: 0, checkedAt: 1000, expiresAt: 2_000_000, status: 'ok', heldGames: [], sources: {}, files: {}, ...over }) as Manifest
const game = { home: 'DAL', away: 'TB', kickoff: 5000, state: 'pre', neutral: false, roof: null, venue: null, sky: { temp: 60, wind: 18, gust: 20, rain: 0, snow: 0, chance: 0, cloudy: false, night: false }, lines: { kambi: { spread: -1, total: 40, homeTT: null, awayTT: null }, pinnacle: { spread: -3, total: 50, homeTT: 29, awayTT: 24 } }, frozenAt: null }
const lazer = (now: Record<string, WeekPlayer | null>, next: Record<string, LaterPlayer | null> = {}, games: object[] = [game]) =>
  ({ week: { season: 2026, week: 17, games, players: now }, ros: { season: 2026, week: 17, weeks: { 18: next } }, before: null }) as unknown as Lazer
const player = (id: string, over: Partial<Player> = {}) => ({ id, first: 'A', last: id, pos: 'WR', positions: ['WR'], team: 'DAL', injury: null, status: 'Active', bodyPart: null, injuryNotes: null, ...over }) as Player
const people = (...ps: Player[]) => new Map(ps.map((p) => [p.id, p]))
const scorer = (l: Lazer, players = people(player('a')), projections = new Map<string, PlayerProjections>()) => makeScorer(projections, PPR, { lazer: l, players, lab: true })

describe("LAZER's own model (v2)", () => {
  const step = (part: string, rec_yd: number) => ({ part, delta: { rec_yd } })
  const shown = (...steps: ReturnType<typeof step>[]) => {
    const d = scorer(lazer({ a: row({ stats: { rec_yd: steps.reduce((t, s) => t + s.delta.rec_yd, 0) }, steps, baselines: { sleeper: { rec_yd: 90 }, espn: null } } as Partial<WeekPlayer>) })).detail('a', 17)!
    return { d, lines: shownSteps(d.steps, d.points).map((s) => [s.label, s.points]) }
  }
  it('starts from its own number, and the steps after it are what each one changed', () => {
    const { d, lines } = shown(step('own', 120), step('sleeper', -8), step('espn', 5), step('books', 10), step('team', -4), step('weather', -6), step('alone', -20))
    expect(lines).toEqual([['LAZER’s own number', 12], ['Sleeper’s view', -0.8], ['ESPN’s view', 0.5], ['Betting lines', 1], ['Fitting his team’s total', -0.4], ['Weather', -0.6], ['Only LAZER likes him', -2]])
    expect(d.points).toBe(9.7)
    // Sleeper's own number is its projection, never the step.
    expect(d.sleeper).toBe(9)
  })
  it('still starts some from Sleeper', () => expect(shown(step('sleeper', 80)).lines).toEqual([['Starts from Sleeper', 8]]))
  it('is told apart from the blend when a page says how numbers are made', () => {
    expect(['v0.1', 'v2.0', 'v2.1', 'v3.0', undefined].map(wayOf)).toEqual(['blend', 'own', 'own', null, null])
    expect(howMade('blend')).toMatch(/^Starts from Sleeper and ESPN/)
    expect(howMade('own')).toMatch(/starts from LAZER’s own number/)
    expect(howMade(null)).not.toMatch(/start/i)
  })
})

describe("LAZER's contract", () => {
  it('is the copy LAZER ships, unedited', () => expect(good()).toBe(true))
  it('scores every example the way LAZER does', () => {
    for (const c of cases.cases as unknown as { name: string; player: WeekPlayer; scoring: keyof typeof cases.scoring; want: object }[])
      if (c.player) expect(pointsOf(c.player, cases.scoring[c.scoring] as Record<string, number>), c.name).toEqual(c.want)
  })
})

describe("LAZER's numbers in a league's scoring", () => {
  it('are shown as they are, with steps that add up to them', () => {
    const s = scorer(lazer({ a: row({ plays: 0.57, hurt: 0.95 }) }))
    const d = s.detail('a', 17)!
    expect(d).toMatchObject({ points: 7.58, ifPlays: 13.3, healthy: 14, sleeper: 12 })
    expect(d.steps.map((x) => x.label)).toEqual(['Starts from Sleeper', 'Betting lines', 'Playing hurt', 'Only 57% to play'])
    expect(d.steps.reduce((t, x) => t + x.points, 0)).toBeCloseTo(d.points, 5)
    expect(chanceToPlay(s, 17)('a', 17)).toBeCloseTo(0.57, 2)
  })
  it('name each step as Playcaller does, and leave out one that rounds to nothing', () => {
    const parts = ['sleeper', 'espn', 'books', 'game', 'weather'].map((part, i) => ({ part, delta: { rec_yd: part === 'game' ? 0.4 : 10 - i } }))
    const labels = (pos: string, game = 0.4) => shownSteps(scorer(lazer({ a: row({ pos, stats: { rec_yd: 33 + game }, steps: parts.map((p) => (p.part === 'game' ? { ...p, delta: { rec_yd: game } } : p)) } as Partial<WeekPlayer>) })).detail('a', 17)!.steps, 3.3 + game / 10).map((s) => s.label)
    expect(labels('WR')).toEqual(['Starts from Sleeper', 'ESPN’s view', 'Betting lines', 'Weather'])
    expect(labels('WR', 5)).toEqual(['Starts from Sleeper', 'ESPN’s view', 'Betting lines', 'His team’s expected score', 'Weather'])
    expect(labels('DEF', 5)[3]).toBe('Opponent’s expected score')
  })
  it('add up at one decimal to the number shown, whatever the rounding leaves', () => {
    let n = 7
    const rnd = (max: number) => ((n = (n * 48271) % 2147483647) % 10000) / 10000 * max
    for (let i = 0; i < 2000; i++) {
      const steps = ['sleeper', 'espn', 'books', 'game', 'weather'].map((part, k) => ({ part, delta: { rec_yd: k ? rnd(30) - 15 : 100 + rnd(150), rec: k ? rnd(0.4) - 0.2 : 3 } }))
      const stats = { rec_yd: 0, rec: 0 }
      for (const s of steps) { stats.rec_yd += s.delta.rec_yd; stats.rec += s.delta.rec }
      const d = scorer(lazer({ a: row({ stats, steps, plays: i % 3 ? 1 : 0.6, hurt: i % 2 ? 1 : 0.93 } as Partial<WeekPlayer>) })).detail('a', 17)!
      const shown = shownSteps(d.steps, d.points).map((s) => Number(s.points.toFixed(1)))
      expect(shown.reduce((t, x) => t + Math.round(x * 10), 0)).toBe(Math.round(Number(d.points.toFixed(1)) * 10))
      // Sleeper's own number is never bent, and no line reads 0.0.
      expect(shown[0]).toBe(Number(d.steps[0].points.toFixed(1)))
      expect(shown.slice(1)).not.toContain(0)
    }
    const step = (part: string, points: number) => ({ part, label: part, points })
    // A hidden step shows when it's all there is to carry the rest.
    expect(shownSteps([step('sleeper', 10.04), step('espn', 0.03)], 10.07).map((s) => s.points)).toEqual([10, 0.1])
    expect(shownSteps([step('sleeper', 10.01), step('espn', 0.03)], 10.04).map((s) => s.points)).toEqual([10])
    expect(shownSteps([step('sleeper', 10.04)], 10.06).map((s) => s.points)).toEqual([10.1])
  })
  it('say what the weather took, as a share of the number before it', () => {
    const steps = (weather: object) => scorer(lazer({ a: row({ steps: [{ part: 'sleeper', delta: { rec_yd: 200 } }, { part: 'weather', delta: weather }], stats: { rec_yd: 186 } } as Partial<WeekPlayer>) })).detail('a', 17)!.steps
    expect(weatherTook(steps({ rec_yd: -14 }))).toEqual({ points: -1.4, share: expect.closeTo(0.07) })
    expect(weatherTook([{ part: 'sleeper', label: '', points: 20 }])).toBeUndefined()
  })
  it('count the odds of a return once', () => {
    const out = player('a', { injury: 'Out' })
    const s = scorer(lazer({ a: row({ plays: 0, status: 'Out' }) }, { a: later({ plays: 0.5, kept: 0.8 }) }), people(out))
    expect([s.points('a', 17), s.points('a', 18)]).toEqual([0, 4])
    expect(s.availability!('a', 18)).toEqual({ plays: 0.5, kept: 0.8 })
    // The simulation gets the full line, and the odds apart.
    expect(s.detail('a', 18)!.healthy).toBe(10)
    expect(s.detail('a', 17)!.steps.at(-1)).toMatchObject({ label: 'Ruled out', points: -14 })
  })
  it('give nothing to someone LAZER has no line for, whatever Sleeper says', () => {
    const s = scorer(lazer({ b: row() }, { b: later() }), people(player('a', { injury: 'IR' })), new Map([['a', { 17: { stats: { rec: 9 }, opponent: 'TB' } }]]))
    expect(s.points('a', 17)).toBe(0)
    expect(s.detail('a', 17)).toMatchObject({ sleeper: 9, steps: [] })
    expect(s.availability!('a', 18).plays).toBe(0)
  })
  it('have the sharpest book on his game, and the sky', () => {
    const m = scorer(lazer({ a: row() })).detail('a', 17)!.market!
    expect(m.game).toMatchObject({ source: 'pinnacle', spread: -3, implied: 26.5, oppImplied: 23.5 })
    expect(m).toMatchObject({ rank: { team: 'DAL', at: 1, of: 2 }, weather: { sky: { wind: 18 } }, props: null })
  })
  it("say what moved them, and the lines they used, once LAZER sends those", () => {
    const a = row({
      moves: [{ at: 9, part: 'health', delta: {}, plays: [0.5, 1] }, { at: 8, part: 'books', delta: { rec_yd: 12 } }, { at: 7, part: 'espn', delta: { rec_yd: 0.1 } }],
      lines: { rec_yds: { line: 79.5, over: 0.5, books: ['pinnacle'], at: 1 } },
    })
    const d = scorer(lazer({ a, b: row() }), people(player('a'), player('b')))
    expect(d.detail('a', 17)!.moves).toEqual([{ at: 9, label: 'Word on his health', points: 0, plays: [0.5, 1] }, { at: 8, label: 'Betting lines moved', points: 1.2 }])
    expect(d.detail('a', 17)!.market!.props!.rec_yds).toMatchObject({ line: 79.5, books: 1, sources: ['pinnacle'] })
    expect(d.detail('b', 17)!.market!.props).toEqual({})
  })
  it('stay put in a game under way, with only the time left taken from them', () => {
    const clock = { home: 'DAL', away: 'TB', kickoff: 5000, state: 'live' as const, left: 0.5, period: 3, clock: '', halftime: false, homeScore: 0, awayScore: 0 }
    const live = buildLive('2026', 17, [clock], [{ player_id: 'a', team: 'DAL', opponent: 'TB', stats: { gp: 1, rec: 2, rec_yd: 30 } }] as never)
    const s = withLive(scorer(lazer({ a: row({ plays: 0.5 }) })), live, people(player('a')), PPR)
    // On the field: the odds he'd sit are gone. 5 so far, and half of 14.
    expect(s.live('a')).toMatchObject({ actual: 5, before: 7, proj: 14, total: 12 })
  })
})

describe('who plays', () => {
  it("is LAZER's word, over the reports' practice days", () => {
    const p = player('a', { injury: 'Questionable', week: { status: 'Questionable', fromReport: false, practice: 'limited', cleared: false, plays: 0.8, days: 'NL', on: ['Wed', 'Thu'], hurt: 0.9 } })
    expect(withLazer(people(p), lazer({ a: row({ plays: 0.57, status: 'Questionable' }) }), 17).get('a')!.week).toEqual({ status: 'Questionable', fromReport: false, practice: 'limited', cleared: false, plays: 0.57, days: 'NL', on: ['Wed', 'Thu'] })
    const sent = withLazer(people(p), lazer({ a: row({ plays: 0.57, status: 'Out', carried: true, report: { days: 'F', on: ['Wed'] } }) }), 17).get('a')!.week
    expect(sent).toMatchObject({ status: 'Out', fromReport: true, days: 'F', on: ['Wed'], practice: null, carried: true })
  })
  it('leaves a game under way, a healthy player and other weeks alone', () => {
    const all = people(player('a', { injury: 'Out' }), player('b'))
    const l = lazer({ a: row({ plays: 0.5, status: 'Questionable', frozenAt: 1 }), b: row() })
    expect([...withLazer(all, l, 17).values()].map((p) => p.week)).toEqual([undefined, undefined])
    expect(withLazer(all, l, 16)).toBe(all)
  })
  it("keeps Sleeper's Out on anyone LAZER sends no tag for", () => {
    const out = { status: 'Out', fromReport: false, practice: null, cleared: false, plays: 0 }
    const lb = (id: string, over: Partial<Player>) => player(id, { pos: 'LB', ...over })
    const all = people(lb('a', { injury: 'Out', week: out }), lb('ir', { injury: 'IR' }), lb('well', {}), player('wr', { injury: 'Out', week: out }), lb('known', { injury: 'Out', week: out, injuryRead: 0 }), lb('played', { injury: 'Out', week: out }))
    const d = (over: Partial<WeekPlayer> = {}) => row({ pos: 'LB', stats: { idp_sack: 2 }, steps: [], ...over })
    const l = lazer({ a: d(), ir: d(), well: d(), wr: row(), known: d({ status: 'Questionable', plays: 0.73, tag: { is: 'Questionable', at: HOUR } }), played: d({ frozenAt: 1 }) })
    const shown = withLazer(all, l, 17)
    expect(shown.get('a')!.week).toMatchObject(out)
    expect(shown.get('known')!.week).toMatchObject({ status: 'Questionable', plays: 0.73 })
    expect(shown.get('wr')!.week).toMatchObject({ status: 'Out', plays: 0 })
    const s = makeScorer(new Map(), { ...PPR, idp_sack: 4 }, { lazer: l, players: shown, lab: true })
    expect(['a', 'ir', 'well', 'played'].map((id) => s.points(id, 17))).toEqual([0, 0, 8, 8])
    expect(s.detail('a', 17)!.steps.at(-1)).toMatchObject({ label: 'Ruled out', points: -8 })
  })
  it("knows a defender by LAZER's group, whatever Sleeper calls his position, and counts his status in the current week only", () => {
    const hurt = people(player('cb', { pos: 'CB', injury: 'IR' }), player('edge', { pos: 'OLB', injury: 'Out' }))
    const d = (pos: string) => row({ pos, stats: { idp_sack: 2 }, steps: [] })
    const rows = { cb: d('DB'), edge: d('LB') }
    const at = (l: Lazer, week: number) => {
      const s = makeScorer(new Map(), { idp_sack: 4 }, { lazer: l, players: withLazer(hurt, l, 17), lab: true })
      return ['cb', 'edge'].map((id) => s.points(id, week))
    }
    expect(at(lazer(rows), 17)).toEqual([0, 0])
    // LAZER has moved on to Week 18, and Sleeper is still on 17.
    const moved = { ...lazer({}), week: { season: 2026, week: 18, games: [], players: rows }, before: { season: 2026, week: 17, games: [], players: rows } } as unknown as Lazer
    expect([at(moved, 17), at(moved, 18)]).toEqual([[0, 0], [8, 8]])
  })
  it("takes LAZER's word on a defender once it has read a better tag after the player list was made", () => {
    const all = people(player('a', { pos: 'CB', injury: 'Out', injuryRead: 0 }))
    const l = lazer({ a: row({ pos: 'DB', tag: { is: null, at: HOUR } }) })
    expect(withLazer(all, l, 17).get('a')!.week).toMatchObject({ status: null, plays: 1 })
  })
  it("counts a newer Out or Doubtful against his chance to play, and leaves the rest of LAZER's number alone", () => {
    const kickoff = Date.now() + 3_600_000
    const show = (p: Partial<Player>, r: Partial<WeekPlayer>, k = kickoff) => {
      const l = lazer({ a: row({ tag: { is: null, at: 100 }, ...r }) }, {}, [{ ...game, kickoff: k }])
      const all = withLazer(people(player('a', p)), l, 17)
      const d = scorer(l, all).detail('a', 17)!
      return { week: all.get('a')!.week, points: d.points, healthy: d.healthy }
    }
    const out = { injury: 'Out', injuryAt: 200 }
    expect(show(out, {})).toMatchObject({ week: { status: 'Out', newer: true, plays: 0 }, points: 0, healthy: 14 })
    expect(show(out, {}, 0)).toMatchObject({ week: { newer: true }, points: 0 })
    expect(show({ injury: 'Doubtful', injuryAt: 200 }, {})).toMatchObject({ week: { plays: 0.02 }, points: 0.28, healthy: 14 })
    expect(show({ injury: 'Questionable', injuryAt: 200 }, {})).toMatchObject({ week: { status: 'Questionable', newer: true, plays: 1 }, points: 14 })
    // A better tag never raises anyone.
    expect(show({ injury: 'Questionable', injuryAt: 200 }, { status: 'Out', plays: 0, tag: { is: 'Out', at: 100 } })).toMatchObject({ week: { status: 'Out' }, points: 0 })
    // LAZER already has him as bad.
    expect(show(out, { status: 'Out', plays: 0 }).week?.newer).toBeUndefined()
    expect(show({ injury: 'Questionable', injuryAt: 200 }, { status: 'Doubtful', plays: 0.02 }).week).toMatchObject({ status: 'Doubtful' })
    // Earlier than 60 hours before kickoff an Out or Doubtful can be about the last game. A longer absence can't, unless LAZER saw it and gave him odds anyway.
    const early = Date.now() + 4 * 86_400_000
    expect(show(out, {}, early).week?.status ?? null).toBeNull()
    expect(show({ injury: 'Doubtful', injuryAt: 200 }, {}, early)).toMatchObject({ week: { status: null }, points: 14 })
    for (const injury of ['IR', 'PUP', 'Sus', 'NA', 'DNR', 'COV']) expect(show({ injury, injuryAt: 200 }, {}, early), injury).toMatchObject({ week: { status: injury, newer: true }, points: 0, healthy: 14 })
    expect(show({ injury: 'IR', injuryAt: 200 }, { tag: { is: 'Out', at: 100 }, carried: true, status: 'Out', plays: 0.5 }, early)).toMatchObject({ week: { status: 'IR' }, points: 0 })
    for (const is of ['IR', 'PUP']) expect(show({ injury: 'IR', injuryAt: 200 }, { tag: { is, at: 100 }, plays: 0.5 }, early), is).toMatchObject({ week: { plays: 0.5 }, points: 7 })
    expect(show({ injury: 'IR', injuryAt: 200 }, {})).toMatchObject({ week: { status: 'IR' }, points: 0 })
  })
  describe('near kickoff, Sleeper’s Out or Doubtful counts', () => {
    const near = (p: Partial<Player>, r: Partial<WeekPlayer>, k = 100 * HOUR, now = 90 * HOUR) => {
      const l = lazer({ a: row(r) }, {}, k ? [{ ...game, kickoff: k }] : [])
      const all = withLazer(people(player('a', p)), l, 17, now)
      return { points: scorer(l, all).points('a', 17), ...all.get('a')!.week }
    }
    const at = 80 * HOUR
    it('when LAZER read the same tag and still gave him odds', () => {
      expect(near({ injury: 'Out', injuryAt: at - 1, injuryRead: at }, { tag: { is: 'Out', at }, status: 'Out', carried: true, plays: 0.4 })).toMatchObject({ points: 0, status: 'Out', plays: 0 })
      expect(near({ injury: 'Doubtful', injuryAt: at - 1, injuryRead: at }, { tag: { is: 'Doubtful', at }, status: 'Questionable', plays: 0.5 })).toMatchObject({ points: 0.28, status: 'Doubtful', plays: 0.02 })
    })
    it('when nobody can tell whose tag is newer', () => {
      expect(near({ injury: 'Out' }, { tag: { is: null, at } })).toMatchObject({ points: 0 })
      // LAZER's copy of Sleeper can be 20 minutes old when it reads it, and the time here 10.
      const close = near({ injury: 'Out', injuryAt: at - HOUR, injuryRead: at - HOUR / 3 }, { tag: { is: null, at } })
      expect(close).toMatchObject({ points: 0, status: 'Out' })
      expect(close.newer).toBeUndefined()
    })
    it('when LAZER sends no tag, on offense too', () => {
      expect(near({ injury: 'Out', injuryRead: 0 }, {})).toMatchObject({ points: 0 })
      expect(near({ injury: 'Doubtful' }, {})).toMatchObject({ points: 0.28 })
    })
    it('when kickoff is unknown', () => expect(near({ injury: 'Out' }, {}, 0)).toMatchObject({ points: 0 }))
    it('but not when LAZER read a better one later', () => {
      const old = { injury: 'Out', injuryAt: at - 2 * HOUR, injuryRead: at - HOUR }
      expect(near(old, { tag: { is: null, at } })).toMatchObject({ points: 14, status: null })
      expect(near(old, { tag: { is: 'Questionable', at }, status: 'Questionable', plays: 0.5 })).toMatchObject({ points: 7, status: 'Questionable' })
      expect(near(old, { tag: { is: 'Out', at }, plays: 0.5 })).toMatchObject({ points: 0 })
    })
    it('and not before 60 hours, where only a longer absence LAZER has not seen does', () => {
      const early = (injury: string, r: Partial<WeekPlayer> = {}) => near({ injury }, r, 100 * HOUR, 30 * HOUR).points
      expect([early('Out'), early('Doubtful'), early('IR'), early('IR', { status: 'IR', plays: 0.5 })]).toEqual([14, 14, 0, 7])
    })
  })
  it('puts up with betting lines that are missing or cut short', () => {
    const quotes = (lines: unknown) => scorer(lazer({ a: row({ lines } as never), b: row({ lines: { rec_yds: { line: 1, over: 0.5, books: ['kambi'], at: 1 } } }) })).detail('a', 17)!.market!.props
    expect(quotes(null)).toEqual({})
    expect(quotes({ rec_yds: null })).toEqual({})
    expect(quotes({ rec_yds: { line: 79.5, over: 0.5, at: 1 } })).toMatchObject({ rec_yds: { line: 79.5, books: 0, sources: [] } })
  })
  it('says why LAZER leaves someone out, and when ESPN projects nothing', () => {
    const l = lazer({ z: row({ espnZero: true }) })
    l.week.left = { a: { team: 'DAL', pos: 'RB', why: 'out', until: '2027-01-10' }, b: { team: null, pos: 'WR', why: 'no team' }, c: { team: 'DAL', pos: 'WR', why: 'nothing' } }
    const s = scorer(l, people(...['a', 'b', 'c', 'z'].map((id) => player(id))))
    expect(['a', 'b', 'c'].map((id) => s.detail(id, 17)!.left)).toEqual(['He isn’t expected back until Jan 10.', 'He isn’t on an NFL team.', undefined])
    expect([s.detail('z', 17)!.espnZero, s.detail('a', 17)!.espnZero]).toEqual([true, undefined])
  })
  it("shows LAZER's betting lines beside Sleeper's numbers too, and the old ones only until it sends them", () => {
    const quote = { rec_yds: { line: 79.5, over: 0.5, books: ['pinnacle'], at: 1 } }
    const old = { week: 17, propsById: new Map([['a', { rec_yds: { line: 60.5 } }]]) } as never
    const theirs = new Map([['a', { 17: { stats: { rec: 5 }, opponent: 'TB' } }]])
    const line = (r: WeekPlayer) => makeScorer(theirs, PPR, { lazer: lazer({ a: r }), players: people(player('a')), odds: old, lab: false }).card!('a', 17)!.market!.props!.rec_yds!.line
    expect([line(row({ lines: quote })), line(row())]).toEqual([79.5, 60.5])
  })
  it('gives an opponent to someone only LAZER has a line on', () => {
    expect(withOpponents(new Map(), lazer({ a: row({ team: 'TB', opp: 'DAL' }), b: null }, { a: later() }), [17, 18]).get('a')).toEqual({ 17: { stats: {}, opponent: 'DAL', away: true }, 18: { stats: {}, opponent: 'NYG' } })
  })
})

describe('when something is missing', () => {
  const copy = (m: Partial<Manifest>) => ({ manifest: manifest(m) }) as Copy
  it('no numbers, the wrong season or an empty week stop the page, in words', () => {
    expect(lazerGap(null, '2026', [17])).toBe("LAZER's projections can't be loaded right now.")
    const l = lazer({ a: row() })
    expect(lazerGap(l, '2027', [1])).toContain('2027 season')
    expect(lazerGap(l, '2026', [17, 18])).toContain('Week 18')
    expect(lazerGap(l, '2026', [17])).toBeNull()
  })
  it('old numbers say how old by this clock, and an older copy never replaces a newer one', () => {
    expect(lazerNotes(viewOf(copy({}), 1000))).toEqual([])
    expect(lazerNotes(viewOf(copy({}), 3 * 3_600_000, 'down'))).toEqual(['These projections were last checked 3 hours ago, so they may miss the latest news.'])
    expect(lazerNotes(viewOf(copy({}), 301_000, 'down'))).toEqual(["Couldn't get newer projections just now. These were checked 5 minutes ago."])
    expect([newer(manifest(), manifest({ checkedAt: 999 })), newer(manifest(), manifest({ checkedAt: 1000 }))]).toEqual([false, true])
    expect([30_000, 3_600_000, 50 * 3_600_000].map(ageText)).toEqual(['1 minute', '1 hour', '2 days'])
  })
  it('a source that is out is named with what it costs, and one nobody uses is not', () => {
    const source = { ok: false, at: null, count: 0, warnAfter: 0, errorAfter: 0, error: 'x' }
    const sources: Manifest['sources'] = {
      espn_projections: { ...source, at: 1, use: 'last good', effect: 'last good rows used' },
      pinnacle: { ...source, use: 'none', effect: 'Fewer betting lines in the numbers' },
      bovada: { ...source, use: 'none', effect: 'none', unused: true },
    }
    const notes = lazerNotes(viewOf(copy({ sources, status: 'degraded' }), 1000))
    expect(notes).toHaveLength(2)
    expect(notes[0]).toBe('Pinnacle’s lines are missing. Fewer betting lines in the numbers.')
    expect(notes[1]).toMatch(/^ESPN’s projections are from .*: the latest read failed\.$/)
  })
})

describe('/api/lazer', () => {
  const saved = new Map<string, unknown>()
  let answer: (path: string) => Response | Promise<Response>
  const sha = async (s: string) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex')
  /** LAZER on `week`, Sleeper still on 17. */
  const serve = async (week = 17, later: object = {}) => {
    const file = (name: string, more: object) => JSON.stringify({ contract: 1, snapshot: 's1', season: 2026, week, ...more, name })
    const files = { week: file('week', { games: [], players: {} }), ros: file('ros', { weeks: later }) }
    const m = manifest({ week, files: { week: { path: '', sha256: await sha(files.week) }, ros: { path: '', sha256: await sha(files.ros) } } })
    return (path: string) => (path.includes('state/nfl') ? Response.json({ season: '2026', season_type: 'regular', week: 17, leg: 17 }) : path.includes('manifest') ? Response.json(m) : path.includes('?week=17') ? Response.json({ contract: 1, season: 2026, week: 17, games: [], players: {} }) : new Response(path.includes('/ros') ? files.ros : files.week))
  }
  const get = async () => {
    const { GET } = await import('../../api/lazer')
    return async (query = '') => {
      const r = await GET(new Request(`https://app/api/lazer${query}`))
      const sent = Buffer.from(await r.arrayBuffer())
      const text = r.headers.get('content-encoding') === 'gzip' ? gunzipSync(sent).toString() : sent.toString()
      return { status: r.status, cache: r.headers.get('cache-control'), body: JSON.parse(text), sent: sent.length, full: text.length }
    }
  }
  beforeEach(() => {
    vi.resetModules()
    saved.clear()
    vi.useFakeTimers({ toFake: ['Date'], now: 2000 })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.doMock('@vercel/oidc', () => ({ getVercelOidcToken: async () => 'token' }))
    vi.doMock('@vercel/functions', () => ({ getCache: () => ({ get: async (k: string) => saved.get(k), set: async (k: string, v: unknown) => void saved.set(k, v) }) }))
    vi.stubGlobal('fetch', async (url: string) => answer(url))
  })
  afterEach(() => void (vi.useRealTimers(), vi.unstubAllGlobals(), vi.restoreAllMocks(), vi.doUnmock('@vercel/oidc'), vi.doUnmock('@vercel/functions')))

  it('passes LAZER on, and its last good copy with the reason once LAZER is down', async () => {
    answer = await serve()
    const ask = await get()
    expect(await ask()).toMatchObject({ status: 200, body: { copy: { manifest: { snapshot: 's1' } }, before: null, problem: null } })
    answer = () => new Response('', { status: 500 })
    vi.setSystemTime(120_000)
    expect(await ask()).toMatchObject({ status: 200, body: { copy: { manifest: { snapshot: 's1', checkedAt: 1000 } }, problem: 'LAZER answered 500' } })
    // A new instance has never seen it, and finds the shared copy.
    vi.resetModules()
    expect(await (await get())()).toMatchObject({ status: 200, body: { copy: { manifest: { snapshot: 's1' } }, problem: 'LAZER answered 500' } })
  })
  it('is an error nobody caches when there has never been a copy', async () => {
    answer = () => Promise.reject(new Error('no route'))
    expect(await (await get())()).toMatchObject({ status: 503, cache: 'no-store', body: { copy: null, problem: 'no route' } })
  })
  it("never passes on an answer without the week Sleeper is still on, and keeps that week for the next instance", async () => {
    const up = await serve(18)
    const noBefore = (path: string) => (path.includes('?week=17') ? new Response('', { status: 500 }) : up(path))
    answer = noBefore
    expect(await (await get())()).toMatchObject({ status: 503, cache: 'no-store' })
    answer = up
    vi.resetModules()
    expect(await (await get())()).toMatchObject({ status: 200, body: { copy: { manifest: { week: 18 } }, before: { week: 17 } } })
    answer = noBefore
    vi.resetModules()
    expect(await (await get())()).toMatchObject({ status: 200, body: { before: { week: 17 } } })
  })
  it('fits in what a function may send in Week 1, with 17 weeks to come', async () => {
    const stats = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`some_stat_${i}`, 1]))
    let n = 1
    const line = () => later({ stats: Object.fromEntries(Object.keys(stats).map((k) => [k, ((n = (n * 48271) % 2147483647) % 100000) / 10000])) })
    const players = () => Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [String(i), line()]))
    answer = await serve(17, Object.fromEntries(Array.from({ length: 17 }, (_, i) => [i + 2, players()])))
    const r = await (await get())()
    expect(r.full).toBeGreaterThan(6_000_000)
    expect(r.sent).toBeLessThan(4_000_000)
    expect(Object.keys(r.body.copy.ros.weeks)).toHaveLength(17)
  })
  it('turns away any other address before asking LAZER', async () => {
    const asked = vi.fn(await serve())
    answer = asked
    expect(await (await get())('?x=1')).toMatchObject({ status: 400 })
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the copy in hand', () => {
  afterEach(() => void vi.unstubAllGlobals())
  it("keeps last week's numbers when a newer answer comes without them, until they're no longer the week before", async () => {
    vi.resetModules()
    const { loadLazer } = await import('./lazer')
    const feed = (snapshot: string, week: number, checkedAt: number, before: object | null) => ({ copy: { manifest: manifest({ snapshot, week, checkedAt }), week: { season: 2026, week, games: [], players: {} }, ros: { season: 2026, week, weeks: {} } }, before, problem: null })
    let next: object = feed('s1', 18, 1, { season: 2026, week: 17, games: [], players: {} })
    vi.stubGlobal('fetch', async () => Response.json(next))
    expect((await loadLazer(true)).before!.week).toBe(17)
    next = feed('s2', 18, 2, null)
    const kept = await loadLazer(true)
    expect([kept.week.week, kept.before?.week]).toEqual([18, 17])
    next = feed('s3', 19, 3, null)
    expect((await loadLazer(true)).before).toBeNull()
  })
})
