import { describe, expect, it } from 'vitest'
import { choppedPlaces, myLeagueStatus, seasonResult } from './bracket'
import { DEMO_ID } from './demo'
import { beforeSeason, choppedWeek, feedReady, finalWeek, isChopped, seasonOver, undrafted, weekFor, weeksAhead } from './season'
import type { BracketMatch, League, NflState, Roster, Team } from './types'
import weeks2026 from './weeks.fixture.json'

const nfl = (x: Partial<NflState> = {}): NflState => ({ week: 16, display_week: 16, season: '2026', season_type: 'regular', ...x })
const offseason = nfl({ week: 0, season: '2027', previous_season: '2026', season_type: 'off' })
const league = (x: Partial<League> = {}): League => ({
  league_id: '1', name: 'L', season: '2026', avatar: null, total_rosters: 4, status: 'post_season',
  roster_positions: [], scoring_settings: {}, settings: { playoff_week_start: 15, playoff_teams: 6 }, ...x,
})
const chopped = league({ status: 'in_season', settings: { type: 3, playoff_week_start: 0, last_chopped_leg: 3, last_scored_leg: 3 } })
const team = (rosterId: number, wins: number, eliminated?: number): Team => ({
  rosterId, name: `T${rosterId}`, ownerName: '', avatarUrl: null, ownerIds: [], active: [], reserve: [], taxi: [],
  record: { wins, losses: 14 - wins, ties: 0, pf: 1000 + rosterId }, eliminated,
})
// Four teams, no byes: 1 beat 2 in the final. Roster 5 missed.
const winners: BracketMatch[] = [
  { m: 1, r: 1, t1: 1, t2: 4, w: 1, l: 4 },
  { m: 2, r: 1, t1: 2, t2: 3, w: 2, l: 3 },
  { m: 3, r: 2, p: 1, t1: 1, t2: 2, w: 1, l: 2 },
]

describe('where the season is', () => {
  it('is over once Sleeper says so, the season has passed, or the last playoff week has', () => {
    expect(seasonOver(league(), nfl({ week: 17 }))).toBe(false)
    expect(seasonOver(league(), nfl({ week: 18 }))).toBe(true)
    expect(seasonOver(league({ status: 'complete' }), nfl({ week: 17 }))).toBe(true)
    expect(seasonOver(league(), offseason)).toBe(true)
    expect(seasonOver(league(), nfl({ week: 1, season_type: 'post' }))).toBe(true)
  })

  it('is not over for a renewed league, one still playing in Week 18, or the demo', () => {
    expect(seasonOver(league({ season: '2027', status: 'pre_draft' }), offseason)).toBe(false)
    expect(seasonOver(league({ season: '2027', status: 'pre_draft' }), nfl({ week: 18 }))).toBe(false)
    expect(seasonOver(league({ settings: { playoff_week_start: 16, playoff_teams: 6 } }), nfl({ week: 18 }))).toBe(false)
    expect(seasonOver(league({ settings: { playoff_week_start: 0 }, status: 'in_season' }), nfl({ week: 18 }))).toBe(false)
    expect(seasonOver(league({ league_id: DEMO_ID }), nfl({ week: 18 }))).toBe(false)
  })

  it('knows the week, and the last one a league played', () => {
    expect([weekFor(nfl(), '2026'), weekFor(offseason, '2026'), weekFor(nfl({ season_type: 'post', week: 2 }), '2026')]).toEqual([16, 1, 18])
    expect(finalWeek(league())).toBe(17)
    expect(finalWeek(league({ settings: { playoff_week_start: 0, last_scored_leg: 16 } }))).toBe(16)
    expect(finalWeek(chopped)).toBe(3)
  })
})

describe('before the season', () => {
  it('is a season still to kick off, never one that is on or finished', () => {
    const renewed = league({ season: '2027', status: 'pre_draft' })
    expect(beforeSeason(renewed, offseason)).toBe(true)
    expect(beforeSeason(renewed, nfl())).toBe(true)
    expect(beforeSeason(renewed, nfl({ season: '2027', season_type: 'pre', week: 2 }))).toBe(true)
    expect(beforeSeason(renewed, nfl({ season: '2027', week: 1 }))).toBe(false)
    expect(beforeSeason(league(), nfl())).toBe(false)
    expect(beforeSeason(league(), offseason)).toBe(false)
    // Sleeper can call it the offseason before it moves to the next season.
    expect(beforeSeason(league({ status: 'complete' }), nfl({ season_type: 'off' }))).toBe(false)
  })

  it('has no draft yet only when nobody can field a lineup', () => {
    const slots = { status: 'pre_draft', roster_positions: ['QB', 'RB', 'WR', 'BN', 'BN'] }
    const have = (...counts: number[]) => counts.map((n, i) => ({ ...team(i + 1, 0), active: Array.from({ length: n }, (_, k) => `p${i}-${k}`) }))
    expect(undrafted(league(slots), have(0, 0))).toBe(true)
    // Two keepers each: still nothing to line up.
    expect(undrafted(league(slots), have(2, 0))).toBe(true)
    // A dynasty league before its rookie draft.
    expect(undrafted(league(slots), have(5, 0))).toBe(false)
    expect(undrafted(league({ ...slots, status: 'in_season' }), have(0, 0))).toBe(false)
  })
})

describe('the projection feed', () => {
  /** Every 2026 week as Sleeper had it: per team, how many players had yards and how many only a game. */
  const week = (teams: Record<string, number[]>) =>
    Object.entries(teams).flatMap(([team, [yards, rest]]) =>
      Array.from({ length: yards + rest }, (_, i) => ({ team, opponent: 'OPP', stats: (i < yards ? { rec_yd: 20 } : { gp: 1 }) as Record<string, number> })),
    )

  it('passes in every week of 2026', () => {
    const weeks = Object.values(weeks2026 as Record<string, Record<string, number[]>>)
    expect(weeks).toHaveLength(18)
    for (const w of weeks) expect(feedReady(week(w), '2026')).toBe(true)
  })

  it('fails when it is empty, not posted yet, or has renamed what it holds', () => {
    const rows = week(weeks2026[16])
    expect(feedReady([], '2026')).toBe(false)
    expect(feedReady(rows.map((r) => ({ ...r, opponent: null, stats: { adp_dd_ppr: 1000 } })), '2027')).toBe(false)
    expect(feedReady(rows.map(({ opponent, ...r }) => ({ ...r, opp: opponent }) as never), '2026')).toBe(false)
    expect(feedReady(rows.map(({ stats, ...r }) => ({ ...r, line: stats }) as never), '2026')).toBe(false)
  })

  it('does not judge seasons from before the archive was whole', () => {
    expect(feedReady([], '2017')).toBe(true)
    expect(feedReady([], '2020')).toBe(true)
  })
})

describe('chopped leagues', () => {
  const teams = [team(1, 0, 2), team(2, 0), team(3, 0, 1), team(4, 0, 3)]

  it('places a team below everyone who outlasted it', () => {
    expect(isChopped(chopped) && !isChopped(league())).toBe(true)
    expect(choppedWeek(chopped, teams[0])).toBe(2)
    expect(choppedWeek(chopped, teams[1])).toBeNull()
    // Another kind of league never reads the field.
    expect(choppedWeek(league(), teams[0])).toBeNull()
    expect([...choppedPlaces(teams)]).toEqual([[1, 3], [2, 1], [3, 4], [4, 2]])
    expect(seasonResult(2, chopped, teams, [])).toMatchObject({ champion: 2, text: 'You won the league' })
    expect(seasonResult(1, chopped, teams, []).text).toBe('You finished 3rd of 4')
    // Two teams left: nobody has won yet.
    expect(seasonResult(2, chopped, [...teams, team(5, 0)], []).champion).toBeNull()
  })

  it('says so in the league picker', async () => {
    const rosters = teams.map((t) => ({ roster_id: t.rosterId, owner_id: `u${t.rosterId}`, players: [], starters: [], reserve: [], taxi: [], settings: { eliminated: t.eliminated } }) as Roster)
    const api = { getRosters: async () => rosters, getLeagueUsers: async () => [], getBrackets: async () => ({ winners: [], losers: [] }) }
    expect(await myLeagueStatus(chopped, 'u1', 16, false, api)).toMatchObject({ alive: false, record: null, text: { pill: 'Chopped', detail: 'Out in Week 2, 3rd of 4' } })
    expect(await myLeagueStatus(chopped, 'u2', 16, false, api)).toMatchObject({ alive: true, text: { pill: 'Still in', detail: '1 of 4 teams left' } })
    expect(await myLeagueStatus(chopped, 'u2', 1, true, api)).toMatchObject({ alive: false, text: { pill: 'Champion' } })
  })
})

describe('how a season ended', () => {
  const teams = [1, 2, 3, 4, 5].map((id) => team(id, id))
  const text = (id: number, w = winners) => seasonResult(id, league(), teams, w).text

  it('reads the places the playoffs settled', () => {
    expect(seasonResult(1, league(), teams, winners).champion).toBe(1)
    expect([1, 2, 3, 5].map((id) => text(id))).toEqual(['You won the league', 'You finished 2nd of 5', 'You made the playoffs', 'You missed the playoffs'])
  })

  it('claims no champion before the final is posted, and uses the standings where there are no playoffs', () => {
    const open = winners.map((m) => (m.p ? { ...m, w: null, l: null } : m))
    expect(seasonResult(1, league(), teams, open)).toEqual({ places: null, champion: null, text: 'You made the playoffs' })
    expect(seasonResult(4, league(), teams, [])).toEqual({ places: null, champion: null, text: 'You finished 2nd of 5' })
  })

  it('gives the picker the final place in the offseason, whatever week it is', async () => {
    const rosters = teams.map((t) => ({ roster_id: t.rosterId, owner_id: `u${t.rosterId}`, players: [], starters: [], reserve: [], taxi: [], settings: t.record }) as Roster)
    const api = { getRosters: async () => rosters, getLeagueUsers: async () => [], getBrackets: async () => ({ winners, losers: [] }) }
    const four = league({ settings: { playoff_week_start: 15, playoff_teams: 4 } })
    expect(await myLeagueStatus(four, 'u1', 1, true, api)).toMatchObject({ alive: false, text: { pill: 'Champion' } })
    expect((await myLeagueStatus(four, 'u5', 1, true, api))!.text.pill).toBe('Missed playoffs')
  })
})

describe('the weeks Power rankings plays out', () => {
  const settings = (last_scored_leg: number, playoff_week_start = 15) => ({ playoff_week_start, playoff_teams: 6, last_scored_leg })
  it('start at the next one once this one is scored', () => {
    expect(weeksAhead(settings(15), 16)).toEqual({ first: 16, last: 17, ask: [16, 17], played: false })
    expect(weeksAhead(settings(16), 16)).toEqual({ first: 17, last: 17, ask: [16, 17], played: false })
  })
  it("never ask for a week after the NFL's last, in a league that ends in Week 18", () => {
    expect(weeksAhead(settings(17, 16), 18)).toEqual({ first: 18, last: 18, ask: [18], played: false })
    expect(weeksAhead(settings(18, 16), 18)).toEqual({ first: 19, last: 19, ask: [18], played: true })
  })
})
