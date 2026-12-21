// The week's games as they stand: shared by the /api/live function and the app.

export type GameState = 'pre' | 'live' | 'final'

export interface LiveGame {
  home: string
  away: string
  /** Kickoff, ms since epoch (0 when the source doesn't say). */
  kickoff: number
  state: GameState
  /** Share of regulation still to play: 1 before kickoff, 0 at the final whistle. */
  left: number
  /** 1-4, 5+ = overtime; 0 before kickoff. */
  period: number
  /** Game clock as shown, e.g. "8:12". */
  clock: string
  halftime: boolean
  homeScore: number
  awayScore: number
}

export interface LiveSnapshot {
  updatedAt: number
  season: string
  week: number
  games: LiveGame[]
}
