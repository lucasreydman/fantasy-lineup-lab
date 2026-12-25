// Dynasty leagues: what a player or a draft pick is worth for the years ahead, not just this season.
//
// Trades are graded twice, as in other leagues, but on market value instead of points:
//   then  what everything was worth the week the deal was made
//   now   what it's worth today. A pick that's been used is the player it became. A player or pick
//         traded on counts for what he was worth the day he left, and one dropped for nothing:
//         what happened after that wasn't this deal's doing.

import type { DynastySnapshot } from '../../shared/dynasty'
import { judge, splitReversed, type PickRef, type TradedPlayer, type TradeEval, type TradeSide } from './history'
import { getJson } from './market'
import { getCommissionerMoves, getDrafts, getLeague, getRosterDrops, getTradedPicks, getTrades, type RookieDraft } from './sleeper'
import type { League, RawTrade, Team } from './types'

export const isDynasty = (l: Pick<League, 'settings'>) => Number(l.settings.type) === 2
/** Two quarterbacks can start, which makes them worth far more. */
export const startsTwoQbs = (slots: string[]) => slots.includes('SUPER_FLEX') || slots.filter((s) => s === 'QB').length > 1

/** About how much market value goes with a point a trade grade is worth in other leagues: the same words then fit both. */
export const VALUE_PER_POINT = 40

const DAY = 24 * 3600_000
/** Values come out on Fridays: the last one on or before a moment. */
export function valueDay(at: number): string {
  const d = new Date(at)
  return new Date(at - ((d.getUTCDay() + 2) % 7) * DAY).toISOString().slice(0, 10)
}

const snaps = new Map<string, Promise<DynastySnapshot>>()
/** Everyone's value on a day, or today's. */
export function getValues(day?: string): Promise<DynastySnapshot> {
  const key = day ?? 'now'
  let p = snaps.get(key)
  if (!p) {
    p = getJson<DynastySnapshot>(`/api/dynasty${day ? `?day=${day}` : ''}`)
    p.catch(() => snaps.delete(key))
    snaps.set(key, p)
    if (!day) window.setTimeout(() => snaps.delete(key), 3 * 3600_000)
  }
  return p
}

export const pickId = (p: PickRef) => `pick:${p.season}:${p.round}:${p.from}`
export function readPickId(id: string): PickRef | null {
  const m = id.match(/^pick:(\d+):(\d+):(\d+)$/)
  return m && { season: m[1], round: Number(m[2]), from: Number(m[3]) }
}
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
export const pickName = (p: Pick<PickRef, 'season' | 'round'>) => `${p.season} ${ordinal(p.round)}`

export type Tier = 'early' | 'mid' | 'late'

/** What a pick is worth: exactly where it falls if that's known, else early, middle or late in the round, else the round. */
export function pickValue(snap: DynastySnapshot, qb: 0 | 1, pick: Pick<PickRef, 'season' | 'round'>, teams: number, where: { slot?: number; tier?: Tier } = {}): number {
  const at = (key: string) => snap.picks[key]?.[qb]
  // The values are for a 12-team draft: the 11th pick is the 11th, whether that's the first round or the second.
  const exact = (slot: number) => {
    const overall = (pick.round - 1) * teams + slot
    return at(`${pick.season} ${Math.ceil(overall / 12)}.${String(((overall - 1) % 12) + 1).padStart(2, '0')}`)
  }
  const round = `${pick.season} ${pick.round}`
  const found = (where.slot && exact(where.slot)) || (where.tier && at(`${round} ${where.tier}`)) || at(round) || exact(Math.ceil(teams / 2))
  if (found) return found
  // Further off than the values go: priced as the last year they do cover.
  const years = Object.keys(snap.picks).filter((k) => k.endsWith(` ${pick.round}`)).map((k) => Number(k.slice(0, 4)))
  const last = Math.max(...years)
  return Number(pick.season) > last ? (at(`${last} ${pick.round}`) ?? 0) : 0
}

/** Where each team's own pick should fall next year, from how it's done: null too early in the season to say. */
export function pickTiers(teams: Pick<Team, 'rosterId' | 'record'>[]): (rosterId: number) => Tier | undefined {
  const played = Math.max(0, ...teams.map((t) => t.record.wins + t.record.losses + t.record.ties))
  if (played < 6) return () => undefined
  const worstFirst = [...teams].sort((a, b) => a.record.wins + a.record.ties / 2 - (b.record.wins + b.record.ties / 2) || a.record.pf - b.record.pf).map((t) => t.rosterId)
  return (id) => {
    const i = worstFirst.indexOf(id)
    return i < 0 ? undefined : i < teams.length / 3 ? 'early' : i < (2 * teams.length) / 3 ? 'mid' : 'late'
  }
}

export interface DynastyCtx {
  /** Market value the week of `at`: 0 for someone nobody rates, null when there are no values for that week. */
  then: (id: string, at: number) => number | null
  now: (id: string) => number
  /** The player a pick became, once it's been used, and when. */
  became: (pick: PickRef) => { id: string; at: number } | null
  /** Every trade since, and every other move that let a player go. */
  trades: RawTrade[]
  drops: RawTrade[]
}

const when = (t: RawTrade) => t.status_updated || t.created
/** Who sent the player this trade gave to `to`. */
const senderOf = (t: RawTrade, id: string, to: number) => t.drops?.[id] ?? (t.roster_ids.length === 2 ? t.roster_ids.find((r) => r !== to) : undefined)

/** When `owner` let a player go after `since`, and how. */
function letGo(id: string, owner: number, since: number, ctx: DynastyCtx, not: string): { at: number; dropped: boolean } | null {
  const sold = ctx.trades.find((t) => t.transaction_id !== not && when(t) > since && t.adds?.[id] !== undefined && senderOf(t, id, t.adds[id]) === owner)
  const cut = ctx.drops.find((t) => when(t) > since && t.type !== 'trade' && t.drops?.[id] === owner)
  if (sold && (!cut || when(sold) < when(cut))) return { at: when(sold), dropped: false }
  return cut ? { at: when(cut), dropped: true } : null
}

/** One thing that changed hands, on the day and as it stands. Null when that day has no values. */
function gradeAsset(asset: string, owner: number, trade: RawTrade, ctx: DynastyCtx): TradedPlayer | null {
  const at = when(trade)
  const pick = readPickId(asset)
  const thenValue = ctx.then(asset, at)
  if (thenValue === null) return null
  let id = asset
  let since = at
  let gone: { at: number; dropped: boolean } | null = null
  if (pick) {
    const sold = ctx.trades.find(
      (t) => t.transaction_id !== trade.transaction_id && when(t) > at && t.draft_picks?.some((p) => pickId({ ...p, from: p.roster_id }) === asset && p.previous_owner_id === owner),
    )
    const used = ctx.became(pick)
    if (sold && (!used || when(sold) < used.at)) gone = { at: when(sold), dropped: false }
    else if (used) {
      id = used.id
      since = used.at
    }
  }
  if (!readPickId(id)) gone = letGo(id, owner, since, ctx, trade.transaction_id)
  const left = gone && !gone.dropped ? ctx.then(id, gone.at) : null
  const nowValue = gone ? (gone.dropped ? 0 : (left ?? thenValue)) : ctx.now(id)
  return {
    id, thenValue, nowValue,
    thenRate: 0, scored: 0, games: 0, banked: 0, ahead: 0, missed: 0, injuryLoss: 0,
    flip: gone && !gone.dropped ? { week: 0, value: nowValue, at: gone.at } : null,
    dropped: gone?.dropped ? gone.at : null,
    ...(pick && { pick }),
  }
}

/** The trades must be oldest first. `points`: the same deal graded on this season's points, for what each player has scored since. */
export function gradeDynastyTrade(trade: RawTrade, ctx: DynastyCtx, points?: TradeEval): TradeEval {
  const moved = [
    ...Object.entries(trade.adds ?? {}).map(([id, to]) => ({ id, to, from: senderOf(trade, id, to) })),
    ...(trade.draft_picks ?? []).map((p) => ({ id: pickId({ ...p, from: p.roster_id }), to: p.owner_id, from: p.previous_owner_id as number | undefined })),
  ].map((m) => ({ ...m, line: gradeAsset(m.id, m.to, trade, ctx) }))
  const scored = new Map(points?.sides.flatMap((s) => s.gets.map((g) => [g.id, g])) ?? [])
  const sum = (list: typeof moved, key: 'thenValue' | 'nowValue') => list.reduce((s, m) => s + (m.line?.[key] ?? 0), 0)

  const sides: TradeSide[] = trade.roster_ids.map((rosterId) => {
    const got = moved.filter((m) => m.to === rosterId)
    const gave = moved.filter((m) => m.to !== rosterId && m.from === rosterId)
    const faab = (trade.waiver_budget ?? []).reduce((s, f) => s + (f.receiver === rosterId ? f.amount : 0) - (f.sender === rosterId ? f.amount : 0), 0)
    return {
      rosterId,
      result: 'even',
      resultThen: 'even',
      gets: got
        .flatMap((m) => (m.line ? [{ ...m.line, scored: scored.get(m.id)?.scored ?? 0, games: scored.get(m.id)?.games ?? 0 }] : []))
        .sort((a, b) => b.nowValue - a.nowValue || b.thenValue - a.thenValue),
      faab,
      faabValue: 0,
      picks: [],
      thenNet: sum(got, 'thenValue') - sum(gave, 'thenValue'),
      nowNet: sum(got, 'nowValue') - sum(gave, 'nowValue'),
      haulMove: sum(got, 'nowValue') - sum(got, 'thenValue'),
      injury: 0,
      curve: [],
    }
  })
  // The gap that matters grows with the deal: 300 is a lot between two bench players and nothing between two stars.
  const size = Math.max(...trade.roster_ids.flatMap((r) => (['thenValue', 'nowValue'] as const).map((k) => sum(moved.filter((m) => m.to === r), k))))
  const paidInFaab = sides.some((s) => s.faab > 0 && !s.gets.length)
  return judge(
    { id: trade.transaction_id, when: when(trade), week: 0, weeks: [], sides, ungraded: moved.some((m) => !m.line) ? 'picks' : paidInFaab ? 'faab' : null },
    { even: Math.max(150, size * 0.08), lopsided: Math.max(800, size * 0.3), haul: Math.max(300, size * 0.1) },
  )
}

export interface DynastyTrades {
  trades: TradeEval[]
  reversed: number
  /** The day today's values are from. */
  day: string
}

/** This season's trades, or every one since the league began, graded on market value. */
export async function gradeDynasty(league: League, teams: Team[], everySeason: boolean, points: TradeEval[], onShare: (share: number) => void = () => undefined): Promise<DynastyTrades> {
  const seasons = [league]
  while (everySeason && seasons.length < 12) {
    const before = seasons[seasons.length - 1].previous_league_id
    if (!before || before === '0') break
    seasons.push(await getLeague(before))
  }
  const loaded = await Promise.all(
    seasons.map(async (l) => {
      const [all, moves, drops, drafts] = await Promise.all([getTrades(l.league_id), getCommissionerMoves(l.league_id), getRosterDrops(l.league_id), getDrafts(l.league_id)])
      return { ...splitReversed(all, moves), drops, drafts }
    }),
  )
  const byDate = (a: RawTrade, b: RawTrade) => when(a) - when(b)
  const trades = loaded.flatMap((x) => x.kept).sort(byDate)
  const days = [...new Set(trades.map((t) => valueDay(when(t))))]
  // Reading the seasons is about a fifth of it; the rest is a price list for each week with a trade.
  onShare(0.2)
  let priced = 0
  const [today, ...past] = await Promise.all([
    getValues(),
    ...days.map((d) =>
      getValues(d)
        .catch(() => null)
        .finally(() => onShare(0.2 + (0.78 * ++priced) / days.length)),
    ),
  ])
  const onDay = new Map(days.map((d, i) => [d, past[i]]))

  const qb = startsTwoQbs(league.roster_positions) ? 1 : 0
  const size = teams.length
  const drafts = new Map<string, RookieDraft>(loaded.flatMap((x) => x.drafts).map((d) => [d.season, d]))
  const tier = pickTiers(teams)
  const value = (snap: DynastySnapshot, id: string, at: number | null) => {
    const pick = readPickId(id)
    if (!pick) return snap.players[id]?.[qb] ?? 0
    // The order is settled once the season before it is over. Before that nobody knew where it would fall.
    const slot = at === null || new Date(at).getUTCFullYear() >= Number(pick.season) ? drafts.get(pick.season)?.slotOf.get(pick.from) : undefined
    const next = at === null && Number(pick.season) === Number(league.season) + 1
    return pickValue(snap, qb, pick, size, { slot, tier: next ? tier(pick.from) : undefined })
  }
  const ctx: DynastyCtx = {
    then: (id, at) => {
      const snap = onDay.get(valueDay(at))
      // The first draft fills whole rosters: its picks are nothing like rookie picks, and have no price.
      const pick = readPickId(id)
      return !snap || (pick && drafts.get(pick.season)?.startup) ? null : value(snap, id, at)
    },
    now: (id) => value(today, id, null),
    became: (pick) => {
      const d = drafts.get(pick.season)
      const id = d?.playerAt(pick.round, pick.from)
      return d && id ? { id, at: d.at } : null
    },
    trades,
    drops: loaded.flatMap((x) => x.drops).sort(byDate),
  }
  const byId = new Map(points.map((t) => [t.id, t]))
  return {
    trades: trades.map((t) => gradeDynastyTrade(t, ctx, byId.get(t.transaction_id))).reverse(),
    reversed: loaded.reduce((s, x) => s + x.reversed.length, 0),
    day: today.day,
  }
}

/** What a player counts for beyond this season, in the points a cut is judged on: a stash worth 2,000 isn't dropped for five points. */
export const keepWorth = (snap: DynastySnapshot, slots: string[]) => {
  const qb = startsTwoQbs(slots) ? 1 : 0
  return (id: string) => (snap.players[id]?.[qb] ?? 0) / VALUE_PER_POINT
}

/** Every pick still to be used, by who holds it now: this year's until its draft is over, and the next three years'. */
export function picksHeld(
  league: Pick<League, 'season' | 'status' | 'settings'>,
  teams: Pick<Team, 'rosterId'>[],
  traded: { season: string; round: number; roster_id: number; owner_id: number }[],
  drafts: Pick<RookieDraft, 'season' | 'startup' | 'playerAt'>[],
): Map<number, PickRef[]> {
  const year = Number(league.season)
  const draft = drafts.find((d) => d.season === league.season)
  const used = teams.some((t) => draft?.playerAt(1, t.rosterId))
  const toCome = (league.status === 'pre_draft' || league.status === 'drafting') && !used && !draft?.startup
  const rounds = Number(league.settings.draft_rounds)
  const owner = new Map(traded.map((p) => [pickId({ ...p, from: p.roster_id }), p.owner_id]))
  const held = new Map<number, PickRef[]>(teams.map((t) => [t.rosterId, []]))
  for (const y of toCome ? [year, year + 1, year + 2] : [year + 1, year + 2, year + 3])
    for (let round = 1; round <= (rounds > 0 && rounds <= 10 ? rounds : 4); round++)
      for (const { rosterId: from } of teams) {
        const pick = { season: String(y), round, from }
        held.get(owner.get(pickId(pick)) ?? from)?.push(pick)
      }
  return held
}

/** A dynasty league as it's worth for the years ahead. */
export interface LongTerm {
  /** The day the values are from. */
  day: string
  /** What a player or a pick (`pickId`) is worth. */
  worth: (id: string) => number
  /** Where a player stands among everyone, and at his position; null for someone nobody rates. */
  rank: (id: string) => { overall: number; pos: number } | null
  /** Everyone with a value, best first. */
  players: string[]
  /** Roster id -> the picks it holds, best first. */
  picks: Map<number, string[]>
  snap: DynastySnapshot
}

export async function loadLongTerm(league: League, teams: Team[], posOf: (id: string) => string): Promise<LongTerm> {
  const [snap, traded, list] = await Promise.all([getValues(), getTradedPicks(league.league_id), getDrafts(league.league_id)])
  const qb = startsTwoQbs(league.roster_positions) ? 1 : 0
  const drafts = new Map(list.map((d) => [d.season, d]))
  const tier = pickTiers(teams)
  const worth = (id: string) => {
    const pick = readPickId(id)
    if (!pick) return snap.players[id]?.[qb] ?? 0
    const next = Number(pick.season) === Number(league.season) + 1
    return pickValue(snap, qb, pick, teams.length, { slot: drafts.get(pick.season)?.slotOf.get(pick.from), tier: next ? tier(pick.from) : undefined })
  }
  const players = Object.keys(snap.players).filter((id) => worth(id) > 0).sort((a, b) => worth(b) - worth(a))
  const ranks = new Map<string, { overall: number; pos: number }>()
  const seen = new Map<string, number>()
  players.forEach((id, i) => {
    const n = (seen.get(posOf(id)) ?? 0) + 1
    seen.set(posOf(id), n)
    ranks.set(id, { overall: i + 1, pos: n })
  })
  const held = picksHeld(league, teams, traded, list)
  const picks = new Map([...held].map(([id, ps]) => [id, ps.map(pickId).sort((a, b) => worth(b) - worth(a))]))
  return { day: snap.day, worth, rank: (id) => ranks.get(id) ?? null, players, picks, snap }
}

/** Two sides of a trade by what they're worth for the years ahead. The gap that matters grows with the deal, as in Trade history. */
export function longTermDeal(send: string[], receive: string[], worth: (id: string) => number) {
  const sum = (ids: string[]) => ids.reduce((s, id) => s + worth(id), 0)
  const [out, back] = [sum(send), sum(receive)]
  const net = back - out
  const size = Math.max(out, back)
  return { out, back, net, even: Math.abs(net) < Math.max(150, size * 0.08), lopsided: Math.abs(net) >= Math.max(800, size * 0.3) }
}
