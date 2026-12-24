// Plays the seasons out off the main thread: one job in, then how far along it is, then the result.
import { fromTables, powerRankings, type PowerResult, type PowerTables } from './power'

export interface PowerJob {
  tables: PowerTables
  sims: number
  seed: number
  /** Milliseconds to spend before settling for fewer seasons. */
  budget: number
}

/** How far along it is, any number of times, then the result. */
export type PowerNews = { share: number } | { result: PowerResult }

self.onmessage = (e: MessageEvent<PowerJob>) => {
  const { tables, sims, seed, budget } = e.data
  self.postMessage({ result: powerRankings({ ...fromTables(tables, sims, seed), budget, onShare: (share) => self.postMessage({ share } satisfies PowerNews) }) } satisfies PowerNews)
}
