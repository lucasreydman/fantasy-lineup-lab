// Runs extra batches of simulated seasons off the main thread, one message back per batch.
import { fromTables, powerRankings, type PowerResult, type PowerTables } from './power'

export interface PowerJob {
  tables: PowerTables
  /** Seasons to simulate in each batch. */
  batches: number[]
  seed: number
}

self.onmessage = (e: MessageEvent<PowerJob>) => {
  const { tables, batches, seed } = e.data
  batches.forEach((sims, i) => {
    // A different seed per batch: the same one would just replay the same seasons.
    const result: PowerResult = powerRankings(fromTables(tables, sims, (seed + 7919 * (i + 1)) >>> 0))
    self.postMessage(result)
  })
}
