import type { InjurySnapshot } from '../../shared/injuries'
import type { MarketSnapshot } from '../../shared/market'
import { gameStatus, isLastPractice, mergeReports, outIsOld, playChance, playingHurt, practiceDue, sleeperPractice, thisWeeks, type InjuryReport } from '../../shared/whoPlays'
import { buildBlendCtx, matchRows } from './blend'
import { getJson, loadMarket } from './market'
import { withLiveInjuries } from './sleeper'
import type { Player, ThisWeek } from './types'

/**
 * This week's game for everyone with something reported: the worst status anyone has on him
 * (unless a sportsbook is still pricing him), his latest practice, and the odds he plays. Laid
 * over the players as `week`; `injury` stays Sleeper's tag, which is what its IR slots go by.
 * The same map back when nothing moved, so nothing downstream recomputes.
 */
export function withReports(
  players: Map<string, Player>,
  reports: InjuryReport[],
  market: MarketSnapshot | null,
  now = Date.now(),
): Map<string, Player> {
  const ctx = market ? buildBlendCtx(market, null, players) : null
  const byId = new Map<string, InjuryReport>()
  // Two rows for one player: NFL.com spells his name another way. ESPN's row has the id.
  for (const [id, rows] of matchRows(reports, players))
    byId.set(id, rows.length > 1 ? mergeReports(rows.find((r) => r.espnId), rows.find((r) => !r.espnId), now) : rows[0])

  let out: Map<string, Player> | null = null
  for (const p of players.values()) {
    const kickoff = p.team ? ctx?.gamesByTeam.get(p.team)?.kickoff : undefined
    const listed = byId.get(p.id)
    const r = listed && thisWeeks(listed, kickoff, now)
    const espn = ctx?.espnById.get(p.id)?.status
    let week: ThisWeek | undefined
    if (p.team && p.pos !== 'DEF' && (r || p.injury || (espn && espn !== 'ACTIVE'))) {
      const said = gameStatus(p.injury, r ? r.status : undefined, espn, !!ctx?.propsById.has(p.id))
      const practice = r?.practice ?? (practiceDue(kickoff, now) ? sleeperPractice(p.practice) : null)
      const onIr = p.status === 'Injured Reserve' || p.status === 'PUP' || p.injury === 'IR' || p.injury === 'PUP'
      const old = onIr || !['QB', 'RB', 'WR', 'TE'].includes(p.pos) ? null : outIsOld(said.status, r, kickoff, now)
      // Practicing this week with last week's tag still on: questionable is what he is.
      // Missing practice with no tag from anyone yet is as much of a doubt as with one.
      const status = old === 'practiced' || (!said.status && !r?.cleared && r?.days?.endsWith('N')) ? 'Questionable' : said.status
      const fromReport = old ? false : said.fromReport
      const plays = playChance(
        status, p.pos,
        {
          practice, official: !!r?.official, cleared: !!r?.cleared, last: isLastPractice(r, kickoff), days: r?.days, on: r?.on, says: r?.says, missed: r?.missed, kind: r?.kind,
          concussion: !!r?.concussion || /concussion/i.test(`${p.bodyPart} ${p.injuryNotes}`),
        },
        kickoff ? kickoff - now : null,
      )
      const hurt = r && ['QB', 'RB', 'WR', 'TE'].includes(p.pos) ? playingHurt(status, r, practice) : 1
      if (status || practice || r?.cleared) week = { status, fromReport, practice, cleared: !!r?.cleared, plays, ...(hurt < 1 && { hurt }),
        ...(r?.days && { days: r.days, on: r.on }), ...(r?.official && { official: true }), ...(r?.missed && { missed: true }), ...(r?.says && { says: r.says }), ...(r?.kind && { kind: r.kind }), ...(old === 'waiting' && { carried: true }) }
    }
    if (JSON.stringify(week) === JSON.stringify(p.week)) continue
    out ??= new Map(players)
    out.set(p.id, { ...p, week })
  }
  return out ?? players
}

/** A copy this old says nothing about today (the offline fallback can be a day behind). */
const TOO_OLD = 12 * 3_600_000

let reports: { at: number; p: Promise<InjurySnapshot | null> } | null = null
/** One download between everything that opens at once. */
export function loadReports(): Promise<InjurySnapshot | null> {
  if (reports && Date.now() - reports.at < 30_000) return reports.p
  const p = getJson<InjurySnapshot>('/api/injuries').then((s) => (Date.now() - s.updatedAt < TOO_OLD ? s : null))
  const mine = { at: Date.now(), p }
  reports = mine
  p.catch(() => {
    if (reports === mine) reports = null
  })
  return p
}

/**
 * Everything known right now about who plays this week: Sleeper's current tags, then the
 * injury reports. When the reports can't be had, the ones already laid over stand; `strict` fails instead.
 */
export async function withCurrentInjuries(players: Map<string, Player>, season: string, week: number, strict = false): Promise<Map<string, Player>> {
  const orNull = (e: unknown) => {
    if (strict) throw e
    return null
  }
  const [tagged, reports, market] = await Promise.all([
    withLiveInjuries(players, season, week),
    loadReports().catch(orNull),
    loadMarket().catch(orNull),
  ])
  if (!reports || reports.season !== season || reports.week !== week) return tagged
  return withReports(tagged, reports.reports, market?.season === season && market.week === week ? market : null)
}
