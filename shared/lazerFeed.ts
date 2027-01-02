// Wire format of /api/lazer: LAZER's files as they are, in one answer at one address.
import type { Copy, WeekFile } from './lazer/lazer.js'

export interface LazerFeed {
  /** Null when LAZER can't be reached and there is no earlier copy. */
  copy: Copy | null
  /** The week before LAZER's, as it stood at kickoff: LAZER moves on once the last game ends, Sleeper a day or two later. */
  before: WeekFile | null
  /** Why the latest try failed. */
  problem: string | null
}
