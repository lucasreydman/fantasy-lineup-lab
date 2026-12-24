// Plays the seasons out off the main thread: one job in, one result back.
import { fromTables, powerRankings, type PowerTables } from './power'

export interface PowerJob {
  tables: PowerTables
  sims: number
  seed: number
  /** Milliseconds to spend before settling for fewer seasons. */
  budget: number
}

self.onmessage = (e: MessageEvent<PowerJob>) => {
  const { tables, sims, seed, budget } = e.data
  self.postMessage(powerRankings({ ...fromTables(tables, sims, seed), budget }))
}
