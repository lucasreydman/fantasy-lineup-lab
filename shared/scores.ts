/** One NFL game's state, by each team's Sleeper abbreviation, from /api/scores. */
export interface ScoreGame {
  state: 'pre' | 'in' | 'post'
  period: number
  /** Seconds left in the period. */
  clock: number
  /** ESPN's short status: "2nd 5:59", "Halftime", "Final/OT". */
  detail: string
  kickoff: number
}

export interface ScoresSnapshot {
  season: string
  week: number
  games: Record<string, ScoreGame>
}
