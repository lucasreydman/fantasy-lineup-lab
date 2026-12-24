import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seasonStatus } from './bracket'
import { optimizeLineup, starterSlots } from './lineup'
import { scoreStats } from './scoring'
import type { League, Player, Roster } from './types'

/** An invented player pool, best first by ADP: 60 of each skill position, 32 kickers and defenses. */
const POOL = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].flatMap((pos, p) =>
  Array.from({ length: p < 4 ? 60 : 32 }, (_, i) => ({ id: `${pos}${i}`, pos, i, p })),
)
const yards = (id: string, week: number) => (Number(id.replace(/\D/g, '')) * 7919 + id.length * 104_729 + week * 7907) % 150

/** Back in Week 16 after missing two: he has no ADP in either finished week the draft goes by. */
const BACK = 'WR7'

/** `quiet`: seasons and weeks (as 2026/16) Sleeper has no projections for. */
let quiet: (key: string) => boolean = () => false
let asked: string[] = []
/** Seasons still to be played: Sleeper has no stats for them. */
let unplayed: string[] = []
/** Who's hurt, and how far this week's projections have moved since the last look. */
let hurt: string[] = []
let drift = 0

beforeEach(() => {
  quiet = () => false
  asked = []
  unplayed = []
  hurt = []
  drift = 0
  vi.resetModules()
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    const [, kind, season, w] = /\/(projections|stats)\/nfl\/(\d+)\/(\d+)\?/.exec(url)!
    const week = Number(w)
    const rows = POOL.map(({ id, pos, i, p }) => {
      const team = `T${i % 32}`
      const player = { position: pos, team, injury_status: hurt.includes(id) ? 'Out' : null }
      if (kind === 'stats') return { player_id: id, stats: { gp: 1, rush_yd: yards(id, week) }, opponent: 'BUF', team, player }
      // One player in six is on a bye in odd weeks: no opponent, no ADP.
      const bye = (i % 6 === 5 && week % 2 === 1) || (id === BACK && (week === 14 || week === 15))
      const stats: Record<string, number> = bye ? {} : { rush_yd: 250 - i * 4 + (week === 16 ? drift * (i % 3) : 0) }
      if (p < 4 && !bye) stats.adp_dd_ppr = 1 + i * 4 + p + (week === 16 ? drift * (i % 5) : 0)
      return { player_id: id, stats, opponent: bye ? null : 'BUF', team, player }
    })
    return new Response(JSON.stringify((kind === 'projections' ? quiet(`${season}/${week}`) : unplayed.includes(season)) ? [] : rows))
  })
})
afterEach(() => vi.unstubAllGlobals())

const open = async (season: string, week: number | null) => {
  vi.resetModules()
  const { buildDemo } = await import('./demo')
  const demo = await buildDemo(season, week)
  return { ...demo, me: demo.rosters.find((r) => r.owner_id === demo.meId)! }
}
const record = (r: Roster) => [r.settings!.wins, r.settings!.losses, r.settings!.ties, r.settings!.fpts, r.settings!.fpts_decimal]
/** A team's best lineup and the one it set, on projections that drop four points per ten players down. */
const gainOf = (league: League, r: Roster) => {
  const points = (id: string) => (hurt.includes(id) ? 0 : scoreStats({ rush_yd: 250 - Number(id.replace(/\D/g, '')) * 4 }, league.scoring_settings))
  const active = r.players!.filter((id) => !r.reserve!.includes(id))
  const best = optimizeLineup(starterSlots(league.roster_positions), active.map((id) => ({ id, positions: [id.replace(/\d/g, '')], points: points(id) })))
  const ids = best.slots.map((s) => s.playerId!)
  return { gain: best.total - r.starters!.reduce((s, id) => s + points(id), 0), changes: ids.filter((id) => !r.starters!.includes(id)).length }
}

describe('demo league', () => {
  it('gives every team a full roster of its own and a full lineup', async () => {
    const { rosters } = await open('2026', 16)
    const all = rosters.flatMap((r) => r.players!)
    expect(all).toHaveLength(160)
    expect(new Set(all).size).toBe(160)
    for (const r of rosters) {
      expect(r.starters).toHaveLength(10)
      expect(r.starters!.every((id) => r.players!.includes(id) && !r.reserve!.includes(id))).toBe(true)
    }
  })

  it('leaves you one lineup mistake and a healthy player on IR, and nobody else any', async () => {
    const { league, rosters, me } = await open('2026', 16)
    expect(gainOf(league, me).changes).toBe(1)
    expect(gainOf(league, me).gain).toBeGreaterThan(0)
    expect(me.reserve).toHaveLength(1)
    for (const r of rosters.filter((x) => x !== me)) {
      expect(gainOf(league, r).gain).toBeCloseTo(0)
      expect(r.reserve).toEqual([])
    }
  })

  it('starts nobody who is out', async () => {
    hurt = ['RB0', 'WR1', 'QB2']
    const { rosters, me } = await open('2026', 16)
    expect(rosters.flatMap((r) => r.starters!).filter((id) => hurt.includes(id))).toEqual([])
    expect(hurt).not.toContain(me.reserve![0])
  })

  it('keeps rosters, records and the bracket all week while projections move', async () => {
    const a = await open('2026', 16)
    drift = 3
    const b = await open('2026', 16)
    expect(b.rosters.map((r) => r.players)).toEqual(a.rosters.map((r) => r.players))
    expect(b.rosters.map(record)).toEqual(a.rosters.map(record))
    expect(b.brackets).toEqual(a.brackets)
    expect(b.trades).toEqual(a.trades)
    expect(b.meId).toBe(a.meId)
  })

  it('has records that are the results of its own matchups', async () => {
    const { rosters, matchups } = await open('2026', 10)
    const table = new Map(rosters.map((r) => [r.roster_id, { wins: 0, losses: 0, ties: 0, pf: 0 }]))
    for (let w = 1; w < 10; w++) {
      const rows = await matchups(w)
      for (const r of rows) {
        const opp = rows.find((x) => x.matchup_id === r.matchup_id && x !== r)!
        const line = table.get(r.roster_id)!
        line[r.points! > opp.points! ? 'wins' : r.points! < opp.points! ? 'losses' : 'ties']++
        line.pf += r.points!
        expect(r.points).toBeCloseTo(r.starters!.reduce((s, id) => s + (r.players_points![id] ?? 0), 0))
      }
    }
    for (const r of rosters) {
      const { pf, ...line } = table.get(r.roster_id)!
      expect(r.settings).toMatchObject(line)
      expect(r.settings!.fpts! + r.settings!.fpts_decimal! / 100).toBeCloseTo(pf)
    }
  })

  it.each([15, 16, 17, 18])('has you playing for the title in Week %i, in a game Matchup can find', async (week) => {
    const { league, me, brackets, matchups } = await open('2026', week)
    const status = seasonStatus(me.roster_id, brackets, league.settings, week)
    expect(status).toMatchObject({ kind: 'game', title: true })
    const rows = await matchups(week)
    const mine = rows.find((r) => r.roster_id === me.roster_id)!
    const opp = rows.find((r) => r.matchup_id === mine.matchup_id && r !== mine)!
    expect(status.kind === 'game' && status.opponent).toBe(opp.roster_id)
    expect(mine.starters).toEqual(me.starters)
  })

  it('has three finished trades, one of them yours, with every player where he was sent', async () => {
    const { rosters, me, trades, matchups } = await open('2026', 16)
    expect(trades).toHaveLength(3)
    expect(trades.filter((t) => t.roster_ids.includes(me.roster_id))).toHaveLength(1)
    for (const t of trades) {
      const before = await matchups(t.leg - 1)
      const after = await matchups(t.leg)
      const has = (rows: { roster_id: number; players: string[] | null }[], id: string) => rows.find((r) => r.players!.includes(id))!.roster_id
      for (const [id, to] of Object.entries(t.adds!)) {
        expect(has(rosters, id)).toBe(to)
        expect(has(after, id)).toBe(to)
        expect(has(before, id)).toBe(t.drops![id])
      }
    }
  })

  it('still opens in a week without projections, and before the season has any', async () => {
    quiet = (key) => key === '2026/16'
    expect((await open('2026', 16)).me.starters).toHaveLength(10)
    quiet = (key) => key.startsWith('2027')
    const last = await open('2027', 1)
    expect(last.league.season).toBe('2026')
    expect(last.rosters.every((r) => r.players!.length === 16)).toBe(true)
    expect(last.league.replay).toBe(10)
    expect((await open('2026', 16)).league.replay).toBeUndefined()
    quiet = () => true
    await expect(open('2027', 1)).rejects.toThrow('demo projections')
  })

  it.each([['2026', []], ['2027', ['2027']]])('replays Week 10 of the last finished season when %s is not on', async (season, coming) => {
    unplayed = coming
    hurt = ['RB0', 'WR1', 'QB2']
    const { league, rosters, trades, matchups } = await open(season, null)
    expect(league).toMatchObject({ season: '2026', replay: 10 })
    expect(rosters.every((r) => r.settings!.wins! + r.settings!.losses! + r.settings!.ties! === 9)).toBe(true)
    // That week's scores are held back, and today's injuries keep nobody out.
    expect((await matchups(9)).some((r) => r.points! > 0)).toBe(true)
    expect((await matchups(10)).every((r) => r.points === 0 && r.starters!.length === 10)).toBe(true)
    expect(rosters.flatMap((r) => r.starters!)).toEqual(expect.arrayContaining(hurt))
    const ends = Date.UTC(2026, 8, 9) + 9 * 7 * 86_400_000
    expect(trades.every((t) => t.leg < 10 && t.created < ends)).toBe(true)
  })

  it("has a replay's players on that week's teams, without today's injuries", async () => {
    vi.resetModules()
    const { asReplayed } = await import('./demo')
    const now = { id: 'RB3', pos: 'RB', team: null, injury: 'IR', status: 'Injured Reserve', practice: 'DNP', newsUpdated: 1, week: { plays: 0 } } as unknown as Player
    const then = (await asReplayed(new Map([[now.id, now]]), '2026', 10)).get(now.id)
    expect(then).toMatchObject({ team: 'T3', injury: null, status: null, practice: null, newsUpdated: null, week: undefined })
  })

  it("never asks Sleeper's league endpoints", async () => {
    vi.resetModules()
    const { buildDemo, DEMO_ID } = await import('./demo')
    const { getBrackets, getMatchupRows, getPairings, getRosterWeeks, getTrades, getWaiverClaims } = await import('./sleeper')
    await buildDemo('2026', 12)
    expect((await getBrackets(DEMO_ID)).winners).toEqual([])
    expect(await getMatchupRows(DEMO_ID, 12)).toHaveLength(10)
    expect(await getPairings(DEMO_ID, 13)).toHaveLength(5)
    expect((await getRosterWeeks(DEMO_ID, [1])).get(1)?.size).toBe(10)
    expect(await getTrades(DEMO_ID)).toHaveLength(3)
    expect(await getWaiverClaims(DEMO_ID)).toEqual([])
    expect(asked.filter((u) => u.includes('/league/'))).toEqual([])
  })
})
