import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trimPlayers } from '../../shared/players'
import { carryPairs, pairRows } from './sleeper'
import type { League, MatchupRow, Player } from './types'
import { restOfWeek } from './week.fixture'

/** Sleeper, faked: `reply` decides what each URL answers. A fresh copy of the module per test, so nothing is remembered between them. */
let asked: string[] = []
let reply: (url: string) => unknown = () => []
/** The season's schedule, asked for once beside the weekly feeds; not counted in `asked`. */
let games: unknown = null
const down = (status: number) => new Response('{}', { status })

beforeEach(() => {
  asked = []
  reply = () => []
  games = null
  vi.resetModules()
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/schedule/')) return new Response(JSON.stringify(games))
    asked.push(url)
    const r = await reply(url)
    return r instanceof Response ? r : new Response(JSON.stringify(r))
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('who was dropped in a league', () => {
  const move = { status: 'complete', created: 5, status_updated: 5, adds: null, drops: { fa: 1 } }

  it('is asked for once more when it fails, then left unknown, never thrown', async () => {
    const { readDrops } = await import('./waivers')
    let fails = 1
    reply = (url) => (url.includes('/transactions/17') ? (fails-- > 0 ? down(500) : [move]) : [])
    expect([...(await readDrops('L', 17))!]).toEqual([['fa', 5]])
    reply = () => down(500)
    expect(await readDrops('L', 17)).toBeNull()
  })

  it('is given up on when it hangs', async () => {
    const { readDrops } = await import('./waivers')
    reply = () => new Promise(() => undefined)
    vi.useFakeTimers()
    const got = readDrops('L', 17)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await got).toBeNull()
    vi.useRealTimers()
  })
})

describe('when Sleeper is down', () => {
  const HOUR = 3_600_000
  /** The device's trimmed player list, saved this long ago. */
  const saved = (age: number) => {
    const store = new Map([['sleeper:players:v3', JSON.stringify({ t: Date.now() - age, v: [['old', 'Old', 'Copy', 'WR', 'WR', 'BUF']] })]])
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
  }
  const FRESH = { new: { first_name: 'New', last_name: 'Copy', position: 'WR', fantasy_positions: ['WR'], team: 'KC' } }

  it('opens on an expired player list only when a new one cannot be had', async () => {
    const { getPlayers } = await import('./sleeper')
    saved(30 * HOUR)
    reply = () => down(503)
    expect([...(await getPlayers()).keys()]).toEqual(['old'])
    reply = () => FRESH
    expect([...(await getPlayers()).keys()]).toEqual(['new'])
    // The new list was kept: no third download.
    await getPlayers()
    expect(asked.filter((u) => u.endsWith('/v1/players/nfl'))).toHaveLength(2)
  })

  it('offers a list from the last two weeks to open on while the new one comes', async () => {
    const { olderPlayers } = await import('./sleeper')
    const offered = (age: number) => (saved(age), olderPlayers()?.get('old')?.team ?? null)
    expect([offered(3 * 24 * HOUR), offered(13 * 24 * HOUR)]).toEqual(['BUF', 'BUF'])
    // Today's needs no stand-in; past two weeks it's too old to be one.
    expect([offered(2 * HOUR), offered(15 * 24 * HOUR)]).toEqual([null, null])
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    expect(olderPlayers()).toBeNull()
    expect(asked).toEqual([])
  })

  describe('our own copy of the player list', () => {
    const slim = (updatedAt: number) => ({ updatedAt, players: trimPlayers(FRESH) })
    const ours = (answer: () => unknown) => (reply = (url) => (url === '/api/players' ? answer() : { ...FRESH, sleeper: FRESH.new }))

    it('is enough, and counts as old as it is', async () => {
      const { getPlayers, olderPlayers } = await import('./sleeper')
      saved(30 * HOUR)
      ours(() => slim(Date.now() - 23 * HOUR))
      expect([...(await getPlayers()).values()]).toMatchObject([{ id: 'new', team: 'KC', positions: ['WR'] }])
      expect(asked).toEqual(['/api/players'])
      expect(olderPlayers()).toBeNull()
      vi.useFakeTimers({ now: Date.now() + 2 * HOUR })
      expect(olderPlayers()?.has('new')).toBe(true)
      vi.useRealTimers()
    })

    it.each([
      ['an error', () => down(500)],
      ['a web page', () => new Response('<!doctype html>')],
      ['nothing in it', () => ({ updatedAt: Date.now(), players: [] })],
      ['another shape', () => ({ error: 'x' })],
    ])('gives way to Sleeper on %s', async (_, answer) => {
      const { getPlayers } = await import('./sleeper')
      saved(30 * HOUR)
      ours(answer)
      expect([...(await getPlayers()).keys()]).toEqual(['new', 'sleeper'])
    })

    it('is never a short list or an error dressed as one', async () => {
      const all = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`p${i}`, FRESH.new]))
      const { GET } = await import('../../api/players')
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      for (const answer of [() => down(503), () => FRESH]) {
        reply = answer
        expect((await GET()).status).toBe(502)
      }
      reply = () => ({ ...all, coach: { first_name: 'A', last_name: 'Guard', position: 'G', fantasy_positions: null } })
      const res = await GET()
      expect([res.status, (await res.json()).players.length]).toEqual([200, 1200])
      vi.restoreAllMocks()
    })
  })

  it("puts this week's team and tag over an old list, and drops what went with the old tag", async () => {
    const { withLiveInjuries } = await import('./sleeper')
    const was = { id: 'back', pos: 'RB', team: 'NYJ', injury: 'IR', status: 'Inactive', practice: 'DNP' } as unknown as Player
    reply = () => [...restOfWeek, { player_id: 'back', stats: {}, opponent: 'BUF', player: { team: 'KC', injury_status: null } }]
    const now = (await withLiveInjuries(new Map([['back', was]]), '2026', 16)).get('back')
    expect(now).toMatchObject({ team: 'KC', injury: null, status: null, practice: null })
  })

  it("dates a tag by the newest news in the copy it came from, and an older copy from the device changes nothing", async () => {
    const { withLiveInjuries } = await import('./sleeper')
    const was = { id: 'x', pos: 'RB', team: 'KC', injury: 'Questionable' } as unknown as Player
    const copy = (week: number, tag: string, news: number, kept = true) => {
      reply = () => new Response(JSON.stringify([...restOfWeek, { player_id: 'x', stats: {}, opponent: 'BUF', player: { team: 'KC', injury_status: tag } }, { player_id: 'y', stats: {}, opponent: 'BUF', player: { team: 'KC', news_updated: news } }]), { headers: kept ? { 'x-kept': '1' } : {} })
      return (m: Map<string, Player>) => withLiveInjuries(m, '2026', week)
    }
    const fresh = await copy(11, 'Out', 5_000_000)(new Map([['x', was]]))
    expect(fresh.get('x')).toMatchObject({ injury: 'Out', injuryAt: 5_000_000 })
    expect(await copy(12, 'Questionable', 4_000_000)(fresh)).toBe(fresh)
    expect(await copy(13, 'Out', 5_060_000)(fresh)).toBe(fresh)
    expect((await copy(14, 'Out', 6_000_000)(fresh)).get('x')).toMatchObject({ injury: 'Out', injuryAt: 6_000_000, injuryRead: 6_000_000 + 6 * 3_600_000 })
    // Straight from Sleeper: read now however old its news is, and newer than what's known though the man with the newest news is gone from it.
    const now = Date.now()
    const direct = (await copy(15, 'Doubtful', 4_000_000, false)(fresh)).get('x')!
    expect(direct.injury).toBe('Doubtful')
    expect(direct.injuryRead).toBeGreaterThanOrEqual(now)
  })

  it('knows a tag from the kept list is no newer than the list', async () => {
    const t = Date.now() - 3_600_000
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ t, v: [['x', 'A', 'B', 'CB', 'CB', 'KC', 'Out'], ['y', 'A', 'C', 'CB', 'CB', 'KC', null]] }), setItem: () => undefined })
    const { getPlayers } = await import('./sleeper')
    const all = await getPlayers()
    expect([all.get('x')!.injuryRead, all.get('y')!.injuryRead]).toEqual([t, undefined])
  })

  it('says so when there is no player list at all', async () => {
    const { getPlayers } = await import('./sleeper')
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    reply = () => down(503)
    await expect(getPlayers()).rejects.toThrow('503')
  })

  describe('for projections', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())
    const ids = Array.from({ length: 60 }, (_, i) => `p${i}`)
    const line = { 16: { stats: { rec: 5 }, opponent: 'BUF' } }

    it('leaves a player it could not load out, and asks again next time', async () => {
      const { getProjectionsFor } = await import('./sleeper')
      reply = (url) => (url.includes('/p7?') ? down(429) : line)
      const first = getProjectionsFor(ids, '2026')
      await vi.runAllTimersAsync()
      expect((await first).size).toBe(59)
      expect((await first).has('p7')).toBe(false)
      reply = () => line
      expect((await getProjectionsFor(['p7'], '2026')).get('p7')?.[16]?.stats).toEqual({ rec: 5 })
    })

    it('gives up on the rest once it is plainly an outage', async () => {
      const { getProjectionsFor } = await import('./sleeper')
      reply = () => down(429)
      const got = getProjectionsFor(ids, '2026')
      await vi.runAllTimersAsync()
      expect((await got).size).toBe(0)
      expect(new Set(asked).size).toBeLessThan(15)
    })

    it('does not take an outage for an empty waiver wire', async () => {
      const { freeAgentShortlist } = await import('./waivers')
      reply = () => down(429)
      await expect(freeAgentShortlist('2026', 16, new Set(), new Map(), ['WR'], {})).rejects.toThrow('429')
    })
  })
})

describe('a projection feed with no projections in it', () => {
  const load = async (rows: unknown, season = '2026') => {
    const { getWeekProjections } = await import('./sleeper')
    reply = () => rows
    return getWeekProjections(season, [16])
  }

  it('is an error, and is asked for again', async () => {
    const { NoProjections } = await import('./sleeper')
    await expect(load(restOfWeek.map((r) => ({ ...r, opponent: null, stats: {} })))).rejects.toBeInstanceOf(NoProjections)
    expect((await load(restOfWeek)).size).toBe(160)
    expect(asked).toHaveLength(2)
  })

  it('does not stop a season from before the archive, whose trades are still graded', async () => {
    expect((await load([], '2017')).size).toBe(0)
  })

  it("leaves a defenders' feed and the per-player one alone", async () => {
    const { getWeekProjections, getPlayerProjections } = await import('./sleeper')
    reply = (url) => (url.includes('/player/') ? {} : url.includes('position[]=LB') ? [] : restOfWeek)
    expect((await getWeekProjections('2026', [16], true)).size).toBe(160)
    expect(await getPlayerProjections('p1', '2026')).toEqual({})
  })
})

describe('the league a finished one was renewed as', () => {
  const old = { league_id: 'old', season: '2026' }

  it("is the one in next season's list that came from it", async () => {
    const { getRenewal } = await import('./sleeper')
    reply = () => [{ league_id: 'other', previous_league_id: 'x' }, { league_id: 'new', previous_league_id: 'old' }]
    expect((await getRenewal(old, 'u1'))?.league_id).toBe('new')
    expect(asked).toEqual([expect.stringContaining('/user/u1/leagues/nfl/2027')])
  })

  it("is nothing when it hasn't been renewed or can't be looked up", async () => {
    const { getRenewal } = await import('./sleeper')
    reply = () => [{ league_id: 'other', previous_league_id: null }]
    expect(await getRenewal(old, 'u1')).toBeNull()
    reply = () => null
    expect(await getRenewal(old, 'u1')).toBeNull()
    reply = () => down(500)
    expect(await getRenewal(old, 'u1')).toBeNull()
  })
})

describe('finished weeks', () => {
  it('are marked to be kept, all but the latest, which can still be corrected', async () => {
    const { getWeekStats, getTeamWeeks, getWeekProjections } = await import('./sleeper')
    await Promise.all([getWeekStats('2026', [1, 2, 3]), getTeamWeeks('2026', [1, 2, 3])])
    expect(asked.map((u) => u.endsWith('&final=1'))).toEqual([true, true, false])
    asked = []
    reply = () => restOfWeek
    await getWeekProjections('2026', [1, 2])
    expect(asked.some((u) => u.includes('final'))).toBe(false)
  })

  it('are asked for once between the head start and the tab that needs them', async () => {
    const { getWeekProjections, getWeekStats, preloadAdvice } = await import('./sleeper')
    reply = (url) => (url.includes('/projections/') ? restOfWeek : down(500))
    // A week of stats that can't be had is the tab's to report, not a crash.
    await preloadAdvice({ season: '2026', settings: { playoff_week_start: 15, playoff_teams: 6 }, roster_positions: ['QB'] } as unknown as League, 16)
    expect(asked.map((u) => u.match(/(projections|stats)\/nfl\/2026\/(\d+)/)!.slice(1).join(' '))).toEqual(
      expect.arrayContaining(['projections 16', 'projections 17', 'stats 1', 'stats 15']),
    )
    expect(asked).toHaveLength(17)
    await getWeekProjections('2026', [16, 17])
    expect(asked).toHaveLength(17)
    await expect(getWeekStats('2026', [15])).rejects.toThrow('500')
  })
})

describe('a player hurt past this week', () => {
  it("has no line before Sleeper expects him back, and a date on his next game says nothing", async () => {
    const { getWeekProjections } = await import('./sleeper')
    const back = (player_id: string, injury_return_date: string) => ({ player_id, stats: { rush_yd: 80 }, opponent: 'BUF', team: 'NYJ', date: '2026-12-27', player: { position: 'RB', metadata: { injury_return_date } } })
    reply = () => [back('out', '2027-02-15'), back('soon', '2026-12-27'), ...restOfWeek]
    const all = await getWeekProjections('2026', [16], false, true)
    expect([all.get('out')![16], all.get('soon')![16]?.stats]).toEqual([undefined, { rush_yd: 80 }])
  })
})

describe('defenders', () => {
  const row = (player_id: string, stats: Record<string, number>) => ({ player_id, stats, opponent: 'BUF', team: 'NYJ' })
  const league = (...roster_positions: string[]) => ({ roster_positions })

  beforeEach(() => {
    reply = (url) => (url.includes('position[]=LB') ? [row('backer', { idp_tkl: 7 })] : [row('back', { rush_yd: 80 }), ...restOfWeek])
  })

  it('are only wanted by a league that starts them', async () => {
    const { startsDefenders } = await import('./sleeper')
    expect(startsDefenders(league('QB', 'FLEX', 'K', 'DEF', 'BN'))).toBe(false)
    expect(startsDefenders(league('QB', 'FLEX', 'IDP_FLEX', 'BN'))).toBe(true)
    expect(startsDefenders(league('QB', 'DB', 'BN'))).toBe(true)
  })

  it('come with the projections and the live stat lines when asked for, and cost no request when not', async () => {
    const { getWeekProjections, fetchWeekStats } = await import('./sleeper')
    const offense = await getWeekProjections('2026', [16])
    expect([offense.has('back'), offense.has('backer')]).toEqual([true, false])
    expect(asked).toHaveLength(1)
    const both = await getWeekProjections('2026', [16], true)
    expect(both.get('backer')?.[16]?.stats).toEqual({ idp_tkl: 7 })
    expect(both.get('back')?.[16]?.stats).toEqual({ rush_yd: 80 })
    // The offense's copy is reused.
    expect(asked).toHaveLength(2)
    expect((await fetchWeekStats('2026', 16, true)).map((r) => r.player_id).filter((id) => !id.startsWith('rest'))).toEqual(['back', 'backer'])
  })
})

describe('home and away', () => {
  const at = async () => {
    const { getWeekProjections } = await import('./sleeper')
    reply = () => [{ player_id: 'back', stats: { rush_yd: 80 }, opponent: 'BUF', team: 'NYJ' }, ...restOfWeek]
    return (await getWeekProjections('2026', [16])).get('back')?.[16]?.away
  }

  it('come from the schedule, for that week only', async () => {
    games = [{ week: 16, home: 'BUF', away: 'NYJ' }]
    expect(await at()).toBe(true)
    vi.resetModules()
    games = [{ week: 15, home: 'BUF', away: 'NYJ' }, { week: 16, home: 'NYJ', away: 'BUF' }]
    expect(await at()).toBe(false)
  })

  it("aren't guessed at without it", async () => {
    expect(await at()).toBeUndefined()
  })
})

describe('a two-week round', () => {
  it('carries a two-week round into its second week, where Sleeper lists no pairings', () => {
    const rows = (ids: (number | null)[]) => ids.map((matchup_id, i) => ({ roster_id: i + 1, matchup_id }) as MatchupRow)
    expect(pairRows(carryPairs(rows([null, null, null]), rows([1, null, 1])))).toEqual([[1, 3]])
    expect(pairRows(carryPairs(rows([2, 2, null]), rows([1, null, 1])))).toEqual([[1, 2]])
    expect(pairRows(carryPairs(rows([null, null])))).toEqual([])
  })
})

describe('after a tap on Refresh', () => {
  const TAP = '1800000000000'
  const ROSTERS = 'https://api.sleeper.app/v1/league/1/rosters'
  /** This start was asked for with the button, or it's a later one with the app still open. */
  const tapped = (fresh: boolean) => {
    const kept = new Map([['refresh:since', TAP]])
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) })
    vi.stubGlobal('document', { documentElement: { dataset: fresh ? { fresh: '' } : {} } })
    vi.stubGlobal('performance', { now: () => 1_000 })
    return kept
  }

  it("asks Sleeper for copies no older than the tap: rosters, lineups, the league and the list of leagues", async () => {
    tapped(true)
    const { getLeague, getLeagues, getLeagueUsers, getMatchupRows, getRosters } = await import('./sleeper')
    await Promise.all([getRosters('1'), getMatchupRows('1', 17), getLeague('1'), getLeagueUsers('1'), getLeagues('9', '2026')])
    expect(asked).toHaveLength(5)
    expect(asked.every((u) => u.endsWith(`?fresh=${TAP}`))).toBe(true)
  })

  it('goes on doing so while the app stays open', async () => {
    tapped(false)
    const { getRosters } = await import('./sleeper')
    await getRosters('1')
    expect(asked).toEqual([`${ROSTERS}?since=${TAP}`])
  })

  it("takes an older copy when it must, and then doesn't say it's updated", async () => {
    const kept = tapped(true)
    reply = (url) => (url.includes('fresh=') ? down(503) : [{ roster_id: 1 }])
    const { getRosters } = await import('./sleeper')
    const { markRefreshed, refreshedAt } = await import('./refresh')
    markRefreshed()
    expect(refreshedAt()).not.toBeNull()
    expect(await getRosters('1')).toEqual([{ roster_id: 1 }])
    markRefreshed()
    expect(refreshedAt()).toBeNull()
    expect(kept.has('refresh:at')).toBe(false)
  })

  it('leaves the address alone when it was never tapped', async () => {
    const { getRosters } = await import('./sleeper')
    await getRosters('1')
    expect(asked).toEqual([ROSTERS])
  })
})
