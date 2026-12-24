// What players and draft picks are worth in a dynasty league, on a given day: the wire format of /api/dynasty.
// The numbers are DynastyProcess's open data (github.com/dynastyprocess/data), worked out from expert rankings.
// The best player is worth about 10,000, and it drops off fast: two good players don't add up to a great one.

export interface DynastySnapshot {
  /** The day these values were put out (YYYY-MM-DD). */
  day: string
  /** Sleeper player id -> [value with one quarterback, value where two can start]. Nobody else is worth anything. */
  players: Record<string, [number, number]>
  /** "2027 1" (round), "2027 1 early" / "mid" / "late", or "2026 1.05" (the exact pick) -> the same two numbers. */
  picks: Record<string, [number, number]>
}

/** One line of a CSV, quotes taken off. */
const cells = (line: string) => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => m[2] ?? m[1])

function table(csv: string): Record<string, string>[] {
  const [head, ...rows] = csv.trim().split(/\r?\n/)
  const names = cells(head)
  return rows.map((r) => {
    const c = cells(r)
    return Object.fromEntries(names.map((n, i) => [n, c[i] ?? '']))
  })
}

/** DynastyProcess's list of player ids -> FantasyPros id to Sleeper id. */
export function readIds(csv: string): Map<string, string> {
  const ids = new Map<string, string>()
  for (const r of table(csv)) if (/^\d+$/.test(r.sleeper_id) && r.fantasypros_id && r.fantasypros_id !== 'NA') ids.set(r.fantasypros_id, r.sleeper_id)
  return ids
}

const ORDINAL: Record<string, string> = { '1st': '1', '2nd': '2', '3rd': '3', '4th': '4', '5th': '5', '6th': '6' }
/** "2027 Early 1st" -> "2027 1 early"; "2026 Pick 1.05" -> "2026 1.05". */
export function pickKey(name: string): string | null {
  const exact = name.match(/^(\d{4}) Pick (\d+\.\d\d)$/)
  if (exact) return `${exact[1]} ${exact[2]}`
  const round = name.match(/^(\d{4}) (?:(Early|Mid|Late) )?(\d(?:st|nd|rd|th))$/)
  return round && ORDINAL[round[3]] ? `${round[1]} ${ORDINAL[round[3]]}${round[2] ? ` ${round[2].toLowerCase()}` : ''}` : null
}

export function readValues(csv: string, day: string, ids: Map<string, string>): DynastySnapshot {
  const snap: DynastySnapshot = { day, players: {}, picks: {} }
  for (const r of table(csv)) {
    const value: [number, number] = [Number(r.value_1qb) || 0, Number(r.value_2qb) || 0]
    if (!value[0] && !value[1]) continue
    if (r.pos === 'PICK') {
      const key = pickKey(r.player)
      if (key) snap.picks[key] = value
    } else {
      const id = ids.get(r.fp_id)
      if (id) snap.players[id] = value
    }
  }
  return snap
}

/**
 * Each February, while the new class is being added, second-round picks jump to several times their usual price for a
 * few weeks. A second is normally worth about an eighth of a first.
 */
export function picksLookRight({ day, picks }: DynastySnapshot): boolean {
  const next = Number(day.slice(0, 4)) + 1
  const [first, second] = [picks[`${next} 1`], picks[`${next} 2`]]
  return !!first && !!second && second[0] < first[0] * 0.28
}
