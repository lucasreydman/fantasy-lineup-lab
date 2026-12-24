// Trade history: every completed trade in the league, graded twice.
//
//   then  what each side was getting on the day: each player's projection at the time,
//         carried over the games he had left
//   now   what each side actually got: real points since the trade, plus today's
//         projection for the weeks still to come
//
// The two are counted the same way, so a deal can't look better or worse with hindsight
// just from how it's measured. On the day a player is worth his projected edge over
// replacement for every week he's expected to start (nothing when he projects under it:
// you'd play the streamer). Since then he counts for every week he was projected to beat
// replacement, whatever he actually scored, good or bad, and not at all for the weeks he
// wasn't. Counting only the good weeks (as this once did) hands every bench player about a
// point and a half a game he was never dealt for, and a 2-for-1 to whoever got more bodies.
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
//            what he was dealt for, are counted separately. A week to come he may sit
//            counts for the share of it he's likely to miss. They're still part of the
//            result (you lost those points) but they're luck, not a bad read. Selling a
//            player on while he's hurt, for less than he was dealt for, counts the same.
//
// Sleeper keeps each past week's final pre-game projection but not what it was projecting
// for later weeks on a given day, so "then" is the projection a player carried into the
// trade (the weeks around it), not a stored rest-of-season forecast.

import { demand } from './waivers'
import type { League, RawTrade } from './types'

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
  /**
   * When a player's game kicked off in a given week (ms), null if he had none. With it a
   * move counts for each player from his next game, exactly: a deal on Friday doesn't hand
   * the buyer Thursday's score, and one on Sunday night still gets Monday's player this
   * week. Without it, the Sunday-kickoff rule in `tradeWeek` stands in for everyone.
   */
  kickoff?: (id: string, week: number) => number | null
  /**
   * A week after the current one with today's injuries counted: the chance he plays, and his
   * projection at those odds. Without it `projected` stands, as if everyone's healthy.
   */
  outlook?: (id: string, week: number) => { plays: number; points: number }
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
  /** What those games, and the odds he sits in the rest, cost at the rate he was dealt for (plus the markdown if he was flipped while hurt). */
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
  /** Where this side stands on its own net, as things are and on the day: ahead, behind or level. */
  result: SideResult
  resultThen: SideResult
  /** How the players this side received have done against what they were dealt for: value now minus value then. */
  haulMove: number
  /** Points of `nowNet` that are injuries: lost to its own players missing games, gained from the ones it sent away missing them. */
  injury: number
  /** Running total of value received, week by week from the trade to the end of the season. */
  curve: number[]
}

export type SideResult = 'won' | 'lost' | 'even'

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
  /**
   * Why a deal the same side still leads ('held') isn't a fleece: the lead was 'small' on
   * the day, it 'shrank' since, or it's only this big because of 'injuries'. Null otherwise.
   */
  notFleece: 'small' | 'shrank' | 'injuries' | null
  /** How far the result has moved from the day's read, from the current winner's side. */
  swing: number
  /**
   * 'win-win' when every side's players have beaten what they were dealt for, 'lose-lose'
   * when every side's have fallen short. Never set on a deal that's lopsided now.
   */
  mood: 'win-win' | 'lose-lose' | null
  /**
   * Why there's no verdict: the deal moved draft picks, or FAAB in a league with too
   * little spending to price it. Part of what changed hands has no number, so calling a
   * winner from the players alone would be wrong. Null for a deal that's graded.
   */
  ungraded: 'picks' | 'faab' | null
}

/** A haul has to move this many points either way to count as beating (or missing) expectations. */
const HAUL_MOVE = 15

/**
 * One label per deal, from who was ahead on the day and who is ahead now. The sizes scale
 * with how much season the deal covered: a gap counts as a lead at a point a week, and as
 * lopsided at four.
 *   robbery  lopsided on the day and still lopsided the same way, injuries aside: a fleece
 *   held     the same side was ahead on the day and is ahead now, by less than that
 *   flipped  the side that was behind on the day is ahead now
 *   aged     about even on the day, one side has pulled clear since
 *   fizzled  one side was ahead on the day, it has washed out to even
 *   even     nothing in it either time
 */
export type TradeKind = 'robbery' | 'held' | 'flipped' | 'aged' | 'fizzled' | 'even' | 'ungraded'
export const KIND_LABEL: Record<TradeKind, string> = {
  ungraded: 'Not graded',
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
const DAY_MS = 24 * 3600 * 1000
const WEEK_MS = 7 * DAY_MS
const round1 = (x: number) => Math.round(x * 10) / 10

/**
 * The first week a trade's players count for their new teams. NFL weeks run Wednesday to
 * Tuesday; a deal done after Sunday's 1pm ET kickoff starts counting the week after.
 */
export function tradeWeek(trade: RawTrade, seasonStart: number | null): number {
  if (seasonStart == null) return Math.max(1, trade.leg)
  const at = trade.status_updated || trade.created
  if (at < seasonStart) return 1
  const week = calendarWeek(at, seasonStart)
  const sundayKickoff = seasonStart + (week - 1) * WEEK_MS + (4 * 24 + 17) * 3600 * 1000
  return at >= sundayKickoff ? week + 1 : week
}

/**
 * The first week a league hasn't played. Sleeper's week speaks only for the season the NFL is
 * in: an earlier season's league, or one that has finished, has nothing left to play.
 */
export function firstUnplayed(league: Pick<League, 'season' | 'status'>, nflSeason: string, week: number, endWeek: number): number {
  return league.status === 'complete' || Number(league.season) < Number(nflSeason) ? Math.max(week, endWeek + 1) : week
}

/** The Wednesday a season starts on, from its first kickoff: Sleeper only gives the date for the season under way. */
export function seasonStartFrom(kickoffs: Iterable<number>): number | null {
  const first = Math.min(...kickoffs)
  if (!Number.isFinite(first)) return null
  const midnight = Math.floor(first / DAY_MS) * DAY_MS
  return midnight - ((new Date(midnight).getUTCDay() + 4) % 7) * DAY_MS
}

/** The NFL week (Wednesday to Tuesday) a moment falls in. */
const calendarWeek = (at: number, seasonStart: number) => Math.floor((at - seasonStart) / WEEK_MS) + 1

/**
 * The first week a player counts for the roster a move sent him to. With kickoff times
 * that's exact, player by player: this week if his game hadn't kicked off when the move
 * went through, next week if it had. Without them, `tradeWeek`.
 */
export function firstWeek(move: RawTrade, id: string, ctx: Pick<HistoryCtx, 'seasonStart' | 'kickoff'>): number {
  if (ctx.seasonStart == null || !ctx.kickoff) return tradeWeek(move, ctx.seasonStart)
  const at = move.status_updated || move.created
  if (at < ctx.seasonStart) return 1
  const week = calendarWeek(at, ctx.seasonStart)
  const kick = ctx.kickoff(id, week)
  return kick !== null && at >= kick ? week + 1 : week
}

/**
 * Replacement level by position: the projection of the player ranked just past what the
 * league starts there (starters plus half again for byes and injuries).
 */
export function replacementByPosition(
  rates: { pos: string; rate: number }[],
  slots: string[],
  teams: number,
  /**
   * How many of each position the league actually starts in a typical week (see
   * `leagueStarters`). Without it each flex is split evenly between the positions it
   * takes, which puts far too many tight ends in flexes and their bar far too low.
   */
  starters?: Map<string, number>,
): (pos: string) => number {
  const byPos = new Map<string, number[]>()
  for (const r of rates) if (r.rate > 0) byPos.set(r.pos, [...(byPos.get(r.pos) ?? []), r.rate])
  const table = new Map<string, number>()
  for (const [pos, list] of byPos) {
    const n = Math.round((starters?.get(pos) ?? teams * demand(slots, pos)) * 1.5)
    if (n > 0) table.set(pos, list.sort((a, b) => b - a)[n] ?? 0)
  }
  return (pos) => table.get(pos) ?? 0
}

/** Points above replacement a player still projects to in a week: his edge when he plays, at the chance he does. */
export function stillToCome(id: string, week: number, ctx: Pick<HistoryCtx, 'projected' | 'outlook' | 'replacement' | 'posOf'>): number {
  const { plays, points } = ctx.outlook?.(id, week) ?? { plays: 1, points: ctx.projected(id, week) ?? 0 }
  return Math.max(0, points - plays * ctx.replacement(ctx.posOf(id)))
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
  // The weeks he could count: from his first game for the new team. A week he was already
  // known to be out for when the deal was made isn't one of them: nobody paid for it, so
  // missing it isn't bad luck.
  const mine = weeks.filter((w) => w >= from)
  const back = mine.find((w) => proj(w) > 0)
  let thenRate = around.length ? around.reduce((s, x) => s + x, 0) / around.length : 0
  // Traded while hurt: he was dealt for what he'd be once back.
  if (!around.length) thenRate = back ? proj(back) : 0
  const counted = back ? mine.filter((w) => w >= back && ctx.projected(id, w) !== null) : []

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
      exitValue = gradePlayer(id, exit, weeks, ctx).line.thenValue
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
    if (w < from) return 0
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
      // He counts when he was projected to beat replacement that week, the weeks you'd
      // have started him, and then for whatever he did, a dud included. That's the same
      // footing as the day's value, which is his projected edge in exactly those weeks.
      const over = proj(w) > repl ? a - repl : 0
      banked += over
      return over
    }
    const over = stillToCome(id, w, ctx)
    if (expected.has(w)) {
      const plays = ctx.outlook?.(id, w).plays ?? 1
      // Projected at nothing, he's missing the game. Otherwise the odds he sits (and a slow
      // return) cost him part of one: the share of his healthy edge they take, never both.
      if (proj(w) <= 0) missed++
      else if (plays < 1) injuryLoss += edge * (1 - (proj(w) > repl ? Math.min(1, over / (proj(w) - repl)) : plays))
    }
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
  ctx: Pick<HistoryCtx, 'seasonStart' | 'kickoff'>,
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
  // If he'd already played that week when he left, the week was this roster's.
  return first ? { week: firstWeek(first.t, id, ctx), dropped: first.dropped } : undefined
}

/**
 * `all` is every trade of the season and `drops` every other roster move that let a player
 * go, so a player flipped or dropped later stops counting for this deal when he left.
 */
export function gradeTrade(trade: RawTrade, ctx: HistoryCtx, all: RawTrade[] = [], drops: RawTrade[] = []): TradeEval {
  const adds = Object.entries(trade.adds ?? {})
  // Each player counts from his own next game; the deal is dated to the earliest of them.
  const starts = new Map(adds.map(([id]) => [id, Math.min(firstWeek(trade, id, ctx), ctx.endWeek)]))
  const from = adds.length ? Math.min(...starts.values()) : Math.min(tradeWeek(trade, ctx.seasonStart), ctx.endWeek)
  const weeks = Array.from({ length: ctx.endWeek - from + 1 }, (_, i) => from + i)
  const graded = new Map(adds.map(([id, to]) => [id, gradePlayer(id, starts.get(id)!, weeks, ctx, exitOf(trade, id, to, all, drops, ctx))]))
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
      result: 'even' as SideResult,
      resultThen: 'even' as SideResult,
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
  // Part of this deal has no number on it: no winner can be called from the players alone.
  const moneyMoved = (trade.waiver_budget ?? []).some((f) => f.amount > 0)
  const ungraded: TradeEval['ungraded'] = (trade.draft_picks ?? []).length
    ? 'picks'
    : moneyMoved && !((ctx.faabValue?.(from) ?? 0) > 0)
      ? 'faab'
      : null
  // Every side is judged on its own net (what it got minus what it gave). In a two-team
  // deal one side's net is the other's mirrored; with three teams, two can both be ahead.
  const standing = (net: number): SideResult => (ungraded ? 'even' : net >= even ? 'won' : net <= -even ? 'lost' : 'even')
  for (const s of sides) {
    s.result = standing(s.nowNet)
    s.resultThen = standing(s.thenNet)
  }
  const top = (key: 'thenNet' | 'nowNet') => {
    const best = [...sides].sort((a, b) => b[key] - a[key])[0]
    const lead = best ? round1(best[key]) : 0
    return { winner: !ungraded && best && lead >= even ? best.rosterId : null, margin: ungraded ? 0 : lead }
  }
  const then = top('thenNet')
  const now = top('nowNet')
  // What the current winner's lead is with the injuries taken out: a fleece has to stand without them.
  const winnerSide = sides.find((s) => s.rosterId === now.winner)
  const sharpLead = winnerSide ? winnerSide.nowNet - winnerSide.injury : 0
  const kind: TradeKind = ungraded
    ? 'ungraded'
    : then.winner === null
      ? now.winner === null ? 'even' : 'aged'
      : now.winner === null
        ? 'fizzled'
        : then.winner !== now.winner
          ? 'flipped'
          : Math.min(then.margin, now.margin, sharpLead) >= lopsided ? 'robbery' : 'held'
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
    ungraded,
    kind,
    notFleece: kind !== 'held' ? null : then.margin < lopsided ? 'small' : now.margin < lopsided ? 'shrank' : 'injuries',
    // A deal one side is running away with isn't a win-win (or a lose-lose), whatever the hauls did.
    mood:
      ungraded || now.margin >= lopsided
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
  for (const t of trades) {
    // A deal with picks or unpriced FAAB in it has no verdict, so it's on nobody's record.
    if (t.ungraded) continue
    for (const s of t.sides) {
      const line = board.get(s.rosterId) ?? { rosterId: s.rosterId, trades: 0, won: 0, nowNet: 0, thenNet: 0, injury: 0, sharp: 0, read: 0 }
      line.trades++
      if (s.result === 'won') line.won++
      line.nowNet = round1(line.nowNet + s.nowNet)
      line.thenNet = round1(line.thenNet + s.thenNet)
      line.injury = round1(line.injury + s.injury)
      line.sharp = round1(line.nowNet - line.injury)
      line.read = round1(line.sharp - line.thenNet)
      board.set(s.rosterId, line)
    }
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
  const tally = (key: 'result' | 'resultThen', rosterId: number, mine: TradeEval[]) => {
    const each = mine.map((t) => t.sides.find((s) => s.rosterId === rosterId)![key])
    return { won: each.filter((r) => r === 'won').length, lost: each.filter((r) => r === 'lost').length, even: each.filter((r) => r === 'even').length }
  }
  const out = traderBoard(trades).map((line): TraderRank => {
    const mine = trades.filter((t) => !t.ungraded && t.sides.some((s) => s.rosterId === line.rosterId))
    const lostIn = (t: TradeEval) => t.sides.find((s) => s.rosterId === line.rosterId)!.result === 'lost'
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
      now: tally('result', line.rosterId, mine),
      day: tally('resultThen', line.rosterId, mine),
      fleeces: mine.filter((t) => t.kind === 'robbery' && t.winnerNow === line.rosterId).length,
      // On the wrong end of a fleece: behind in it yourself, not merely another party to it.
      fleeced: mine.filter((t) => t.kind === 'robbery' && lostIn(t)).length,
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
 * What a dollar of FAAB buys when a league hasn't spent enough to measure its own: points
 * above replacement per dollar per week of season left, in a league with a $100 budget.
 * Measured on two 12-team $100 PPR leagues in 2026 (42 and 55 paid claims): 0.018 and
 * 0.025. A dollar of a bigger budget buys proportionally less.
 */
export const FAAB_RATE_PER_100 = 0.02
export const fallbackFaabRate = (budget: number) => (budget > 0 ? (FAAB_RATE_PER_100 * 100) / budget : 0)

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
