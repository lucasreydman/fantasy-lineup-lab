import { describe, expect, it } from 'vitest'
import { choppedPlaces, myLeagueStatus, seasonResult } from './bracket'
import { DEMO_ID } from './demo'
import { choppedWeek, finalWeek, isChopped, seasonOver, weekFor } from './season'
import type { BracketMatch, League, NflState, Roster, Team } from './types'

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
