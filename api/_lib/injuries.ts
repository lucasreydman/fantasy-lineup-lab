// The week's injury reports: ESPN's feed and NFL.com's page, read apart and merged into one
// small list. ESPN's feed is about 8.7 MB, so it's cut down here, never in the browser.

import type { InjuryReport, PracticeRow } from '../../shared/whoPlays.js'
import { mergeReports, parseEspnInjuries, parseNflReport, withPractice } from '../../shared/whoPlays.js'
import { getJson, UA } from './cache.js'

export async function fetchEspnInjuries(): Promise<InjuryReport[]> {
  const data = await getJson<Parameters<typeof parseEspnInjuries>[0]>(
    'https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries',
    { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) },
  )
  const out = parseEspnInjuries(data, Date.now())
  if (!out.length) throw new Error('ESPN injuries: nothing listed')
  return out
}

/** Empty early in the week, before any team has reported. */
export async function fetchNflReport(season: string, week: number): Promise<InjuryReport[]> {
  const r = await fetch(`https://www.nfl.com/injuries/league/${season}/REG${week}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000),
  })
  if (!r.ok) throw new Error(`www.nfl.com ${r.status}`)
  const html = await r.text()
  // A block page answers 200 too.
  if (!/sub-title"/.test(html)) throw new Error('www.nfl.com: no injury report on the page')
  return parseNflReport(html)
}

export const OFFENSE = new Set(['QB', 'RB', 'FB', 'HB', 'WR', 'TE', 'K'])
export const nameKey = (name: string) => name.toLowerCase().replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim()
const keyOf = (r: { name: string; team: string | null }) => `${nameKey(r.name)}|${r.team}`

/**
 * One row a player, offense only, dropping anyone with nothing to report. A player the two
 * sites spell differently comes out as two rows; the client joins them on his Sleeper id.
 */
export function mergeFeeds(espn: InjuryReport[], nfl: InjuryReport[], now: number, practice: PracticeRow[] = [], lastPlayed: Set<string> | null = null): InjuryReport[] {
  const skill = (rs: InjuryReport[]) => rs.filter((r) => r.pos && OFFENSE.has(r.pos))
  const byKey = new Map(skill(nfl).map((r) => [keyOf(r), r]))
  const grid = new Map(practice.map((p) => [keyOf(p), p]))
  const out: InjuryReport[] = []
  for (const e of skill(espn)) {
    const k = keyOf(e)
    out.push(mergeReports(e, byKey.get(k), now))
    byKey.delete(k)
  }
  out.push(...byKey.values())
  return out
    .map((r) => {
      const x = withPractice(r, grid.get(keyOf(r)) ?? grid.get(`*|${r.team}`))
      return lastPlayed && r.pos !== 'K' && !lastPlayed.has(nameKey(r.name)) ? { ...x, missed: true } : x
    })
    .filter((r) => r.status || r.practice || r.cleared)
}
