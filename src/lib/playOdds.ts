// The words behind a chance to play: what his week looked like, and how often players in the same spot have played.
import { INJURY } from './flags'
import { percentOf } from './percent'
import type { Player } from './types'

export type DayMark = 'missed' | 'limited' | 'practiced' | 'full' | 'off' | 'unknown' | 'ahead'
const MARK: Record<string, DayMark> = { N: 'missed', L: 'limited', P: 'practiced', F: 'full', '-': 'off', '?': 'unknown' }
export const DAY_WORD: Record<DayMark, string> = { missed: 'Missed', limited: 'Limited', practiced: 'Practiced', full: 'Full', off: 'Not listed', unknown: 'No word', ahead: 'Not out yet' }

/** His practices this week, a day each, with the ones still to come. */
export function practiceDays(p: Player | undefined): { day: string; mark: DayMark }[] {
  const w = p?.week
  if (!w?.days || !w.on?.length) return []
  return w.on.map((day, i) => ({ day, mark: MARK[w.days![i]] ?? 'ahead' }))
}

/** "missed both practices so far": what his week has in common with the players the odds come from. */
function spell(days: string): string {
  const last = days.at(-1)
  if (last === 'F') return 'practiced in full last time out'
  if (last === 'P') return 'took at least some part in the latest practice'
  if (last === 'L') return 'were limited in the latest practice'
  if (/^N+$/.test(days)) return days.length === 1 ? 'missed the first practice of the week' : days.length === 2 ? 'missed the first two practices' : 'missed every practice'
  if (/^-+N$/.test(days)) return 'weren’t listed until they missed the latest practice'
  return last === 'N' ? 'missed the latest practice' : 'were tagged but not on their team’s report'
}

/** Where the odds come from, in a sentence. */
export function oddsReason(p: Player): string | null {
  const w = p.week
  if (!w) return null
  if (w.newer) return `${INJURY[w.status!]?.label ?? w.status} on Sleeper, newer than these numbers. ${w.plays === 0 ? 'He counts for nothing this week.' : w.own ? `He counts at ${percentOf(w.plays)} to play.` : 'They don’t count it yet.'}`
  const pct = percentOf(w.plays)
  const who = p.pos === 'QB' ? 'quarterbacks' : 'players'
  if (w.plays === 0) return 'He’s been ruled out, so he counts for nothing this week.'
  if (w.status === 'Doubtful') return 'Players listed doubtful almost never play.'
  if (w.status !== 'Questionable') return w.cleared ? 'His team gave him no injury status for the game, so he’s expected to play.' : 'Nobody has listed him as in doubt, so he counts in full.'
  if (w.says) return 'His coach or a reporter has said he’ll play. That outweighs a missed practice.'
  const concussion = /concussion/i.test(`${p.bodyPart} ${p.injuryNotes}`)
  const hurt = concussion ? ' with a concussion' : p.pos !== 'QB' && w.kind ? ` with ${w.kind === 'hamstring' ? 'a hamstring injury' : 'an illness'}` : ''
  const before = w.missed && !concussion ? ' after missing the last game' : ''
  if (w.cleared) return `${pct} of ${who} given no status${w.practice === 'none' ? ' without practicing' : ''} have played.`
  if (w.official) {
    const how = { full: 'practiced in full', limited: 'were limited', none: 'didn’t practice' }
    return `${pct} of questionable ${who}${hurt} who ${w.practice ? `${how[w.practice]} on the last day` : 'had no practice report'}${before} have played.`
  }
  const week = w.days ?? (w.practice && { full: 'F', limited: 'L', none: '' }[w.practice])
  return `${pct} of ${who}${hurt} who ${week ? spell(week) : w.practice === 'none' ? 'missed the latest practice' : 'were tagged questionable, with no practice report,'}${before} have played.`
}
