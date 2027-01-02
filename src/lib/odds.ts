// The books' lines on a player and his game, for his card. No projection is made from them here: LAZER does that.

import type { ExtProj, MarketSnapshot, PropLine, PropMarket } from '../../shared/market'
import type { GameWeather } from '../../shared/weather'
import type { Player } from './types'

export type Props = Partial<Record<PropMarket, PropLine>>

export interface TeamGame {
  opp: string
  home: boolean
  spread: number | null // team-relative: negative = this team favored
  implied: number | null
  oppImplied: number | null
  total: number | null
  kickoff: number
  source: string
}

export interface PlayerMarket {
  /** Null while the lines on players aren't in. */
  props: Props | null
  team: string | null
  game: TeamGame | null
  /** Where his team's implied total ranks among the `of` teams with one (1 is the highest). For a defense, the team it's facing. */
  rank: { team: string; at: number; of: number } | null
  weather?: GameWeather
}

/**
 * What each team should score, from the spread (home-relative) and the over/under. The book's own team totals only stand
 * in for a game without those: they can sit points away, with the difference in a price we'd have to undo.
 */
export function impliedOf(g: { spread: number | null; total: number | null; homeTT: number | null; awayTT: number | null }) {
  const derive = (sign: 1 | -1) => (g.total != null && g.spread != null ? g.total / 2 + (sign * g.spread) / 2 : null)
  return { home: derive(-1) ?? g.homeTT, away: derive(1) ?? g.awayTT }
}

/** A team's game among the week's. */
export function marketOf(all: TeamGame[], game: TeamGame, team: string, pos: string): Pick<PlayerMarket, 'team' | 'game' | 'rank'> {
  const implied = all.flatMap((g) => g.implied ?? [])
  const [who, mine] = pos === 'DEF' ? [game.opp, game.oppImplied] : [team, game.implied]
  return { team, game, rank: mine == null ? null : { team: who, at: 1 + implied.filter((x) => x > mine).length, of: implied.length } }
}

// ── whose line is whose ─────────────────────────────────────────────────────

/** What /api/market says by player. `withReports` (reports.ts) reads it too. */
export interface OddsCtx {
  season: string
  week: number
  kickoffs: Map<string, number>
  propsById: Map<string, Props>
  espnById: Map<string, ExtProj>
}

export const normName = (s: string) =>
  s.toLowerCase().replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim()

const PROP_POS = new Set(['QB', 'RB', 'WR', 'TE', 'K'])
const marketPositions = (m: PropMarket): string[] =>
  ['pass_yds', 'pass_tds', 'pass_int', 'pass_att', 'pass_cmp'].includes(m)
    ? ['QB']
    : m === 'kick_pts'
      ? ['K']
      : m === 'rush_yds' || m === 'rush_att' || m === 'atd' || m === 'rush_rec_yds'
        ? ['QB', 'RB', 'WR', 'TE']
        : ['RB', 'WR', 'TE']

const indexes = new WeakMap<Map<string, Player>, { byName: Map<string, Player[]>; byEspn: Map<number, string> }>()

function playerIndex(players: Map<string, Player>) {
  let hit = indexes.get(players)
  if (!hit) {
    hit = { byName: new Map(), byEspn: new Map() }
    for (const p of players.values()) {
      if (p.espnId) hit.byEspn.set(p.espnId, p.id)
      if (!PROP_POS.has(p.pos) || !p.team) continue
      const n = normName(`${p.first} ${p.last}`)
      hit.byName.set(n, [...(hit.byName.get(n) ?? []), p])
    }
    indexes.set(players, hit)
  }
  return hit
}

/** ESPN's and NFL.com's rows by Sleeper id: the exact ESPN id when Sleeper has it, else name + team + position. */
export function matchRows<T extends { espnId: number; name: string; team: string | null; pos: string | null }>(
  rows: T[],
  players: Map<string, Player>,
): Map<string, T[]> {
  const { byName, byEspn } = playerIndex(players)
  const out = new Map<string, T[]>()
  for (const r of rows) {
    let id = r.espnId ? byEspn.get(r.espnId) : undefined
    if (!id) {
      const cands = byName.get(normName(r.name)) ?? []
      const pool = cands.filter((c) => (!r.team || c.team === r.team) && (!r.pos || c.pos === r.pos))
      const final = pool.length ? pool : cands.length === 1 ? cands : []
      id = final.length === 1 ? final[0].id : undefined
    }
    if (id) out.set(id, [...(out.get(id) ?? []), r])
  }
  return out
}

export function buildOddsCtx(market: MarketSnapshot, players: Map<string, Player>): OddsCtx {
  const { byName } = playerIndex(players)
  const byLastInitial = new Map<string, Player[]>()
  for (const p of players.values()) {
    if (!PROP_POS.has(p.pos) || !p.team) continue
    const n = normName(`${p.first} ${p.last}`)
    const parts = n.split(' ')
    if (parts.length >= 2) {
      const k = `${parts[parts.length - 1]} ${parts[0][0]}`
      byLastInitial.set(k, [...(byLastInitial.get(k) ?? []), p])
    }
  }

  // Props are published by name: match on normalized name, disambiguated by the
  // game's two teams and the positions the market implies.
  const propsById = new Map<string, Props>()
  for (const pr of market.props) {
    const teams = new Set([pr.home, pr.away])
    const n = normName(pr.name)
    let cands = byName.get(n) ?? []
    if (!cands.length) {
      const parts = n.split(' ')
      if (parts.length >= 2)
        cands = (byLastInitial.get(`${parts[parts.length - 1]} ${parts[0][0]}`) ?? []).filter((p) => teams.has(p.team!))
    }
    const onTeam = cands.filter((p) => teams.has(p.team!))
    const pool = onTeam.length ? onTeam : cands.length === 1 ? cands : []
    const okPos = marketPositions(pr.market)
    const byPos = pool.filter((p) => okPos.includes(p.pos))
    const final = byPos.length ? byPos : pool
    const pick = [...final].sort((a, b) => (a.rank ?? 9e9) - (b.rank ?? 9e9))[0]
    if (!pick) continue
    propsById.set(pick.id, { ...propsById.get(pick.id), [pr.market]: pr })
  }

  const espnById = new Map<string, ExtProj>()
  for (const [id, rows] of matchRows(market.espn, players)) espnById.set(id, rows[0])

  return {
    season: market.season,
    week: market.week,
    kickoffs: new Map(market.games.flatMap((g) => [[g.home, g.kickoff], [g.away, g.kickoff]])),
    propsById,
    espnById,
  }
}
