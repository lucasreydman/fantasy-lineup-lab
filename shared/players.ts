/** Sleeper's player list, cut down to what the app reads: its own is about 15 MB. */

/** One player, as an array: with ten thousand of them the field names would be most of the download. */
export type PlayerRow = [
  id: string, first: string, last: string, pos: string, positions: string,
  team: string | null, injury: string | null, status: string | null, practice: string | null,
  espnId: number | null, rank: number | null,
  bodyPart: string | null, injuryNotes: string | null, injuryStart: string | null,
  practiceNote: string | null, newsUpdated: number | null,
]

export interface PlayersSnapshot {
  /** When Sleeper was asked (ms). */
  updatedAt: number
  players: PlayerRow[]
}

const FANTASY_POS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'DE', 'DT', 'LB', 'DB', 'CB', 'S'])

/** The players a fantasy league can roster, from Sleeper's answer. */
export function trimPlayers(all: Record<string, Record<string, unknown>>): PlayerRow[] {
  const rows: PlayerRow[] = []
  for (const [id, p] of Object.entries(all)) {
    const positions = ((p.fantasy_positions as string[] | null) ?? [p.position as string]).filter(
      (x) => FANTASY_POS.has(x),
    )
    if (!positions.length) continue
    rows.push([
      id,
      (p.first_name as string) ?? '',
      (p.last_name as string) ?? '',
      (p.position as string) ?? positions[0],
      positions.join(','),
      (p.team as string | null) ?? null,
      (p.injury_status as string | null) ?? null,
      (p.status as string | null) ?? null,
      (p.practice_participation as string | null) ?? null,
      (p.espn_id as number | null) ?? null,
      (p.search_rank as number | null) ?? null,
      (p.injury_body_part as string | null) ?? null,
      (p.injury_notes as string | null) ?? null,
      (p.injury_start_date as string | null) ?? null,
      (p.practice_description as string | null) ?? null,
      (p.news_updated as number | null) ?? null,
    ])
  }
  return rows
}
