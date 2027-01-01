// Wire format of /api/injuries: this week's practice reports and game statuses, one row a player.

import type { InjuryReport, PracticeRow } from './whoPlays.js'

export interface InjurySource {
  /** Read within the last few minutes. */
  ok: boolean
  /** Players it lists, all positions. */
  count: number
  /** When this copy was read; null if it never was. */
  at: number | null
  error?: string
}

export type { PracticeRow }

export interface InjurySnapshot {
  updatedAt: number
  season: string
  week: number
  reports: InjuryReport[]
  sources: Record<'espn' | 'nfl' | 'teams', InjurySource>
}
