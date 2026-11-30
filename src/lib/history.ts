// Trade history: every completed trade in the league, graded twice.
//
//   then  what each side was getting on the day: each player's projection at the time,
//         carried over the games he had left
//   now   what each side actually got: real points since the trade, plus today's
//         projection for the weeks still to come
//
// Both are counted in points above replacement, the points a player adds over the
// streamer you'd start instead, so a 2-for-1 isn't won just by getting more bodies and a
// QB counts for more where the league starts two.
//
// Two things keep the result honest about whose doing it was:
//   held     a player moved on in a later trade counts for this one only while he was
//            held, plus what he was worth the day he was flipped. What he did after that
//            belongs to the later deal. A player the new team dropped counts only for
//            the weeks it kept him, and nothing after: letting him go was its call.
//   injuries games a player missed (or is projected to miss) after the deal, valued at
//            what he was dealt for, are counted separately. They're still part of the
//            result (you lost those points) but they're luck, not a bad read. Selling a
//            player on while he's hurt, for less than he was dealt for, counts the same.
//
// Sleeper keeps each past week's final pre-game projection but not what it was projecting
// for later weeks on a given day, so "then" is the projection a player carried into the
// trade (the weeks around it), not a stored rest-of-season forecast.

import { demand } from './waivers'
import type { RawTrade } from './types'

export interface HistoryCtx {
  /** First week that hasn't been played yet. */
  currentWeek: number
  /** Last week that counts (the league's championship). */
  endWeek: number
  /** Projected points: archived pre-game number for past weeks, today's for the rest. null = bye. */
  projected: (id: string, week: number) => number | null
  /** Points actually scored; null = didn't play. */
  actual: (id: string, week: number) => number | null
  /**
   * The current week, for a player whose game is already over: what he scored (null =
   * didn't play). undefined while his game is still to come or in progress.
   */
  settled?: (id: string) => number | null | undefined
  /** Replacement level, points a week, at a position. */
  replacement: (pos: string) => number
  posOf: (id: string) => string
  /** First day of Week 1 (ms). Without it a trade counts from the week Sleeper filed it under. */
  seasonStart: number | null
  /** What $1 of FAAB is worth, in points above replacement, to a team holding it in this week. */
  faabValue?: (week: number) => number
}

export interface TradedPlayer {
  id: string
  /** Projected points a week when the deal was made. */
  thenRate: number
  /** Points above replacement expected from the trade to the end of the season. */
  thenValue: number
  /** Points actually scored since the trade. */
  scored: number
  games: number
  /** Points above replacement banked so far. */
  banked: number
  /** Points above replacement still projected. */
  ahead: number
  nowValue: number
  /** Games missed since the deal while he was held, plus those he's projected to miss. */
  missed: number
  /** What those games were worth at the rate he was dealt for (plus the markdown if he was flipped while hurt). */
  injuryLoss: number
  /** Traded on in a later deal: the week he left, and what he was worth that day. */
  flip: { week: number; value: number } | null
  /** Dropped to waivers by the team that traded for him: the week he was let go. */
  dropped: number | null
}

export interface TradeSide {
  rosterId: number
  gets: TradedPlayer[]
  /** FAAB received minus FAAB sent. */
  faab: number
  /** That FAAB in points above replacement (already inside both nets). */
  faabValue: number
  /** Draft picks received, e.g. "2027 Rd 2". */
  picks: string[]
  /** Value received minus value sent. */
  thenNet: number
  nowNet: number
  /** How the players this side received have done against what they were dealt for: value now minus value then. */
  haulMove: number
  /** Points of `nowNet` that are injuries: lost to its own players missing games, gained from the ones it sent away missing them. */
  injury: number
  /** Running total of value received, week by week from the trade to the end of the season. */
  curve: number[]
}

export interface TradeEval {
  id: string
  when: number
  /** First week the traded players counted for their new teams. */
  week: number
  /** Weeks the curves cover: `week` through the end of the season. */
  weeks: number[]
  sides: TradeSide[]
  winnerThen: number | null
  winnerNow: number | null
  marginThen: number
  marginNow: number
  /** The side that looked better on the day is not the side that's ahead now. */
  flipped: boolean
  /** How the deal reads with hindsight. */
  kind: TradeKind
  /** How far the result has moved from the day's read, from the current winner's side. */
  swing: number
  /**
   * 'win-win' when every side's players have beaten what they were dealt for, 'lose-lose'
   * when every side's have fallen short. Never set on a deal that's lopsided now.
   */
  mood: 'win-win' | 'lose-lose' | null
}

/** A haul has to move this many points either way to count as beating (or missing) expectations. */
const HAUL_MOVE = 15

/**
 * One label per deal, from who was ahead on the day and who is ahead now. The sizes scale
 * with how much season the deal covered: a gap counts as a lead at a point a week, and as
 * lopsided at four.
 *   robbery  lopsided on the day and still lopsided the same way: a fleece
 *   held     the same side was ahead on the day and is ahead now, by less than that
 *   flipped  the side that was behind on the day is ahead now
 *   aged     about even on the day, one side has pulled clear since
 *   fizzled  one side was ahead on the day, it has washed out to even
 *   even     nothing in it either time
 */
export type TradeKind = 'robbery' | 'held' | 'flipped' | 'aged' | 'fizzled' | 'even'
export const KIND_LABEL: Record<TradeKind, string> = {
  robbery: 'Fleece',
  held: 'Still ahead',
  flipped: 'Turned around',
  aged: 'Broke one way',
  fizzled: 'Evened out',
  even: 'Fair deal',
}

/** Under this many points either way, a trade is called even: at least 5, and a point for every week it covers. */
const EVEN = 5
/** A gap this big, per week the trade covers (and never under 20 points), is lopsided. */
const LOPSIDED_PER_WEEK = 4
const WEEK_MS = 7 * 24 * 3600 * 1000
const round1 = (x: number) => Math.round(x * 10) / 10

/**
 * The first week a trade's players count for their new teams. NFL weeks run Wednesday to
 * Tuesday; a deal done after Sunday's 1pm ET kickoff starts counting the week after.
 */
export function tradeWeek(trade: RawTrade, seasonStart: number | null): number {
  if (seasonStart == null) return Math.max(1, trade.leg)
  const at = trade.status_updated || trade.created
  if (at < seasonStart) return 1
  const week = Math.floor((at - seasonStart) / WEEK_MS) + 1
  const sundayKickoff = seasonStart + (week - 1) * WEEK_MS + (4 * 24 + 17) * 3600 * 1000
  return at >= sundayKickoff ? week + 1 : week
}

/**
 * Replacement level by position: the projection of the player ranked just past what the
 * league starts there (starters plus half again for byes and injuries).
 */
export function replacementByPosition(
  rates: { pos: string; rate: number }[],
  slots: string[],
  teams: number,
): (pos: string) => number {
  const byPos = new Map<string, number[]>()
  for (const r of rates) if (r.rate > 0) byPos.set(r.pos, [...(byPos.get(r.pos) ?? []), r.rate])
  const table = new Map<string, number>()
  for (const [pos, list] of byPos) {
    const n = Math.round(teams * demand(slots, pos) * 1.5)
    if (n > 0) table.set(pos, list.sort((a, b) => b - a)[n] ?? 0)
  }
  return (pos) => table.get(pos) ?? 0
}

function gradePlayer(
  id: string,
  from: number,
  weeks: number[],
  ctx: HistoryCtx,
  /** When he left the roster that traded for him: traded on, or dropped. From that week he no longer counts here. */
  left?: { week: number; dropped: boolean },
): { line: TradedPlayer; perWeek: number[] } {
  const repl = ctx.replacement(ctx.posOf(id))
  const proj = (w: number) => ctx.projected(id, w) ?? 0

  // What he was projected for going into the deal: the two weeks before it and the one after.
  // Nothing projected for the first two weeks after it means he was already out (one blank week is a bye).
  const out = proj(from) <= 0 && proj(from + 1) <= 0
  const around = out ? [] : [from - 2, from - 1, from].filter((w) => w >= 1).map(proj).filter((x) => x > 0)
  let thenRate = around.length ? around.reduce((s, x) => s + x, 0) / around.length : 0
  let counted = weeks.filter((w) => ctx.projected(id, w) !== null)
  if (!around.length) {
    // Traded while hurt: he was dealt for what he'd be once back.
    const back = weeks.find((w) => proj(w) > 0)
    thenRate = back ? proj(back) : 0
    counted = back ? counted.filter((w) => w >= back) : []
  }

  const edge = Math.max(0, thenRate - repl)
  const expected = new Set(counted)
  const exit = left && left.week <= ctx.endWeek ? Math.max(from, left.week) : null
  let flip: TradedPlayer['flip'] = null
  let dropped: number | null = null
  let exitValue = 0
  let injuryLoss = 0
  if (exit !== null) {
    if (left!.dropped) dropped = exit
    else {
      // What he fetched on the way out: his value that day, graded the same way.
      exitValue = gradePlayer(id, exit, weeks.filter((w) => w >= exit), ctx).line.thenValue
      flip = { week: exit, value: exitValue }
    }
    // Sold (or cut) while hurt for less than he was dealt for: the markdown is the injury's doing.
    if (proj(exit) <= 0 && proj(exit + 1) <= 0) injuryLoss += Math.max(0, edge * counted.filter((w) => w >= exit).length - exitValue)
  }

  let scored = 0
  let games = 0
  let banked = 0
  let ahead = 0
  let missed = 0
  const perWeek = weeks.map((w) => {
    if (exit !== null && w >= exit) return w === exit ? exitValue : 0
    const done = w === ctx.currentWeek ? ctx.settled?.(id) : undefined
    if (w < ctx.currentWeek || done !== undefined) {
      const a = done !== undefined ? done : ctx.actual(id, w)
      if (a === null) {
        if (expected.has(w)) missed++
        return 0
      }
      scored += a
      games++
      const over = Math.max(0, a - repl)
      banked += over
      return over
    }
    if (proj(w) <= 0 && expected.has(w)) missed++
    const over = Math.max(0, proj(w) - repl)
    ahead += over
    return over
  })
  injuryLoss += edge * missed
  return {
    line: {
      id,
      thenRate: round1(thenRate),
      thenValue: round1(Math.max(0, thenRate - repl) * counted.length),
      scored: round1(scored),
      games,
      banked: round1(banked),
      ahead: round1(ahead),
      nowValue: round1(banked + ahead + exitValue),
      missed,
      injuryLoss: round1(injuryLoss),
      flip,
      dropped,
    },
    perWeek,
  }
}

/** When `rosterId` let `id` go after `trade`: traded him on, or dropped him. Whichever came first. */
function exitOf(
  trade: RawTrade,
  id: string,
  rosterId: number,
  all: RawTrade[],
  drops: RawTrade[],
  seasonStart: number | null,
): { week: number; dropped: boolean } | undefined {
  const when = (t: RawTrade) => t.status_updated || t.created
  const at = when(trade)
  const later = (list: RawTrade[]) => list.filter((t) => t.transaction_id !== trade.transaction_id && when(t) > at)
  const sent = later(all).filter((t) => {
    if (!t.adds || !(id in t.adds)) return false
    return (t.drops?.[id] ?? (t.roster_ids.length === 2 ? t.roster_ids.find((r) => r !== t.adds![id]) : undefined)) === rosterId
  })
  const cut = later(drops).filter((t) => t.type !== 'trade' && t.drops?.[id] === rosterId)
  const first = [...sent.map((t) => ({ t, dropped: false })), ...cut.map((t) => ({ t, dropped: true }))].sort((a, b) => when(a.t) - when(b.t))[0]
  return first ? { week: tradeWeek(first.t, seasonStart), dropped: first.dropped } : undefined
}

/**
 * `all` is every trade of the season and `drops` every other roster move that let a player
 * go, so a player flipped or dropped later stops counting for this deal when he left.
 */
export function gradeTrade(trade: RawTrade, ctx: HistoryCtx, all: RawTrade[] = [], drops: RawTrade[] = []): TradeEval {
  const from = Math.min(tradeWeek(trade, ctx.seasonStart), ctx.endWeek)
  const weeks = Array.from({ length: ctx.endWeek - from + 1 }, (_, i) => from + i)
  const adds = Object.entries(trade.adds ?? {})
  const graded = new Map(adds.map(([id, to]) => [id, gradePlayer(id, from, weeks, ctx, exitOf(trade, id, to, all, drops, ctx.seasonStart))]))
  // Whoever dropped the player in this trade is who sent him.
  const sentBy = (id: string, to: number) =>
    trade.drops?.[id] ?? (trade.roster_ids.length === 2 ? trade.roster_ids.find((r) => r !== to) : undefined)

  const sides: TradeSide[] = trade.roster_ids.map((rosterId) => {
    const got = adds.filter(([, to]) => to === rosterId).map(([id]) => graded.get(id)!)
    const gave = adds.filter(([id, to]) => to !== rosterId && sentBy(id, to) === rosterId).map(([id]) => graded.get(id)!)
    const sum = (list: typeof got, f: (p: TradedPlayer) => number) => list.reduce((s, g) => s + f(g.line), 0)
    let running = 0
    const curve = weeks.map((_, i) => {
      running += got.reduce((s, g) => s + g.perWeek[i], 0)
      return round1(running)
    })
    const faab = (trade.waiver_budget ?? []).reduce(
      (s, f) => s + (f.receiver === rosterId ? f.amount : 0) - (f.sender === rosterId ? f.amount : 0),
      0,
    )
    const faabValue = round1(faab * (ctx.faabValue?.(from) ?? 0))
    return {
      rosterId,
      gets: got.map((g) => g.line).sort((a, b) => b.nowValue - a.nowValue),
      faab,
      faabValue,
      picks: (trade.draft_picks ?? []).filter((p) => p.owner_id === rosterId).map((p) => `${p.season} Rd ${p.round}`),
      thenNet: round1(sum(got, (p) => p.thenValue) - sum(gave, (p) => p.thenValue) + faabValue),
      nowNet: round1(sum(got, (p) => p.nowValue) - sum(gave, (p) => p.nowValue) + faabValue),
      haulMove: round1(sum(got, (p) => p.nowValue) - sum(got, (p) => p.thenValue)),
      injury: round1(sum(gave, (p) => p.injuryLoss) - sum(got, (p) => p.injuryLoss)),
      curve,
    }
  })

  const even = Math.max(EVEN, weeks.length)
  const lopsided = Math.max(20, LOPSIDED_PER_WEEK * weeks.length)
  const top = (key: 'thenNet' | 'nowNet') => {
    const sorted = [...sides].sort((a, b) => b[key] - a[key])
    const margin = sorted.length > 1 ? round1(sorted[0][key] - sorted[1][key]) : 0
    // Two-team trades: the winner's net is the loser's, mirrored, so the gap is one side's net.
    const lead = sides.length === 2 ? round1(sorted[0][key]) : margin
    return { winner: lead >= even ? sorted[0].rosterId : null, margin: lead }
  }
  const then = top('thenNet')
  const now = top('nowNet')
  return {
    id: trade.transaction_id,
    when: trade.status_updated || trade.created,
    week: from,
    weeks,
    sides,
    winnerThen: then.winner,
    winnerNow: now.winner,
    marginThen: then.margin,
    marginNow: now.margin,
    flipped: then.winner !== null && now.winner !== null && then.winner !== now.winner,
    kind:
      then.winner === null
        ? now.winner === null ? 'even' : 'aged'
        : now.winner === null
          ? 'fizzled'
          : then.winner !== now.winner
            ? 'flipped'
            : Math.min(then.margin, now.margin) >= lopsided ? 'robbery' : 'held',
    // A deal one side is running away with isn't a win-win (or a lose-lose), whatever the hauls did.
    mood:
      now.margin >= lopsided
        ? null
        : sides.every((s) => s.gets.length > 0 && s.haulMove >= HAUL_MOVE)
          ? 'win-win'
          : sides.every((s) => s.gets.length > 0 && s.haulMove <= -HAUL_MOVE)
            ? 'lose-lose'
            : null,
    swing: round1(
      now.winner === null ? -then.margin : now.margin - (sides.find((s) => s.rosterId === now.winner)?.thenNet ?? 0),
    ),
  }
}

export interface TraderLine {
  rosterId: number
  trades: number
  /** Deals this team is ahead in today. */
  won: number
  /** Net points above replacement across every deal, as things stand. */
  nowNet: number
  /** The same on the day each deal was made. */
  thenNet: number
  /** How much of `nowNet` is injuries: luck, good or bad. */
  injury: number
  /** `nowNet` with the injuries taken out: how the deals themselves have gone. */
  sharp: number
  /**
   * The part of `sharp` that wasn't there on the day: how the players have done, healthy,
   * against what they were dealt for. Buying a player cheap before he breaks out lands
   * here, not in `thenNet`. So nowNet = thenNet (the deal) + read + injury.
   */
  read: number
}

/** Who has come out ahead across the whole season's dealing. */
export function traderBoard(trades: TradeEval[]): TraderLine[] {
  const board = new Map<number, TraderLine>()
  for (const t of trades)
    for (const s of t.sides) {
      const line = board.get(s.rosterId) ?? { rosterId: s.rosterId, trades: 0, won: 0, nowNet: 0, thenNet: 0, injury: 0, sharp: 0, read: 0 }
      line.trades++
      if (t.winnerNow === s.rosterId) line.won++
      line.nowNet = round1(line.nowNet + s.nowNet)
      line.thenNet = round1(line.thenNet + s.thenNet)
      line.injury = round1(line.injury + s.injury)
      line.sharp = round1(line.nowNet - line.injury)
      line.read = round1(line.sharp - line.thenNet)
      board.set(s.rosterId, line)
    }
  return [...board.values()].sort((a, b) => b.nowNet - a.nowNet)
}

export type TraderGrade = 'A' | 'B' | 'C' | 'D' | 'F'

export interface TraderRank extends TraderLine {
  rank: number
  /** From `perDeal`: A at +15 a deal or better, B from +5, C within 5 either way, D to -15, F below. */
  grade: TraderGrade
  /** Sharp points (deal + read, injuries out) per deal: what ranks a manager, so volume alone doesn't. */
  perDeal: number
  /** Deals ahead / behind / level as things stand, and the same on the day they were made. */
  now: { won: number; lost: number; even: number }
  day: { won: number; lost: number; even: number }
  /** Lopsided on the day and still lopsided the same way: how many this manager won, and how many it was on the wrong end of. */
  fleeces: number
  fleeced: number
  /** This manager's best and worst deal by sharp points; null when it's the same deal. */
  best: { tradeId: string; value: number } | null
  worst: { tradeId: string; value: number } | null
}

/**
 * Managers ranked as traders. The ranking is on sharp points per deal (what the deals
 * were worth on the day plus how the players have done since, injuries taken out), with
 * total sharp points as the tie-break, so it rewards being right rather than being busy
 * or lucky. Records, fleeces and the best and worst deal come along as the evidence.
 */
export function traderRankings(trades: TradeEval[]): TraderRank[] {
  const tally = (winner: (t: TradeEval) => number | null, rosterId: number, mine: TradeEval[]) => ({
    won: mine.filter((t) => winner(t) === rosterId).length,
    lost: mine.filter((t) => winner(t) !== null && winner(t) !== rosterId).length,
    even: mine.filter((t) => winner(t) === null).length,
  })
  const out = traderBoard(trades).map((line): TraderRank => {
    const mine = trades.filter((t) => t.sides.some((s) => s.rosterId === line.rosterId))
    const sharpIn = (t: TradeEval) => {
      const side = t.sides.find((s) => s.rosterId === line.rosterId)!
      return round1(side.nowNet - side.injury)
    }
    const byValue = mine.map((t) => ({ tradeId: t.id, value: sharpIn(t) })).sort((a, b) => b.value - a.value)
    const perDeal = round1(line.sharp / Math.max(1, line.trades))
    return {
      ...line,
      rank: 0,
      perDeal,
      grade: perDeal >= 15 ? 'A' : perDeal >= 5 ? 'B' : perDeal > -5 ? 'C' : perDeal > -15 ? 'D' : 'F',
      now: tally((t) => t.winnerNow, line.rosterId, mine),
      day: tally((t) => t.winnerThen, line.rosterId, mine),
      fleeces: mine.filter((t) => t.kind === 'robbery' && t.winnerNow === line.rosterId).length,
      fleeced: mine.filter((t) => t.kind === 'robbery' && t.winnerNow !== line.rosterId).length,
      best: byValue.length && byValue[0].value > 0 ? byValue[0] : null,
      worst: byValue.length && byValue[byValue.length - 1].value < 0 ? byValue[byValue.length - 1] : null,
    }
  })
  out.sort((a, b) => b.perDeal - a.perDeal || b.sharp - a.sharp)
  out.forEach((r, i) => (r.rank = i + 1))
  return out
}

/**
 * Trades the commissioner undid: a later commissioner move that sends every player in
 * the deal straight back to the roster he came from. Those never happened as far as the
 * standings go, so they're set aside rather than graded.
 */
export function splitReversed(trades: RawTrade[], commissionerMoves: RawTrade[]): { kept: RawTrade[]; reversed: RawTrade[] } {
  const undone = new Set<string>()
  for (const move of [...commissionerMoves].sort((a, b) => a.status_updated - b.status_updated)) {
    const back = Object.entries(move.adds ?? {})
    if (!back.length) continue
    const match = trades
      .filter((t) => !undone.has(t.transaction_id) && t.status_updated <= move.status_updated)
      .sort((a, b) => b.status_updated - a.status_updated)
      .find((t) => {
        const adds = t.adds ?? {}
        return Object.keys(adds).length === back.length && back.every(([id, to]) => id in adds && adds[id] !== to && (t.drops?.[id] ?? to) === to)
      })
    if (match) undone.add(match.transaction_id)
  }
  return {
    kept: trades.filter((t) => !undone.has(t.transaction_id)),
    reversed: trades.filter((t) => undone.has(t.transaction_id)),
  }
}

export interface ClaimResult {
  /** FAAB paid. */
  bid: number
  /** Weeks left in the season when the claim went through. */
  weeksLeft: number
  /** Points above replacement the player has given the team that claimed him (and still projects to). */
  value: number
}

/**
 * What a dollar of FAAB has bought in this league: points above replacement per dollar
 * per week of season left, from every paid waiver claim. A dollar buys a player for the
 * rest of the season, so it's worth more in September than in December. Too little
 * spending to judge by gives 0 (FAAB stays unpriced).
 */
export function faabRate(claims: ClaimResult[]): number {
  const spend = claims.reduce((s, c) => s + c.bid, 0)
  const dollarWeeks = claims.reduce((s, c) => s + c.bid * c.weeksLeft, 0)
  if (claims.length < 8 || spend < 50 || dollarWeeks <= 0) return 0
  return claims.reduce((s, c) => s + c.value, 0) / dollarWeeks
}

export interface Highlight {
  key: string
  title: string
  /** One line on why this trade is here. */
  note: string
  tradeId: string
}

/** The trades of the season, one per angle. */
export function highlights(trades: TradeEval[], name: (rosterId: number) => string, player: (id: string) => string): Highlight[] {
  const out: Highlight[] = []
  const best = <T,>(list: T[], score: (x: T) => number) => list.reduce<T | null>((b, x) => (b === null || score(x) > score(b) ? x : b), null)
  const f = (x: number) => x.toFixed(1)

  const won = best(trades.filter((t) => t.winnerNow !== null), (t) => t.marginNow)
  if (won) out.push({ key: 'now', title: 'Biggest win as it stands', note: `${name(won.winnerNow!)} is up ${f(won.marginNow)}`, tradeId: won.id })

  const robbery = best(trades.filter((t) => t.kind === 'robbery'), (t) => Math.min(t.marginThen, t.marginNow))
  if (robbery)
    out.push({
      key: 'robbery',
      title: 'Biggest fleece',
      note: `${name(robbery.winnerNow!)} won it by ${f(robbery.marginThen)} on the day and ${f(robbery.marginNow)} now`,
      tradeId: robbery.id,
    })

  const flip = best(trades.filter((t) => t.flipped), (t) => t.swing)
  if (flip)
    out.push({
      key: 'flip',
      title: 'Biggest turnaround',
      note: `${name(flip.winnerThen!)} won it by ${f(flip.marginThen)} on the day; ${name(flip.winnerNow!)} is up ${f(flip.marginNow)}`,
      tradeId: flip.id,
    })

  const aged = best(trades.filter((t) => t.kind === 'aged'), (t) => t.marginNow)
  if (aged) out.push({ key: 'aged', title: 'Even on the day, not any more', note: `${name(aged.winnerNow!)} is up ${f(aged.marginNow)}`, tradeId: aged.id })

  const worst = (t: TradeEval) => Math.min(...t.sides.map((s) => Math.abs(s.haulMove)))
  const both = (t: TradeEval) => t.sides.map((s) => `${name(s.rosterId)} ${s.haulMove > 0 ? '+' : '−'}${f(Math.abs(s.haulMove))}`).join(', ')
  const winWin = best(trades.filter((t) => t.mood === 'win-win'), worst)
  if (winWin) out.push({ key: 'winwin', title: 'Best win-win', note: `Everyone's players beat what they were dealt for: ${both(winWin)}`, tradeId: winWin.id })
  const loseLose = best(trades.filter((t) => t.mood === 'lose-lose'), worst)
  if (loseLose) out.push({ key: 'loselose', title: 'Worst lose-lose', note: `Nobody got what they paid for: ${both(loseLose)}`, tradeId: loseLose.id })

  const lines = trades.flatMap((t) => t.sides.flatMap((s) => s.gets.map((g) => ({ t, s, g }))))
  const boom = best(lines, (x) => x.g.nowValue - x.g.thenValue)
  if (boom && boom.g.nowValue - boom.g.thenValue > 0)
    out.push({
      key: 'boom',
      title: 'Best pickup in a trade',
      note: `${player(boom.g.id)} to ${name(boom.s.rosterId)}: worth ${f(boom.g.thenValue)} then, ${f(boom.g.nowValue)} now`,
      tradeId: boom.t.id,
    })
  const bust = best(lines, (x) => x.g.thenValue - x.g.nowValue)
  if (bust && bust.g.thenValue - bust.g.nowValue > 0)
    out.push({
      key: 'bust',
      title: 'Biggest bust',
      note: `${player(bust.g.id)} to ${name(bust.s.rosterId)}: worth ${f(bust.g.thenValue)} then, ${f(bust.g.nowValue)} now`,
      tradeId: bust.t.id,
    })
  return out
}
