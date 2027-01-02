import { sleeperPractice } from '../../shared/whoPlays'
import type { PointsFn } from './scoring'
import type { Player, PlayerProjections } from './types'

/** danger = can't help you right now; warn = a real risk; info = good to know. */
export type FlagLevel = 'danger' | 'warn' | 'info'

export interface Flag {
  level: FlagLevel
  label: string
  detail?: string
  /** About him playing this week, which his card covers in full. */
  about?: true
}

export const INJURY: Record<string, { level: FlagLevel; label: string }> = {
  IR: { level: 'danger', label: 'On injured reserve' },
  PUP: { level: 'danger', label: 'On the PUP list' },
  Out: { level: 'danger', label: 'Ruled out' },
  Doubtful: { level: 'danger', label: 'Doubtful' },
  Questionable: { level: 'warn', label: 'Questionable' },
  Sus: { level: 'danger', label: 'Suspended' },
  NA: { level: 'danger', label: 'Not with the team' },
  DNR: { level: 'danger', label: 'Did not report' },
  COV: { level: 'danger', label: 'COVID list' },
}

/** His designation for this week's game, from whichever source says worst. An Out left over from his last game leaves this one in question. */
export const tagOf = (p: Player | undefined): string | null => (p?.week ? (p.week.carried ? 'Questionable' : p.week.status) : p?.injury) ?? null

const OLD_TAG = { level: 'warn' as const, label: 'Out last game' }

const RANK: Record<FlagLevel, number> = { danger: 0, warn: 1, info: 2 }
const NEWS_WINDOW_MS = 3 * 24 * 3600 * 1000

function since(date: string | null) {
  if (!date) return null
  const d = new Date(`${date}T12:00:00`)
  return Number.isNaN(d.getTime()) ? null : `since ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

/**
 * Everything worth knowing about a player before he joins (or leaves) a roster:
 * injury designation and detail, practice report, roster status, being off an NFL
 * team, an upcoming bye, and a season that's projected to be over.
 */
export function playerFlags(
  p: Player | undefined,
  opts: { currentWeek: number; rosWeeks: number[]; points: PointsFn; proj: PlayerProjections | undefined; now?: number },
): Flag[] {
  if (!p) return []
  const flags: Flag[] = []
  const now = opts.now ?? Date.now()

  if (!p.team && p.pos !== 'DEF') flags.push({ level: 'danger', label: 'Not on an NFL team', detail: 'Released or unsigned' })

  const tag = tagOf(p)
  const old = p.week?.carried ? OLD_TAG : null
  const inj = old ?? (tag ? INJURY[tag] ?? { level: 'warn' as const, label: tag } : null)
  if (inj) {
    const lag = p.week?.newer ? 'newer than his projection' : p.week?.fromReport ? (p.injury ? `Sleeper still says ${p.injury}` : 'not tagged on Sleeper yet') : null
    const detail = [p.bodyPart, p.injuryNotes, since(p.injuryStart), old ? 'not ruled out this week' : lag].filter(Boolean).join(' · ')
    flags.push({ ...inj, detail: detail || undefined, ...(!old && { about: true }) })
  } else if (p.status && p.status !== 'Active' && p.team && p.pos !== 'DEF') {
    // Roster status without an injury tag: practice squad, inactive, etc.
    flags.push({ level: 'warn', label: p.status })
  }

  const prac = old ? null : (p.week ? p.week.practice : sleeperPractice(p.practice))
  // The odds go with the practice that moved them.
  const odds = p.week?.status === 'Questionable' && !p.week.newer ? `${Math.round(p.week.plays * 100)}% to play` : null
  const detail = [odds, p.practiceNote].filter(Boolean).join(' · ') || undefined
  if (p.week?.cleared && prac !== 'none') flags.push({ level: 'info', label: 'Listed without a game status', detail: odds ?? 'expected to play', about: true })
  // Without a tag it's a rest day as often as not.
  else if (prac === 'none') flags.push({ level: tag ? 'warn' : 'info', label: 'Did not practice', detail, about: true })
  else if (prac === 'limited') flags.push({ level: 'info', label: 'Limited in practice', detail, about: true })
  else if (prac === 'full' && tag) flags.push({ level: 'info', label: 'Full practice', detail, about: true })

  if (opts.proj) {
    if (opts.proj[opts.currentWeek] === null) flags.push({ level: 'warn', label: `On bye in Week ${opts.currentWeek}` })
    else {
      const bye = [1, 2, 3].map((d) => opts.currentWeek + d).find((w) => opts.proj![w] === null)
      if (bye) flags.push({ level: 'info', label: `Bye in Week ${bye}` })
    }
    const ros = opts.rosWeeks.reduce((s, w) => s + opts.points(p.id, w), 0)
    // An IR or Out tag already explains a zero; only flag it when nothing else does.
    if (ros <= 0 && inj?.level !== 'danger')
      flags.push({ level: 'danger', label: 'Projected for 0 points the rest of the season' })
  }

  if (p.newsUpdated && now - p.newsUpdated < NEWS_WINDOW_MS) flags.push({ level: 'info', label: 'News in the last 3 days' })

  return flags.sort((a, b) => RANK[a.level] - RANK[b.level])
}

/** The serious ones a lineup row doesn't already show with his injury tag, practice note or opponent. */
export function unsaid(flags: Flag[], p: Player | undefined): Flag[] {
  const tag = tagOf(p)
  const said = tag ? [OLD_TAG.label, INJURY[tag]?.label ?? tag, 'Did not practice'] : []
  return flags.filter((f) => f.level !== 'info' && !said.includes(f.label) && !f.label.startsWith('On bye'))
}

const CLEARED = /\b(good to go|off (the )?injury report|no injury designation|without (an )?injury designation|won'?t carry (an )?(injury )?designation|cleared to play|will play|expected to play|full participant|fully participat|activated)\b/i
const RULED_OUT = /\b(ruled out|won'?t play|will not play|is out for|out for (the )?(season|year|week)|(placed on|shifts to|lands on) (injured reserve|ir)|season-ending|out indefinitely)\b/i

/** Trouble that no tag carries, as headlines put it. */
const TROUBLE = /\b(inactive|bench(ed|ing)|suspended|suspension|waived|released|arrested|questionable|doubtful|sidelined|surgery|setback|concussion protocol|carted|limited (in )?practice|(misses|missed|sits out|held out of|did(n'?t| not)) practice|(leaves|exits|departs)( \w+)? (game|early|with))\b/i

/** Is his latest headline a problem? Most of what's written about a healthy player is a game recap. */
export const badNews = (p: Player | undefined, latest: { title: string; description: string | null }): boolean =>
  newsVsTag(p, latest) === 'out' || (TROUBLE.test(latest.title) && !CLEARED.test(latest.title))

/**
 * Sleeper's injury tag can lag the news by a day (a player reported "good to go" is
 * still tagged Questionable). Read the newest headline for the two cases that matter:
 * a tagged player who's been cleared, and an untagged/Questionable one who's been ruled out.
 */
export function newsVsTag(
  p: Player | undefined,
  latest: { title: string; description: string | null } | null | undefined,
): 'cleared' | 'out' | null {
  if (!p || !latest) return null
  const text = `${latest.title} ${latest.description ?? ''}`
  // The headline only: further down it's as often the teammate he's replacing who's out.
  if (RULED_OUT.test(latest.title) && !['Out', 'IR', 'PUP', 'Sus'].includes(tagOf(p) ?? '')) return 'out'
  if (CLEARED.test(text) && ['Questionable', 'Doubtful'].includes(tagOf(p) ?? '')) return 'cleared'
  return null
}
