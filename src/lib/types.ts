import type { Practice } from '../../shared/whoPlays'

export interface Player {
  id: string
  first: string
  last: string
  pos: string
  /** Positions this player is eligible at (Sleeper `fantasy_positions`). */
  positions: string[]
  team: string | null
  injury: string | null
  /** Sleeper roster status: Active, Injured Reserve, PUP, ... */
  status: string | null
  /** Practice participation this week, e.g. "Limited" */
  practice: string | null
  espnId: number | null
  /** Sleeper search rank: lower = more relevant; used to break name ties */
  rank: number | null
  /** Injury detail: body part ("Hamstring"), notes ("Sprain"), when it started (YYYY-MM-DD) */
  bodyPart: string | null
  injuryNotes: string | null
  injuryStart: string | null
  /** Practice report detail, when Sleeper has one */
  practiceNote: string | null
  /** His tag was still this one at this time (ms), by Sleeper's own clock. Absent: not known. */
  injuryAt?: number
  /** And was read no later than this (ms), give or take 10 minutes. */
  injuryRead?: number
  /** When Sleeper last got news for this player (ms) */
  newsUpdated: number | null
  /** This week's game, from the injury reports (reports.ts); absent when nothing is reported. */
  week?: ThisWeek
}

/** Where a player stands for this week's game: every source's word on him, and the odds. */
export interface ThisWeek {
  /** The designation to plan on. `Player.injury` stays Sleeper's own, which IR slots and later weeks go by. */
  status: string | null
  /** The reports or ESPN say worse than Sleeper does. */
  fromReport: boolean
  practice: Practice | null
  /** His team listed its game statuses and he has none. */
  cleared: boolean
  /** Chance he plays. */
  plays: number
  /** What he scores if he plays listed Questionable, as a share of his projection. */
  hurt?: number
  /** His practices this week, a letter for each of `on` so far (`InjuryReport.days`). */
  days?: string
  on?: string[]
  /** His team has listed him Questionable. */
  official?: boolean
  /** He didn't play in his team's last game. */
  missed?: boolean
  says?: { text: string; at: number }
  kind?: 'hamstring' | 'illness'
  /** Out or Doubtful, but for his last game: nobody has said about this one, so his odds of a return decide (availability.ts). */
  carried?: boolean
  /** `status` is a Sleeper tag newer and worse than what the projections go by. Questionable is only shown, worse counts (`own`). */
  newer?: boolean
  /** The week in which Sleeper's Out or Doubtful counts over the projections' odds: `status` and `plays` go by it. */
  own?: number
}

export interface NewsItem {
  title: string
  description: string | null
  analysis: string | null
  url: string | null
  source: string
  published: number
}

export interface League {
  league_id: string
  name: string
  season: string
  avatar: string | null
  total_rosters: number
  /** Last season's league this one was renewed from. */
  previous_league_id?: string | null
  /** pre_draft, drafting, in_season, post_season, complete */
  status?: string
  roster_positions: string[]
  scoring_settings: Record<string, number>
  /** The demo out of season: the finished week it plays again, as it stood before kickoff. */
  replay?: number
  settings: {
    playoff_week_start?: number
    start_week?: number
    reserve_slots?: number
    taxi_slots?: number
    [k: string]: unknown
  }
}

export interface Roster {
  roster_id: number
  owner_id: string | null
  co_owners?: string[] | null
  players: string[] | null
  starters: string[] | null
  reserve: string[] | null
  taxi: string[] | null
  settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number; eliminated?: number }
}

export interface LeagueUser {
  user_id: string
  display_name: string
  avatar: string | null
  metadata?: { team_name?: string; avatar?: string } | null
}

export interface NflState {
  week: number
  display_week: number
  season: string
  season_type: string
  previous_season?: string
  /** First day of Week 1 (YYYY-MM-DD), a Wednesday. */
  season_start_date?: string
}

/** One week of raw projected stats for a player; null = bye / no projection. */
export interface WeekProjection {
  stats: Record<string, number>
  opponent: string | null
  /** Left out when the schedule couldn't be had. */
  away?: boolean
}

/** Raw projections per week, index = week number (1..18). */
export type PlayerProjections = Record<number, WeekProjection | null>

export interface Team {
  rosterId: number
  name: string
  ownerName: string
  avatarUrl: string | null
  ownerIds: string[]
  /** Players counting against the active roster limit. */
  active: string[]
  reserve: string[]
  taxi: string[]
  /** The lineup the manager has set in Sleeper this week, in slot order ('0' = empty slot). */
  starters?: string[]
  /** Standings so far (median games included when the league plays them). */
  record: { wins: number; losses: number; ties: number; pf: number }
  /** Chopped leagues: the week this team went out. */
  eliminated?: number
}

/** A transaction (trade, waiver claim, free-agent add) as Sleeper's feed reports it. */
export interface RawTrade {
  transaction_id: string
  type: string
  status: string
  status_updated: number
  created: number
  leg: number
  roster_ids: number[]
  /** player id -> roster that received him */
  adds: Record<string, number> | null
  drops: Record<string, number> | null
  draft_picks: { season: string; round: number; roster_id: number; previous_owner_id: number; owner_id: number }[] | null
  waiver_budget: { sender: number; receiver: number; amount: number }[] | null
  /** Waiver claims carry the winning bid here. */
  settings?: { waiver_bid?: number } | null
}

/**
 * One game in a Sleeper playoff bracket. A side is a roster (`t1`/`t2`) or, until the
 * earlier game is decided, the winner or loser of that game (`t1_from`/`t2_from`).
 * `p` marks a placement game: 1 the final, 3 the third-place game, 5 the fifth.
 */
export interface BracketMatch {
  m: number
  r: number
  t1: number | null
  t2: number | null
  w: number | null
  l: number | null
  p?: number | null
  t1_from?: { w?: number; l?: number } | null
  t2_from?: { w?: number; l?: number } | null
  /** Settled here on the final scores, not posted by Sleeper yet: the week it was played (see settle.ts). */
  unofficial?: number
}

/** A roster's line in Sleeper's weekly matchups feed: live points and the lineup set. */
export interface MatchupRow {
  roster_id: number
  matchup_id: number | null
  starters: string[] | null
  players: string[] | null
  players_points: Record<string, number> | null
  points: number | null
}
