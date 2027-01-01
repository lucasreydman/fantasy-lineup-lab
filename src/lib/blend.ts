// The Blend: a context-aware projection on top of Sleeper's.
//
// For the week the books are pricing:
//   0. consensus   Sleeper x ESPN stat lines, 50/50 where both project a stat; a player ESPN
//                  lists with no projection is a zero from them
//   1. sportsbooks player props (Pinnacle + Underdog) anchor the stats they price
//   2. game script implied team total and spread tilt everything the books didn't price
//   3. matchup     defense vs. position on the rest (off: DVP_CAP is 0)
//   4. weather     a cut to passing, catching and kicking in bad weather, which the books' prices leave out
//   5. health      his chance of playing, from his status and the practice reports (zero for Out / IR)
// For later weeks the books have no prices yet, so it's Sleeper's line.
//
// The method follows the War Room app's model; the code is this app's own.

import { SITTING } from './availability'
import type { DvpAgg, DvpSnapshot, ExtProj, GameLine, MarketSnapshot, PropLine, PropMarket, SourceState } from '../../shared/market'
import { rateWeather, type GameWeather } from '../../shared/weather'
import { playChance, sleeperPractice } from '../../shared/whoPlays'
import { scoreStats } from './scoring'
import type { Player, WeekProjection } from './types'

// ── context ─────────────────────────────────────────────────────────────────

export interface TeamGame {
  opp: string
  home: boolean
  spread: number | null // team-relative: negative = this team favored
  implied: number | null
  oppImplied: number | null
  total: number | null
  kickoff: number
  source: GameLine['source']
}

export interface BlendCtx {
  season: string
  week: number
  gamesByTeam: Map<string, TeamGame>
  weatherByTeam: Map<string, GameWeather>
  avgImplied: number
  propsById: Map<string, Partial<Record<PropMarket, PropLine>>>
  espnById: Map<string, ExtProj>
  /** ESPN has the week's projections up, so a player it lists without one is projected for zero. */
  espnPosted: boolean
  dvp: DvpSnapshot | null
  dvpTables: WeakMap<Record<string, number>, Map<string, DvpTable>>
  /** Sportsbook prices that couldn't be had: every book's, or Underdog's, which has most of them. */
  missing: 'all' | 'most' | null
  stats: { props: number; propsMatched: number; espnMatched: number; games: number }
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const r2 = (x: number) => Math.round(x * 100) / 100

export const normName = (s: string) =>
  s.toLowerCase().replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim()

function indexGames(games: GameLine[]) {
  const gamesByTeam = new Map<string, TeamGame>()
  const implieds: number[] = []
  for (const g of games) {
    const derive = (sign: 1 | -1) => (g.total != null && g.spread != null ? g.total / 2 + (sign * g.spread) / 2 : null)
    // Not the book's own team totals: those can sit points away, with the difference in a price we'd have to undo
    // (31.5 for a team the spread and over/under put at 29.25), and it's this version that was replayed on past seasons.
    const home = derive(-1) ?? g.homeTT
    const away = derive(1) ?? g.awayTT
    if (home != null) implieds.push(home)
    if (away != null) implieds.push(away)
    gamesByTeam.set(g.home, { opp: g.away, home: true, spread: g.spread, implied: home, oppImplied: away, total: g.total, kickoff: g.kickoff, source: g.source })
    gamesByTeam.set(g.away, { opp: g.home, home: false, spread: g.spread != null ? -g.spread : null, implied: away, oppImplied: home, total: g.total, kickoff: g.kickoff, source: g.source })
  }
  const avgImplied = implieds.length >= 8 ? implieds.reduce((s, x) => s + x, 0) / implieds.length : 22.5
  return { gamesByTeam, avgImplied }
}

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

/** A real week has about 375 matched ESPN lines; well short of that, the week isn't posted yet
 *  and a missing line means nothing. */
const ESPN_POSTED = 200

/** A book with an older copy still in use isn't missing, and nor is one that simply has nothing up yet (`ok`). */
export function missingBooks(sources: Partial<MarketSnapshot['sources']>): BlendCtx['missing'] {
  const gone = (s: SourceState | undefined) => !!s && !s.ok && s.count === 0
  return !gone(sources.underdog) ? null : gone(sources.pinnacle) ? 'all' : 'most'
}

export function buildBlendCtx(market: MarketSnapshot, dvp: DvpSnapshot | null, players: Map<string, Player>): BlendCtx {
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
  const propsById = new Map<string, Partial<Record<PropMarket, PropLine>>>()
  let propsMatched = 0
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
    propsMatched++
    propsById.set(pick.id, { ...propsById.get(pick.id), [pr.market]: pr })
  }

  const espnById = new Map<string, ExtProj>()
  let espnLines = 0
  for (const [id, rows] of matchRows(market.espn, players)) {
    espnById.set(id, rows[0])
    if (Object.keys(rows[0].stats).length) espnLines++
  }

  const { gamesByTeam, avgImplied } = indexGames(market.games)
  return {
    season: market.season,
    week: market.week,
    gamesByTeam,
    weatherByTeam: new Map((market.weather ?? []).flatMap((w) => [[w.home, w], [w.away, w]])),
    avgImplied,
    propsById,
    espnById,
    espnPosted: espnLines >= ESPN_POSTED,
    dvp,
    dvpTables: new WeakMap(),
    missing: missingBooks(market.sources),
    stats: { props: market.props.length, propsMatched, espnMatched: espnLines, games: market.games.length },
  }
}

// ── defense vs. position ────────────────────────────────────────────────────

// Measured on Sleeper actuals (2024 -> 2025): last season's points-allowed ratio barely
// persists, so it's regressed by its year-over-year r (WR: ignored) and counted as K
// games of evidence against this season's sample.
const DVP_YOY_R: Record<string, number> = { QB: 0.24, RB: 0.2, WR: -0.09, TE: 0.25, K: 0.12 }
const DVP_PRIOR_GAMES: Record<string, number> = { QB: 14, RB: 14, WR: 10, TE: 14, K: 14 }
// Off: replayed on 2024-2026 it never brought a projection closer to what happened. 0.1 turns it back on.
const DVP_CAP = 0

interface DvpTable {
  mult: Map<string, number>
}

function perGame(agg: DvpAgg, pos: string, scoring: Record<string, number>) {
  const m = new Map<string, { pg: number; n: number }>()
  for (const [def, cells] of Object.entries(agg)) {
    const c = cells[pos]
    if (c && c.games > 0) m.set(def, { pg: scoreStats(c.stats, scoring) / c.games, n: c.games })
  }
  const avg = m.size ? [...m.values()].reduce((s, v) => s + v.pg, 0) / m.size : 0
  return { m, avg }
}

function dvpTable(ctx: BlendCtx, pos: string, scoring: Record<string, number>): DvpTable | null {
  if (!ctx.dvp) return null
  let byPos = ctx.dvpTables.get(scoring)
  if (!byPos) ctx.dvpTables.set(scoring, (byPos = new Map()))
  const hit = byPos.get(pos)
  if (hit) return hit
  const yoy = Math.max(0, DVP_YOY_R[pos] ?? 0)
  const K = DVP_PRIOR_GAMES[pos] ?? 14
  const cur = perGame(ctx.dvp.current, pos, scoring)
  const pri = ctx.dvp.prior ? perGame(ctx.dvp.prior.agg, pos, scoring) : null
  const haveCur = cur.m.size >= 16 && cur.avg > 0
  const mult = new Map<string, number>()
  for (const def of new Set([...cur.m.keys(), ...(pri?.m.keys() ?? [])])) {
    const c = haveCur ? cur.m.get(def) : undefined
    const p = pri?.m.get(def)
    const n = c?.n ?? 0
    const rc = c ? c.pg / cur.avg : 1
    const rp = p && pri && pri.avg > 0 ? 1 + (p.pg / pri.avg - 1) * yoy : 1
    mult.set(def, clamp((n * rc + K * rp) / (n + K), 1 - DVP_CAP, 1 + DVP_CAP))
  }
  const table = { mult }
  byPos.set(pos, table)
  return table
}

// ── the model ───────────────────────────────────────────────────────────────

export type BlendPart = 'covering' | 'consensus' | 'vegas' | 'game' | 'matchup' | 'weather' | 'health'
const BLEND_LABEL: Record<BlendPart, string> = {
  covering: 'Covering for the starter', consensus: 'Averaged with ESPN', vegas: 'Sportsbook prices', game: 'How his team should score', matchup: 'Opponent', weather: 'Bad weather', health: 'Might not play',
}
export const blendLabel = (part: BlendPart, change: number) => (part === 'health' && change > 0 ? 'Hurt teammate' : BLEND_LABEL[part])

export interface BlendResult {
  points: number
  sleeper: number
  /** The same without the odds he sits: what counts once he's on the field. Zero for a player who's out. */
  ifPlays: number
  /** The same with no word on his health at all: a player ruled out mid-game still had a projection going in. */
  healthy: number
  contrib: Partial<Record<BlendPart, number>>
  /** The stat line behind `healthy`: what he's projected for if he plays. */
  stats?: Record<string, number>
  /** What the books have on him and his game, in the week they're pricing. */
  market?: PlayerMarket
}

export interface PlayerMarket {
  props: Partial<Record<PropMarket, PropLine>>
  team: string | null
  game: TeamGame | null
  /** Where his team's implied total ranks among the `of` teams with one (1 is the highest). For a defense, the team it's facing. */
  rank: { team: string; at: number; of: number } | null
  weather?: GameWeather
}

export function playerMarket(ctx: BlendCtx, id: string, team: string | null, pos: string | null): PlayerMarket {
  const game = (team && ctx.gamesByTeam.get(team)) || null
  const all = [...ctx.gamesByTeam.values()].flatMap((g) => g.implied ?? [])
  const [who, mine] = pos === 'DEF' ? [game?.opp, game?.oppImplied] : [team, game?.implied]
  const weather = team ? ctx.weatherByTeam.get(team) : undefined
  return { props: ctx.propsById.get(id) ?? {}, team, game, ...(weather && { weather }), rank: !who || mine == null ? null : { team: who, at: 1 + all.filter((x) => x > mine).length, of: all.length } }
}

const MARKET_STAT: Partial<Record<PropMarket, string>> = {
  pass_yds: 'pass_yd', pass_tds: 'pass_td', pass_int: 'pass_int', pass_att: 'pass_att', pass_cmp: 'pass_cmp',
  rush_yds: 'rush_yd', rush_att: 'rush_att', rec: 'rec', rec_yds: 'rec_yd', rec_tgt: 'rec_tgt',
}
// Stdev of the stat as a fraction of the line: turns over/under juice into a mean shift.
const SD_FRAC: Record<PropMarket, number> = {
  pass_yds: 0.18, pass_tds: 0.5, pass_int: 0.6, pass_att: 0.15, pass_cmp: 0.18,
  rush_yds: 0.45, rush_att: 0.3, rec: 0.4, rec_yds: 0.5, rec_tgt: 0.35, rush_rec_yds: 0.4, atd: 0, kick_pts: 0.4,
}
// Yardage/TD markets first so their correlated-volume scaling doesn't fight the
// attempt/target markets, which then set those stats directly.
const MARKET_ORDER: PropMarket[] = [
  'pass_yds', 'pass_tds', 'pass_int', 'rush_yds', 'rec', 'rec_yds', 'atd', 'kick_pts', 'pass_att', 'pass_cmp', 'rush_att', 'rec_tgt',
]
const TD_KEYS = new Set(['pass_td', 'rush_td', 'rec_td'])
const PASS_KEYS = new Set(['pass_yd', 'pass_att', 'pass_cmp', 'pass_td', 'bonus_pass_yd_300', 'bonus_pass_yd_400', 'bonus_pass_cmp_25'])
const RUSH_KEYS = new Set(['rush_yd', 'rush_att', 'rush_td', 'bonus_rush_yd_100', 'bonus_rush_yd_200', 'bonus_rush_att_20'])
const REC_KEYS = new Set(['rec', 'rec_yd', 'rec_td', 'rec_tgt', 'bonus_rec_yd_100', 'bonus_rec_yd_200', 'bonus_rec_te', 'bonus_rec_rb', 'bonus_rec_wr'])
const VOLUME_KEYS = new Set([...PASS_KEYS, ...RUSH_KEYS, ...REC_KEYS])
const KICK_RE = /^(fgm|xpm|fga|xpa)/
const DEF_PLAY_KEYS = new Set(['sack', 'int', 'ff', 'fum_rec', 'def_td', 'safe', 'blk_kick', 'def_st_td', 'def_st_ff', 'def_st_fum_rec', 'tkl_loss', 'qb_hit'])
// Stats ESPN projects; a Sleeper-only key outside this set is left alone by the consensus.
const ESPN_KEYS = new Set([
  'pass_att', 'pass_cmp', 'pass_yd', 'pass_td', 'pass_2pt', 'pass_int', 'rush_att', 'rush_yd', 'rush_td', 'rush_2pt',
  'rec_yd', 'rec_td', 'rec_2pt', 'rec', 'rec_tgt', 'fum_lost', 'fgm_50p', 'fgm_40_49', 'fgm', 'fgmiss', 'xpm', 'xpmiss',
])

/** Inverse standard normal CDF (Acklam's approximation). */
function probit(p: number): number {
  p = clamp(p, 1e-4, 1 - 1e-4)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const tail = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)))
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)))
  const q = p - 0.5
  const r = q * q
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

/**
 * A line sits where the book thinks the over and under are equally likely (shifted a
 * little by the juice): the median game, not the average one, and points are scored on the
 * average. How far a player's mean game sits above his median game, measured on every
 * player-season of 8+ games in Sleeper's results for 2025 Weeks 1-18 and 2026 Weeks 1-11:
 * passing yards, attempts and completions 0.99-1.01 (no adjustment); rushing yards 1.05-1.08;
 * receiving yards 1.07-1.11 for receivers and tight ends, 1.29 for backs (a couple of
 * dump-offs most weeks, a long one now and then); receptions and targets 1.05.
 */
const MEAN_OVER_MEDIAN: Partial<Record<PropMarket, number>> = { rush_yds: 1.06, rec_yds: 1.09, rec: 1.045, rec_tgt: 1.045 }
const RB_REC_YDS_MEAN_OVER_MEDIAN = 1.2

/** Markets on a handful of events a game (a 0.5 or 1.5 line): read as a Poisson count. */
const COUNT_MARKETS = new Set<PropMarket>(['pass_tds', 'pass_int'])

/** P(X > line) for a Poisson count with mean `lambda`. */
function poissonOver(lambda: number, line: number): number {
  let term = Math.exp(-lambda)
  let cdf = term
  for (let k = 1; k <= Math.floor(line); k++) {
    term *= lambda / k
    cdf += term
  }
  return 1 - cdf
}

/** The Poisson mean at which a count goes over `line` with probability `overProb`. */
function poissonMean(line: number, overProb: number): number {
  const p = clamp(overProb, 0.02, 0.98)
  let lo = 0.01
  let hi = 12
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (poissonOver(mid, line) < p) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * The market's expected value of a stat, from its line and the de-vigged over probability.
 * Touchdown passes and interceptions are counts of a few events, so the line is inverted
 * exactly (a 0.5 line at 62% over means 0.96 expected, not 0.65). Everything else moves
 * the line by the juice to get the median, then from the median to the mean.
 */
export function marketMean(market: PropMarket, line: number, overProb: number | null, pos?: string | null): number {
  if (COUNT_MARKETS.has(market)) return poissonMean(line, overProb ?? 0.5)
  const scale = Math.max(line, 1)
  const median = overProb == null ? line : line + clamp(probit(overProb) * SD_FRAC[market] * scale, -0.15 * scale, 0.15 * scale)
  const skew = market === 'rec_yds' && pos === 'RB' ? RB_REC_YDS_MEAN_OVER_MEDIAN : (MEAN_OVER_MEDIAN[market] ?? 1)
  return median * skew
}

/** Not all the way to the books: going to 100% for players they price in full made 2026 worse, on opening and on latest lines alike. */
const bookWeight = (books: number) => (books >= 2 ? 0.85 : 0.7)
const ESPN_WEIGHT = 0.5
/**
 * What bad weather takes off, by position. Replayed on 2024-2026 with each book's latest lines in, passers and
 * catchers still came in about 15% under these projections in it, and kickers 11%. About half of that is used: those
 * games were rated on the weather they got, and a forecast is less sure. Backs weren't clearly down.
 */
const WEATHER_CUT: Record<string, number> = { QB: 0.08, WR: 0.08, TE: 0.08, K: 0.05 }
/** By this long before kickoff Sleeper's own line is the better one, whatever it says (ms). */
const HOLD_UNTIL = 24 * 3_600_000

/**
 * Chance he plays the priced week. The injury reports are already folded into `week`
 * (reports.ts); without them it's Sleeper's tag and whatever practice it carries. The odds
 * and where they were measured are in shared/whoPlays.ts.
 */
export function healthFactor(p: Player | undefined): number {
  if (!p) return 1
  if (!p.team && p.pos !== 'DEF') return 0
  if (p.pos !== 'DEF' && (p.status === 'Injured Reserve' || p.status === 'PUP')) return 0
  if (p.week) return p.week.plays
  return playChance(
    p.injury, p.pos,
    { practice: sleeperPractice(p.practice), concussion: /concussion/i.test(`${p.bodyPart} ${p.injuryNotes}`), official: false, cleared: false },
    null,
  )
}

export function blendPlayer(
  ctx: BlendCtx,
  id: string,
  player: Player | undefined,
  week: number,
  wk: WeekProjection | null | undefined,
  scoring: Record<string, number>,
  now = Date.now(),
  /** The week injury tags are about. The books move on to the next one before Sleeper does. */
  current = ctx.week,
): BlendResult {
  const sleeper = wk ? scoreStats(wk.stats, scoring) : 0
  if (wk === null) return { points: 0, sleeper: 0, ifPlays: 0, healthy: 0, contrib: {} } // bye
  const pos = player?.pos ?? null
  const team = player?.team ?? null
  const priced = week === ctx.week
  const contrib: Partial<Record<BlendPart, number>> = {}
  let stats: Record<string, number> = { ...(wk?.stats ?? {}) }
  let last = sleeper
  const step = (part: BlendPart) => {
    syncBonus()
    const now = scoreStats(stats, scoring)
    if (Math.abs(now - last) >= 0.005) contrib[part] = r2(now - last)
    last = now
  }
  // Per-position reception bonuses (TE premium etc.) are copies of the reception count.
  const syncBonus = () => {
    if (stats.rec == null) return
    if (pos === 'TE' && 'bonus_rec_te' in stats) stats.bonus_rec_te = stats.rec
    if (pos === 'RB' && 'bonus_rec_rb' in stats) stats.bonus_rec_rb = stats.rec
    if (pos === 'WR' && 'bonus_rec_wr' in stats) stats.bonus_rec_wr = stats.rec
  }
  const propped = new Set<string>()
  let doubt = 1

  if (priced) {
    // His line hasn't caught up with the starter being out: last week's, until the day before the game, or until
    // the books price someone else there and not him.
    const held = wk?.held
    const kickoff = team ? ctx.gamesByTeam.get(team)?.kickoff : undefined
    if (held && (!kickoff || kickoff - now > HOLD_UNTIL) && (ctx.propsById.has(id) || !held.peers.some((x) => ctx.propsById.has(x)))) {
      stats = { ...held.stats }
      step('covering')
    }
    // 0. consensus with ESPN
    const ext = ctx.espnById.get(id)
    // ESPN listing him with no line is a projection of zero, not a missing opinion: that's what a
    // player who isn't expected to play looks like before his tag changes. (Not defenses: their
    // stats aren't among the ones read from ESPN.)
    const espnLine = !!ext && Object.keys(ext.stats).length > 0
    const espnZero = !!ext && !espnLine && !!wk && ctx.espnPosted && pos !== 'DEF'
    // With a health doubt on him already, the zero is that same doubt: it caps his chance of playing
    // below, unless a book still prices him, and leaves what he'd score if he plays alone.
    if (espnZero && healthFactor(player) < 1) {
      if (!ctx.propsById.has(id)) doubt = ESPN_WEIGHT
    } else if (ext && (espnLine || espnZero)) {
      if (wk) {
        const keys = new Set([...Object.keys(ext.stats), ...Object.keys(stats).filter((k) => ESPN_KEYS.has(k))])
        for (const k of keys) stats[k] = ESPN_WEIGHT * (ext.stats[k] ?? 0) + (1 - ESPN_WEIGHT) * (stats[k] ?? 0)
      } else {
        stats = { ...ext.stats }
      }
      step('consensus')
    }

    // 1. sportsbook props anchor what they price
    const props = ctx.propsById.get(id)
    if (props) {
      const scale = (keys: string[], ratio: number) => {
        for (const k of keys)
          if (stats[k] && !propped.has(k)) {
            stats[k] *= ratio
            propped.add(k)
          }
      }
      for (const mk of MARKET_ORDER) {
        const pr = props[mk]
        if (!pr) continue
        const w = bookWeight(pr.books)
        if (mk === 'atd') {
          if (pr.overProb == null) continue
          // P(at least one TD) -> expected TDs, assuming Poisson scoring
          const lambda = -Math.log(1 - clamp(pr.overProb, 0.01, 0.95))
          const rush = stats.rush_td ?? 0
          const rec = stats.rec_td ?? 0
          const tot = rush + rec
          const rushShare = tot > 0 ? rush / tot : pos === 'QB' ? 1 : pos === 'RB' ? 0.75 : 0.05
          const blended = w * lambda + (1 - w) * tot
          stats.rush_td = blended * rushShare
          stats.rec_td = blended * (1 - rushShare)
          propped.add('rush_td').add('rec_td')
          continue
        }
        if (pr.line == null) continue
        const mean = marketMean(mk, pr.line, pr.overProb, pos)
        if (mk === 'kick_pts') {
          const cur = 3 * (stats.fgm ?? 0) + (stats.xpm ?? 0)
          if (cur > 0) {
            const ratio = (w * mean + (1 - w) * cur) / cur
            for (const k of Object.keys(stats))
              if (KICK_RE.test(k)) {
                stats[k] *= ratio
                propped.add(k)
              }
          }
          continue
        }
        const key = MARKET_STAT[mk]!
        const cur = stats[key] ?? 0
        const next = w * mean + (1 - w) * cur
        stats[key] = next
        propped.add(key)
        // drag correlated volume along, clamped so a small line move can't swing it wildly
        if (cur > 0) {
          const ratio = clamp(next / cur, 0.8, 1.25)
          if (key === 'pass_yd') scale(['pass_att', 'pass_cmp', 'bonus_pass_yd_300', 'bonus_pass_yd_400'], ratio)
          if (key === 'rush_yd') scale(['rush_att', 'bonus_rush_yd_100', 'bonus_rush_yd_200'], ratio)
          if (key === 'rec') scale(['rec_tgt', 'bonus_rec_te', 'bonus_rec_rb', 'bonus_rec_wr'], ratio)
          if (key === 'rec_yd') scale(['bonus_rec_yd_100', 'bonus_rec_yd_200'], ratio)
        }
      }
      step('vegas')
    }

    // 2. game environment for everything the books didn't price
    const tg = team ? ctx.gamesByTeam.get(team) : undefined
    if (tg && tg.implied != null && ctx.avgImplied > 0) {
      const ratio = clamp(tg.implied / ctx.avgImplied, 0.8, 1.25)
      const tdF = 1 + 0.6 * (ratio - 1)
      const volF = 1 + 0.3 * (ratio - 1)
      const s = tg.spread ?? 0
      const favF = s <= -6.5 ? 1.04 : s >= 6.5 ? 0.96 : 1 // favorites run, big dogs throw
      for (const k of Object.keys(stats)) {
        if (propped.has(k)) continue
        if (pos === 'DEF') {
          if (DEF_PLAY_KEYS.has(k) && tg.oppImplied != null)
            stats[k] *= 1 + 0.5 * (1 - clamp(tg.oppImplied / ctx.avgImplied, 0.8, 1.25))
          continue
        }
        if (TD_KEYS.has(k)) stats[k] *= tdF
        else if (VOLUME_KEYS.has(k)) stats[k] *= volF
        else if (KICK_RE.test(k)) stats[k] *= 1 + 0.5 * (ratio - 1)
        if (RUSH_KEYS.has(k)) stats[k] *= favF
        else if (PASS_KEYS.has(k)) stats[k] *= 2 - favF
      }
      step('game')
    }
  }

  // 3. matchup: defense vs. position on whatever the books didn't price (every week)
  const opp = wk?.opponent ?? (priced && team ? ctx.gamesByTeam.get(team)?.opp : null)
  if (opp && pos && pos !== 'DEF') {
    const m = dvpTable(ctx, pos, scoring)?.mult.get(opp)
    if (m) {
      for (const k of Object.keys(stats)) if (!propped.has(k) && (VOLUME_KEYS.has(k) || KICK_RE.test(k))) stats[k] *= m
      step('matchup')
    }
  }

  // 4. bad weather, on the priced stats too
  const cut = priced && pos && team ? WEATHER_CUT[pos] : 0
  const sky = cut ? ctx.weatherByTeam.get(team!) : undefined
  if (cut && sky && rateWeather(sky)?.level === 2) {
    for (const k of Object.keys(stats)) if (PASS_KEYS.has(k) || REC_KEYS.has(k) || KICK_RE.test(k)) stats[k] *= 1 - cut
    step('weather')
  }

  let points = r2(scoreStats(stats, scoring))
  let ifPlays = points
  const healthy = points
  // 5. health, priced week only (later weeks: Sleeper's own line already reflects long absences)
  if (priced) {
    let f = Math.min(healthFactor(player), doubt)
    // Being out of this week's game says only so much about the next: availability.ts has the odds he's back,
    // and ESPN's zero is that same doubt.
    // The same goes for a tag left over from his last game once this week is the current one.
    if (player?.team && (player.week?.carried || (current < week && (SITTING.has(player.injury ?? '') || healthFactor(player) === 0)))) f = 1
    if (f === 0) ifPlays = 0
    const hurt = f > 0 && !player?.week?.carried ? (player?.week?.hurt ?? 1) : 1
    if (hurt < 1) ifPlays = r2(points * hurt)
    if (f * hurt < 1) {
      contrib.health = r2(points * f * hurt - points)
      points = r2(points * f * hurt)
    }
  }
  return { points, sleeper, ifPlays, healthy, contrib, stats, ...(priced && { market: playerMarket(ctx, id, team, pos) }) }
}
