import type { StatRow } from './sleeper'

/*
 * What Sleeper's rows say about who isn't playing, and what that leaves his backups with.
 *
 * Early in a week a backup is often still down for a backup's points while the starter he's covering
 * for has no line at all. Until Sleeper catches up, he's worth what he was projected last week, the last
 * time the starter sat. Measured on Sleeper's final projections and results, 2024 to Week 16 of 2026, for
 * backups in the second straight week without the starter (RB n=70, QB 83, TE 22): last week's line ran
 * RB 9.1, QB 16.2, TE 5.9 against results of 8.5, 15.1 and 5.1, and missed by 5.3 points on average for an
 * RB, where his line from before the starter went out missed by 6.6. By game day Sleeper's own missed by
 * 4.4, so it's only stood in for until a day before kickoff.
 *
 * It takes a starter who was playing not long ago. Every backfield has someone on injured reserve, and going by
 * anyone at all missing made even Sleeper's final lines worse (RB 3.9 to 4.9, n=26).
 */

/** Tags that keep a player out, as Sleeper writes them. */
const SITTING = new Set(['Out', 'Doubtful', 'IR', 'PUP', 'Sus', 'NA', 'DNR'])
/** A backfield's points have to fall by this share before someone is taken to be missing from it. */
const MISSING_SHARE = 0.25
/** A starter: projected for this much (PPR) in one of the last few weeks. */
const STARTER = 8
/** How many weeks back that can be. */
export const LOOK_BACK = 4

const posOf = (r: StatRow) => r.player?.position ?? ''
const points = (r: StatRow | undefined) => Math.max(0, (r?.opponent && r.stats?.pts_ppr) || 0)

/** The day of a week's last game (YYYY-MM-DD), or null when the rows don't say. */
export const lastDay = (rows: StatRow[]): string | null => rows.reduce<string | null>((max, r) => (r.date && (!max || r.date > max) ? r.date : max), null)

/** Sleeper expects him back only after the week's games. A date on his next game is what everyone hurt gets, so it says nothing. */
export const backLater = (r: StatRow, day: string | null): boolean => {
  const back = r.player?.metadata?.injury_return_date
  return !!day && !!back && back > day
}

export interface Held {
  /** The stat line to go by until Sleeper's own catches up. */
  stats: Record<string, number>
  /** Everyone at his position on his team. */
  peers: string[]
}

/** The backups this week whose lines haven't caught up with a starter who's out. `past`: the weeks before it, latest first. */
export function heldLines(past: StatRow[][], rows: StatRow[]): Map<string, Held> {
  const out = new Map<string, Held>()
  const day = lastDay(rows)
  const [was = new Map<string, StatRow>(), ...older] = past.map((week) => new Map(week.map((r) => [r.player_id, r])))
  const groups = new Map<string, StatRow[]>()
  for (const r of rows) {
    const team = r.team ?? r.player?.team
    if (!team || !['QB', 'RB', 'TE'].includes(posOf(r))) continue
    const key = `${team}-${posOf(r)}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  for (const group of groups.values()) {
    const sits = (r: StatRow) => SITTING.has(r.player?.injury_status ?? '') || backLater(r, day)
    const now = (r: StatRow) => (backLater(r, day) ? 0 : points(r))
    // An earlier line only counts for the team he's on now.
    const then = (r: StatRow, week = was) => {
      const w = week.get(r.player_id)
      return w && (w.team ?? w.player?.team) === (r.team ?? r.player?.team) ? points(w) : 0
    }
    if (!group.some((r) => sits(r) && !now(r) && !then(r) && older.some((week) => then(r, week) >= STARTER))) continue
    const total = group.reduce((s, r) => s + then(r), 0)
    if (total - group.reduce((s, r) => s + now(r), 0) < MISSING_SHARE * total) continue
    // A hurt player's line isn't work anyone else loses.
    const missing = total - group.reduce((s, r) => s + (sits(r) ? 0 : now(r)), 0)
    const up = group.filter((r) => !sits(r) && now(r) > 0 && then(r) > now(r))
    const gain = up.reduce((s, r) => s + then(r) - now(r), 0)
    const share = Math.min(1, missing / gain)
    for (const r of up) {
      const old = was.get(r.player_id)!.stats ?? {}
      const cur = r.stats ?? {}
      const stats: Record<string, number> = {}
      for (const k of new Set([...Object.keys(old), ...Object.keys(cur)])) stats[k] = (cur[k] ?? 0) + share * ((old[k] ?? 0) - (cur[k] ?? 0))
      out.set(r.player_id, { stats, peers: group.map((x) => x.player_id) })
    }
  }
  return out
}
