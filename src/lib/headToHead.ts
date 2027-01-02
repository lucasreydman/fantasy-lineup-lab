// Players side by side: who's ahead, by how much, and what the gap is made of.
//
// Nothing is worked out twice. A player's points, his steps, his rank and his value are the ones My team, Player
// rankings and his card show; this lines them up and takes the differences, in tenths as they're shown, so every
// breakdown adds up to the gap on screen. This week and the rest of the season are two questions, never one score.

import { tagOf } from './flags'
import { cardSteps } from './cardSteps'
import type { Detail } from './lazer'
import { lineupAt, type Lineup } from './lineup'
import { statRows } from './lines'
import { tossUp } from './moves'
import { percentOf } from './percent'
import { practiceDays } from './playOdds'
import type { PlayerRank } from './playerRanks'
import { calibrated, hashSeed, mulberry32, scoreSd } from './power'
import { weekLock, withNews, weekNumbers, type PlayerLive } from './scoring'
import type { SharedTeam } from './trade'
import type { Player, Team } from './types'
import type { LeagueBoard } from './useProjections'
import { weatherTitle } from './weather'
import { rateWeather } from '../../shared/weather'

const tenths = (x: number) => Math.round(Number(x.toFixed(1)) * 10)
const r2 = (x: number) => Math.round(x * 100) / 100
const one = (x: number) => x.toFixed(1)
const plus = (t: number) => `${t > 0 ? '+' : t < 0 ? '−' : ''}${one(Math.abs(t) / 10)}`

/** A sentence with players in it. */
export type Say = (string | { id: string })[]

/** One line of what a number is made of, in tenths of a point. */
export interface Part { part: string; label: string; tenths: number; /** The number he starts from, whoever's it is. The steps after it are what each changed. */ first?: boolean }

export interface Head {
  id: string
  player: Player | undefined
  pos: string
  week: number
  /** `off`: his team plays, or may, but there's no number on him. */
  state: 'pre' | 'live' | 'final' | 'bye' | 'off'
  live: PlayerLive | null
  /** What he counts for this week: his projection, his pace during the game, his score after it. */
  points: number
  /** The big number beside his name on every page, and the small one under it. */
  main: number
  note: string
  /** LAZER's working, or on Sleeper's projections his stat line alone. */
  detail: Detail | null
  lab: boolean
  /** How LAZER got to his number. Adds up to `points`. */
  steps: Part[]
  /** What he's projected to do, in points. Adds up to `points`. */
  from: Part[]
  /** His chance to play, 0 to 1. */
  plays: number
  /** A book has lines on him. Null when nobody can say: another week, or Sleeper's projections. */
  priced: boolean | null
  rank: PlayerRank | undefined
}

export interface HeadCtx {
  /** The week to compare: this one, or the next once it's over. */
  week: number
  currentWeek: number
  players: Map<string, Player>
  board: Pick<LeagueBoard, 'projections' | 'scorer' | 'lab'>
  ranks: Map<string, PlayerRank>
  scoring: Record<string, number>
  /** In-game news, as My team counts it. */
  factors?: Record<string, number>
}

/** The same words for the same step whoever it's about: some steps carry a player's own odds in their label. */
const GENERIC: Record<string, string> = { team: 'Fitting the team’s total', alone: 'Held down if only LAZER likes him', game: 'Team’s expected score', hurt: 'Playing hurt', sits: 'Chance to play', played: 'The game itself' }
const label = (part: string, own: string, first = false) => (first && part === 'sleeper' ? 'Sleeper’s starting number' : (GENERIC[part] ?? own))

/** Two players' first steps are held against each other, also when one starts from LAZER's own number and the other from Sleeper's. */
export const START = 'start'
export const STARTS = 'Where each one starts'
export const rowOf = (x: Part) => (x.first ? START : x.part)
/** Whose number he starts from, in a word or two. */
const WHOSE: Record<string, string> = { own: 'LAZER’s own', sleeper: 'Sleeper’s', espn: 'ESPN’s', books: 'betting lines' }
export function startOf(h: Head): string | undefined {
  const x = h.steps.find((s) => s.first)
  return x && (WHOSE[x.part] ?? x.label)
}
/** Nobody has a price on him yet, and his number isn't from the books either. */
export const noLineYet = (h: Head) => h.priced === false && h.state === 'pre' && !h.steps.some((s) => s.part === 'books')

const BUCKETS: [part: string, label: string, test: RegExp][] = [
  ['rec', 'Catches', /^(rec|bonus_rec_(rb|wr|te))$/],
  ['rec_yd', 'Receiving yards', /^(rec_yd|bonus_rec_yd)/],
  ['rush', 'Rushing yards', /^(rush_yd|rush_att|bonus_rush_yd|bonus_rush_att)/],
  ['td', 'Touchdowns', /^((rush|rec)_td|bonus_(rush|rec)_td)/],
  ['pass', 'Passing yards', /^(pass_(yd|att|cmp|inc)|bonus_pass_(yd|cmp))/],
  ['pass_td', 'Passing touchdowns', /^(pass_td|bonus_pass_td)/],
  ['lost', 'Turnovers and sacks', /^(pass_int|pass_sack|fum)/],
  ['fg', 'Field goals', /^fg/],
  ['xp', 'Extra points', /^xp/],
  ['allow', 'Points and yards allowed', /^(pts_allow|yds_allow)/],
  ['take', 'Sacks and takeaways', /^(sack|int|ff|safe|tkl|qb_hit|idp)/],
]
const OTHER = ['other', 'Everything else'] as const

/** A stat line as points, by what they come from. `total`, in tenths, is what they have to add up to; the largest takes what rounding leaves. */
export function pointsFrom(stats: Record<string, number>, scoring: Record<string, number>, total: number, pos = ''): Part[] {
  const sum = new Map<string, number>()
  for (const k in scoring) {
    if (!stats[k]) continue
    // A defense recovers fumbles; everyone else loses them.
    const part = pos === 'DEF' && k.startsWith('fum') ? 'take' : (BUCKETS.find(([, , test]) => test.test(k))?.[0] ?? OTHER[0])
    sum.set(part, (sum.get(part) ?? 0) + stats[k] * scoring[k])
  }
  const out = [...BUCKETS.map(([part, name]) => [part, name] as const), OTHER].flatMap(([part, name]) => (sum.has(part) ? [{ part, label: name, tenths: tenths(sum.get(part)!) }] : []))
  if (!out.length) return []
  const big = out.reduce((a, b) => (Math.abs(b.tenths) > Math.abs(a.tenths) ? b : a))
  big.tenths += total - out.reduce((s, x) => s + x.tenths, 0)
  return out.filter((x) => x.tenths)
}

export function headOf(id: string, { week, currentWeek, players, board, ranks, scoring, factors }: HeadCtx): Head {
  const { scorer, lab } = board
  const player = players.get(id)
  const pos = player?.pos ?? '?'
  const now = week === scorer.liveWeek ? scorer.live(id) : null
  const live = now && withNews(now, factors?.[id] ?? 1)
  const points = live ? live.total : scorer.points(id, week)
  const detail = scorer.detail(id, week) ?? scorer.card?.(id, week) ?? null
  const playing = live && live.state !== 'pre' ? live : null
  const bye = board.projections.get(id)?.[week] === null
  const state = playing ? playing.state : bye ? 'bye' : points > 0 ? 'pre' : 'off'
  const shown = live ? weekNumbers(live.state, live) : { main: points, note: 'proj' }

  const all = tenths(points)
  const card = cardSteps(scorer.detail(id, week), playing)
  const steps: Part[] = card.steps.map((s, i) => ({ part: s.part, label: label(s.part, s.label, !i), tenths: tenths(s.points), ...(!i && { first: true }) }))
  const before = steps.length ? tenths(card.total) : 0
  const going = playing && !card.scoreOnly ? tenths(playing.before) : playing ? 0 : all
  // Playing hurt and the chance he sits are the same lines here as in the steps.
  const doubt = steps.filter((s) => s.part === 'hurt' || s.part === 'sits')
  const well = going - doubt.reduce((s, x) => s + x.tenths, 0)
  const from: Part[] = !detail?.stats || detail.healthy <= 0 || card.scoreOnly ? []
    : Math.abs(well - tenths(detail.healthy)) <= 2 ? [...pointsFrom(detail.stats, scoring, well, pos), ...doubt]
    : pointsFrom(detail.stats, scoring, tenths(detail.healthy), pos)
  const sits = going - from.reduce((s, x) => s + x.tenths, 0)
  if (from.length && sits) from.push({ part: 'sits', label: GENERIC.sits, tenths: sits })
  // Once he's playing, what the game itself has done to his number is a line like any other.
  if (playing) {
    if (all - before) steps.push({ part: 'played', label: GENERIC.played, tenths: all - before })
    const had = from.reduce((s, x) => s + x.tenths, 0)
    if (all - had) from.push({ part: 'played', label: GENERIC.played, tenths: all - had })
  }
  const later = week > currentWeek ? scorer.availability?.(id, week).plays : undefined
  const plays = playing ? 1 : (later ?? live?.plays ?? player?.week?.plays ?? (tagOf(player) && points <= 0 ? 0 : 1))
  return {
    id, player, pos, week, state, live, points, ...shown, detail, lab, steps, from, plays,
    priced: lab && week === currentWeek ? (scorer.priced?.(id, week) ?? null) : null,
    rank: ranks.get(id),
  }
}

// ── this week ───────────────────────────────────────────────────────────────

/** His number can still change hands: he hasn't kicked off, and there's something on him. */
const open = (h: Head) => h.state === 'pre'
const started = (h: Head) => h.state === 'live' || h.state === 'final'

/** Too close to call, by the rule every page uses. */
export const tooCloseTo = (a: Head, b: Head) => b.points > 0 && tossUp(r2(a.points - b.points), a.pos)

const list = (ids: string[], word = 'and'): Say => ids.flatMap((id, i): Say => [...(i ? [i === ids.length - 1 ? ` ${word} ` : ', '] : []), { id }])
/** The gap as the numbers on screen have it. */
export const gapOf = (a: Head, b: Head) => tenths(a.points) - tenths(b.points)
export const pts = (t: number) => `${one(Math.abs(t) / 10)} point${Math.abs(t) === 10 ? '' : 's'}`

export interface WeekRead {
  /** Most points first. */
  order: Head[]
  /** The ones at the top the projections can't tell apart, the first included. Empty when it isn't close. */
  close: string[]
  say: Say
  /** A line each for anyone who can't be chosen any more, or has no number. */
  also: Say[]
}

/** Who to start this week, in a sentence. */
export function weekRead(heads: Head[]): WeekRead {
  const order = [...heads].sort((a, b) => b.points - a.points || heads.indexOf(a) - heads.indexOf(b))
  const free = order.filter(open)
  const top = free[0]
  const near = top ? free.filter((h) => h === top || tooCloseTo(top, h)) : []
  const close = near.length > 1 ? near.map((h) => h.id) : []
  const also = order.flatMap((h): Say[] => {
    const him = { id: h.id }
    if (h.state === 'final') return [[him, ` has played. He scored ${one(h.main)}.`]]
    if (h.state === 'live') return [[him, ` is playing now: ${one(h.main)} so far, on pace for ${one(h.points)}.`]]
    if (h.state === 'bye') return [[him, ' is on a bye.']]
    if (h.state === 'off') return [[him, h.detail?.left ? `: ${h.detail.left}` : ` isn’t expected to play${tagOf(h.player) ? ` (${tagOf(h.player)})` : ''}, so he counts for nothing.`]]
    return []
  })
  const done = { order, close, also }
  if (heads.length === 1) return { ...done, say: top ? [{ id: top.id }, ` is projected for ${one(top.points)}.`] : (also[0] ?? []), also: [] }
  if (!top) {
    const on = order.filter(started)
    if (on.length < 2) return { ...done, say: [on.length ? 'Nobody else here is expected to score.' : 'Nobody here is expected to score.'] }
    const over = on.every((h) => h.state === 'final')
    const gap = gapOf(on[0], on[1])
    return { ...done, say: gap ? [{ id: on[0].id }, over ? ' scored the most: ' : ' is on pace for the most: ', `${pts(gap)} more than `, { id: on[1].id }, '.'] : [...list([on[0].id, on[1].id]), ' are level.'] }
  }
  if (free.length === 1) return { ...done, say: [{ id: top.id }, ` is the only one still to play. He’s projected for ${one(top.points)}.`] }
  if (close.length) {
    const gap = gapOf(top, near[near.length - 1])
    const rest = free.filter((h) => !near.includes(h))
    return {
      ...done,
      say: [
        ...list(close), gap ? ` are a coin flip: ${pts(gap)} apart, too close for projections to call.` : ' are a coin flip: the same projection.',
        ...(rest.length ? [' ', { id: rest[0].id }, ` is ${pts(gapOf(near[near.length - 1], rest[0]))} further back.`] : []),
      ],
    }
  }
  return { ...done, say: [{ id: top.id }, gapOf(top, free[1]) < 20 ? ' has a slight edge: ' : ' is ahead: ', `${pts(gapOf(top, free[1]))} more than `, { id: free[1].id }, '.'] }
}

// ── the rest of the season ──────────────────────────────────────────────────

/** Who's worth the most from here on, by the value Player rankings uses. Null when this week is all that's left. */
export function seasonRead(heads: Head[], weeks: number[]): { order: Head[]; say: Say; unranked: string[] } | null {
  if (weeks.length < 2) return null
  const order = heads.filter((h) => h.rank).sort((a, b) => a.rank!.rank - b.rank!.rank)
  const unranked = heads.filter((h) => !h.rank).map((h) => h.id)
  const [a, b] = order
  if (!a) return { order, unranked, say: ['Nobody here is projected for anything the rest of the way.'] }
  const gap = b ? tenths(a.rank!.value) - tenths(b.rank!.value) : 0
  const say: Say = !b
    ? [{ id: a.id }, ` is worth ${plus(tenths(a.rank!.value))} over a player you could easily replace him with.`]
    : a.rank!.tier !== null && a.rank!.tier === b.rank!.tier
      ? [...list([a.id, b.id]), ` are in the same tier, so there’s little between them${gap ? ` (${one(gap / 10)})` : ''}.`]
      : [{ id: a.id }, ' is worth the most: ', gap ? `${one(gap / 10)} more value than ` : 'just ahead of ', { id: b.id }, '.']
  return { order, unranked, say }
}

// ── why ─────────────────────────────────────────────────────────────────────

export interface Reason { part: string; label: string; /** In tenths: above zero it favors the first player. */ gap: number; a: number | null; b: number | null }

/** What the gap between two players is made of, biggest first. Adds up to `gapOf(a, b)`. */
export function reasons(a: Head, b: Head, of: 'steps' | 'from'): Reason[] {
  const parts = new Map<string, Reason>()
  for (const [side, h] of [['a', a], ['b', b]] as const)
    for (const x of h[of]) {
      const key = rowOf(x)
      const r = parts.get(key) ?? { part: key, label: x.label, gap: 0, a: null, b: null }
      if (r.label !== x.label && key === START) r.label = STARTS
      r[side] = (r[side] ?? 0) + x.tenths
      r.gap = (r.a ?? 0) - (r.b ?? 0)
      parts.set(key, r)
    }
  return [...parts.values()].filter((r) => r.gap).sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap))
}

/** Both have something to take apart. Someone on a bye or ruled out has nothing but the zero. */
export const comparable = (a: Head, b: Head, of: 'steps' | 'from') => a[of].length > 0 && b[of].length > 0

/** What a step changed. The number he starts from isn't a change. */
const sumOf = (h: Head, part: string) => h.steps.find((x) => x.part === part && !x.first)?.tenths ?? 0
const RECEIVES = new Set(['RB', 'WR', 'TE'])
/** The part of his stat line that can be held against another position's. */
const has = (h: Head, key: string) => (h.detail?.stats ? statRows(h.detail, h.pos).find((r) => r.key === key)?.proj : undefined)

/** What speaks for each of two players, in facts: for a choice the totals can't make. At most five each, what moves the points most first. */
export function leans(a: Head, b: Head, scoring: Record<string, number>): { a: string[]; b: string[] } {
  const found: { to: 'a' | 'b'; text: string; worth: number }[] = []
  /** `x` and `y` are theirs, as shown. Above zero speaks for the first. */
  const add = (gap: number, least: number, worth: number, text: (mine: 'a' | 'b') => string) => {
    if (Math.abs(gap) < least - 1e-9) return
    const to = gap > 0 ? 'a' : 'b'
    found.push({ to, text: text(to), worth: Math.abs(worth) })
  }
  const pair = (x: number, y: number, show: (n: number) => string) => (to: 'a' | 'b') => `${show(to === 'a' ? x : y)} to ${show(to === 'a' ? y : x)}`
  const stat = (key: string, name: string, least: number, per: number, show: (n: number) => string = one) => {
    const [x, y] = [has(a, key), has(b, key)]
    if (x === undefined || y === undefined) return
    const both = pair(x, y, show)
    add(x - y, least, (x - y) * per, (to) => `${name} (${both(to)})`)
  }
  const whole = (n: number) => String(Math.round(n))
  if (RECEIVES.has(a.pos) && RECEIVES.has(b.pos)) {
    stat('rec', 'more catches', 0.5, scoring.rec ?? 0)
    // Some leagues pay a position more for each catch: the same line is then worth more.
    const pays = (h: Head) => (scoring.rec ?? 0) + (scoring[`bonus_rec_${h.pos.toLowerCase()}`] ?? 0)
    const caught = Math.min(has(a, 'rec') ?? 0, has(b, 'rec') ?? 0)
    add(pays(a) - pays(b), 0.1, (pays(a) - pays(b)) * caught, (to) => `each catch counts for more at his position here (${pair(pays(a), pays(b), (n) => String(r2(n)))(to).replace(' to ', ' points to ')})`)
    const yards = (h: Head) => (h.detail?.stats?.rush_yd ?? 0) + (h.detail?.stats?.rec_yd ?? 0)
    if (a.detail?.stats && b.detail?.stats) {
      const both = pair(yards(a), yards(b), whole)
      add(yards(a) - yards(b), 6, (yards(a) - yards(b)) * (scoring.rec_yd ?? 0.1), (to) => `more yards (${both(to)})`)
    }
    stat('atd', 'better chance of a touchdown', 0.05, 7, percentOf)
  } else if (a.pos === b.pos) {
    stat('pass_yd', 'more passing yards', 12, scoring.pass_yd ?? 0.04, whole)
    stat('pass_td', 'more passing touchdowns', 0.15, scoring.pass_td ?? 4)
    stat('rush_yd', 'more rushing yards', 6, scoring.rush_yd ?? 0.1, whole)
    stat('fgm', 'more field goals', 0.15, 3.5)
    stat('xpm', 'more extra points', 0.3, 1)
    stat('sack', 'more sacks', 0.3, scoring.sack ?? 1)
  }
  add(Math.round(a.plays * 100) - Math.round(b.plays * 100), 3, (a.plays - b.plays) * 10, (to) => `surer to play (${pair(a.plays, b.plays, percentOf)(to)})`)
  const [ga, gb] = [a.detail?.market?.game, b.detail?.market?.game]
  // For a defense it's the other team's that counts, and low is good.
  if (ga && gb && (a.pos === 'DEF') === (b.pos === 'DEF')) {
    const d = a.pos === 'DEF'
    const [x, y] = d ? [ga.oppImplied, gb.oppImplied] : [ga.implied, gb.implied]
    if (x != null && y != null) add(d ? y - x : x - y, 1.5, (x - y) * 0.3, (to) => `${d ? 'opponent expected to score less' : 'team expected to score more'} (${pair(x, y, (n) => String(n))(to)})`)
  }
  const [fa, fb] = [a, b].map((h) => h.steps.find((x) => x.first))
  const step = (part: string, name: string, least: number) => {
    // For someone who starts from it, it isn't a change to hold against the other's.
    if (fa?.part === part || fb?.part === part) return
    const [x, y] = [sumOf(a, part), sumOf(b, part)]
    add(x - y, least, (x - y) / 10, (to) => `${name} (${!x || !y ? `${plus(x || y)}${(to === 'a') === !!x ? '' : ' for the other one'}` : pair(x, y, plus)(to)})`)
  }
  const both = (part: string) => fa?.part === part && fb?.part === part
  if (fa?.tenths && fb?.tenths && (both('sleeper') || both('own')))
    add(fa.tenths - fb.tenths, 5, (fa.tenths - fb.tenths) / 10, (to) => `${both('own') ? 'LAZER’s own number on him is higher' : 'Sleeper starts him higher'} (${pair(fa.tenths, fb.tenths, (n) => one(n / 10))(to)})`)
  // Only next to Sleeper's own number is a step what someone thinks compared with Sleeper.
  step('espn', both('sleeper') ? 'ESPN likes him better than Sleeper does' : 'ESPN’s view does more for him', 5)
  step('weather', 'loses less to the weather', 2)
  if (a.priced && b.priced) step('books', both('sleeper') ? 'betting lines like him better than Sleeper does' : 'betting lines do more for him', 4)
  const top = (to: 'a' | 'b') => found.filter((f) => f.to === to).sort((p, q) => q.worth - p.worth).slice(0, 5).map((f) => f.text)
  return { a: top('a'), b: top('b') }
}

// ── how sure ────────────────────────────────────────────────────────────────

/** What he's expected to end on and how far off that lands, by the spreads measured for each position (power.ts). Null with nothing left to play. */
function spreadOf(h: Head): { at: number; sd: number; plays: number } | null {
  if (h.state === 'live' && h.live) return { at: h.points, sd: scoreSd(h.live.proj, h.pos) * Math.sqrt(h.live.game.left), plays: 1 }
  if (h.state !== 'pre') return null
  const full = h.detail && h.detail.ifPlays > 0 ? h.detail.ifPlays : h.points
  return { at: calibrated(full, h.pos), sd: scoreSd(full, h.pos), plays: h.lab ? Math.min(1, h.points / full) : 1 }
}

/** Where he lands about two weeks in three, if he plays. Null once there's nothing left to guess. */
export function rangeOf(h: Head): { low: number; high: number; sd: number } | null {
  const s = spreadOf(h)
  return s && s.sd > 0 ? { low: Math.max(h.live?.state === 'live' ? h.live.actual : 0, Math.round(s.at - s.sd)), high: Math.round(s.at + s.sd), sd: s.sd } : null
}

const DRAWS = 20_000
/**
 * The chance each one scores the most, as whole percents that add up to 100, by playing it out on the measured spreads and
 * everyone's chance to play. Null with a kicker in it: gaps between kickers hold up less often than their spread says, so a
 * percentage would promise too much.
 */
export function topChance(heads: Head[]): number[] | null {
  if (heads.length < 2 || heads.some((h) => h.pos === 'K') || !heads.some((h) => h.points > 0) || !heads.some((h) => h.state === 'pre' || h.state === 'live')) return null
  const rand = mulberry32(hashSeed(heads.map((h) => h.id).sort().join()))
  // In the order of their ids, so the answer doesn't depend on who was picked first.
  const line = heads.map((h, i) => ({ i, id: h.id, s: spreadOf(h), fixed: h.state === 'final' ? h.points : null })).sort((a, b) => a.id.localeCompare(b.id))
  const won = heads.map(() => 0)
  for (let n = 0; n < DRAWS; n++) {
    let best = -Infinity
    let at: number[] = []
    for (const { i, s, fixed } of line) {
      let x = fixed ?? -Infinity
      if (s) {
        const normal = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())
        if (rand() < s.plays) x = s.at + s.sd * normal
      }
      if (x > best) [best, at] = [x, [i]]
      else if (x === best && x > -Infinity) at.push(i)
    }
    for (const i of at) won[i] += 1 / at.length
  }
  const sum = won.reduce((a, b) => a + b, 0)
  const exact = won.map((w) => (100 * w) / sum)
  const out = exact.map(Math.floor)
  const order = exact.map((x, i) => ({ i, rest: x - out[i] })).sort((a, b) => b.rest - a.rest)
  for (let k = 0, short = 100 - out.reduce((a, b) => a + b, 0); k < short; k++) out[order[k].i]++
  return out
}

// ── what could still change it ──────────────────────────────────────────────

/** What isn't settled yet about a player who hasn't kicked off, from what we have. */
export function stillOpen(h: Head): string[] {
  if (h.state === 'final' || h.state === 'live' || h.state === 'bye') return []
  const w = h.player?.week
  const out: string[] = []
  const lines = Object.keys(h.detail?.market?.props ?? {})
  if (w?.newer) out.push(`His tag on Sleeper (${w.status}) is newer than these numbers.`)
  else if (w?.carried) out.push(`He was out last game and nobody has said about this one yet. He counts at ${percentOf(h.plays)} to play.`)
  else if (h.plays > 0 && h.plays < 0.995) out.push(`He’s ${(tagOf(h.player) ?? 'in doubt').toLowerCase()}, ${percentOf(h.plays)} to play. Who’s out is named 90 minutes before kickoff.`)
  const ahead = practiceDays(h.player).filter((d) => d.mark === 'ahead').map((d) => d.day)
  if (ahead.length && h.plays > 0) out.push(`Practice still to come: ${ahead.join(', ')}.`)
  if (h.state === 'off') return out
  if (h.detail?.steps.some((s) => s.part === 'covering')) out.push('Part of his number is for the starter ahead of him possibly being out.')
  if (h.priced === false && h.pos !== 'DEF') out.push(lines.length ? `Only ${lines.join() === 'atd' ? 'a touchdown line' : 'a few betting lines'} on him so far. The rest could move his number.` : 'No betting line on him yet. One could move his number.')
  const sky = h.detail?.market?.weather
  const r = sky && rateWeather(sky)
  if (sky && !sky.roof && !r) out.push('No forecast for his game yet.')
  else if (sky && r?.level) out.push(`${weatherTitle(sky)} in the forecast, which can still change.`)
  return out
}

// ── your team ───────────────────────────────────────────────────────────────

export interface SeatCtx {
  team: SharedTeam
  board: Pick<LeagueBoard, 'scorer'>
  slots: string[]
  positionsOf: (id: string) => string[]
  week: number
  currentWeek: number
}

export interface Seat {
  /** He's on your roster. */
  mine: boolean
  /** The slot he starts in, in the best lineup; null when he sits. */
  slot: string | null
  /** Who it's between: the one who'd start without him, or the one he'd push out. */
  over: string | null
  /** What he's worth to this lineup: points lost without him, or (below zero) lost by starting him anyway. Null when he can't be started. */
  adds: number | null
  /** His game has kicked off: he is where he is. */
  locked: boolean
}

/** My team's best lineup for the week compared. This week's is My team's own; a later one is the same solver on its roster. */
export function bestLineup({ team, board, slots, positionsOf, week, currentWeek }: SeatCtx): Lineup {
  if (week === currentWeek) return { slots: team.lineup, bench: [], total: team.total }
  return lineupAt(team.next, week, { slots, points: board.scorer.points, positionsOf, lock: null })
}

/** Where a player fits in your best lineup this week, yours already or not. */
export function seatOf(id: string, ctx: SeatCtx): Seat {
  const { team, board, slots, positionsOf, week, currentWeek } = ctx
  const { points } = board.scorer
  const roster = week === currentWeek ? team.roster : team.next
  const lock = week === currentWeek && !team.noGame ? weekLock(board.scorer, { starters: team.set } as Team, team.bestBall) : null
  const solve = (ids: string[], pts = points) => lineupAt(ids, week, { slots, points: pts, positionsOf, lock })
  const best = bestLineup(ctx)
  /** What one is worth over another, as the numbers on screen have it when it's one straight for the other. */
  const over = (gain: number, a: string, b: string | null) => {
    const shown = (tenths(points(a, week)) - (b ? tenths(points(b, week)) : 0)) / 10
    return Math.abs(shown - gain) < 0.11 ? shown : r2(gain)
  }
  const inIt = (lu: Lineup) => new Set(lu.slots.flatMap((s) => (s.playerId ? [s.playerId] : [])))
  const now = inIt(best)
  const mine = roster.includes(id) || now.has(id)
  const locked = week === currentWeek && !team.bestBall && (board.scorer.live(id)?.state ?? 'pre') !== 'pre'
  const slot = best.slots.find((s) => s.playerId === id)?.slot ?? null
  if (slot) {
    const without = solve(roster.filter((x) => x !== id))
    const next = [...inIt(without)].find((x) => !now.has(x)) ?? null
    return { mine, slot, over: locked ? null : next, adds: locked ? null : over(best.total - without.total, id, next), locked }
  }
  if (locked || points(id, week) <= 0) return { mine, slot: null, over: null, adds: null, locked }
  const ids = mine ? roster : [...roster, id]
  const free = solve(ids)
  const there = free.slots.find((s) => s.playerId === id)
  // He sits even so: put him in whatever it costs, to see who'd make way.
  const lu = there ? free : solve(ids, (x, w) => points(x, w) + (x === id ? 1e5 : 0))
  const at = there ?? lu.slots.find((s) => s.playerId === id)
  if (!at) return { mine, slot: null, over: null, adds: null, locked }
  const starts = inIt(lu)
  const total = lu.slots.reduce((s, x) => s + (x.playerId ? points(x.playerId, week) : 0), 0)
  const out = [...now].find((x) => !starts.has(x)) ?? null
  return { mine, slot: there ? at.slot : null, over: out, adds: over(total - best.total, id, out), locked }
}

/**
 * Why `seat` names someone other than the player My team's list has him start over. The list starts from the lineup set in
 * Sleeper; the seat is his place in the best one. Null when they name the same player, or it can't be said in one line.
 */
export function otherThanList(id: string, seat: Seat, ctx: SeatCtx): Say | null {
  const listed = ctx.week === ctx.currentWeek ? ctx.team.swaps.find((s) => s.in === id)?.out : null
  const { over } = seat
  if (!listed || !over || listed === over) return null
  const starts = new Set(bestLineup(ctx).slots.map((s) => s.playerId))
  const by = tenths(ctx.board.scorer.points(over, ctx.week)) - tenths(ctx.board.scorer.points(listed, ctx.week))
  if (starts.has(listed) || by < 0) return null
  const margin = by ? `, by ${one(by / 10)}` : ', though they’re level'
  return starts.has(over) ? ['Your best lineup already has ', { id: over }, ' in over ', { id: listed }, `${margin}.`] : [{ id: over }, ' is next in line ahead of ', { id: listed }, `${margin}.`]
}

export interface Advice {
  key: string
  kind: 'start' | 'toss' | 'plan' | 'add'
  say: Say
  /** Who it's about that isn't being compared. */
  missing: string[]
  /** The two it comes down to, when both are here. */
  pair: [string, string] | null
}

/** What My team says about these players. `gap`: the gap the page shows between two of them, in tenths: said once, not again a rounding apart. */
export function adviceOn(ids: string[], team: SharedTeam, pickups: { id: string; net: number; drops: string[] }[], unit: string, gap: (a: string, b: string) => number): Advice[] {
  const said = (a: string, b: string | null, gain: number) => !!both(a, b) && Math.abs(gap(a, b!) - gain) <= 1
  const on = (id: string | null | undefined) => !!id && ids.includes(id)
  const not = (...who: (string | null | undefined)[]) => [...new Set(who.filter((x): x is string => !!x && !on(x)))]
  const both = (a: string, b: string | null | undefined): [string, string] | null => (on(a) && on(b) ? [a, b!] : null)
  const out: Advice[] = []
  for (const s of team.swaps) {
    if (!on(s.in) && !on(s.out)) continue
    // Told with the pickup, below.
    if (on(s.in) && pickups.some((x) => x.id === s.in)) continue
    const gain = tenths(s.gain)
    if (s.close && s.out) out.push({ key: `t${s.in}`, kind: 'toss', say: ['My team calls ', { id: s.in }, ' or ', { id: s.out }, ` a toss-up${said(s.in, s.out, gain) ? '' : ` (${gain ? pts(gain) : 'nothing'} between them)`}.`], missing: not(s.in, s.out), pair: both(s.in, s.out) })
    else if (!s.close)
      out.push({
        key: `s${s.in}`, kind: 'start', missing: not(s.in, s.out), pair: both(s.in, s.out),
        say: [team.roster.includes(s.in) ? 'My team starts ' : team.claim === s.in ? 'If you get him, My team starts ' : 'Once added, My team starts ', { id: s.in }, ...(s.out ? [' over ', { id: s.out }, ', who’s in your Sleeper lineup now'] : [' in an empty spot']), `${said(s.in, s.out, gain) ? '' : ` (${plus(gain)} this week)`}${s.tossUp ? '. It’s close to a coin flip' : ''}.`],
      })
  }
  for (const p of team.plans)
    if (on(p.id) || on(p.backup))
      out.push({ key: `p${p.id}`, kind: 'plan', say: ['My team starts ', { id: p.id }, ', with ', { id: p.backup }, ` ready if he’s out. He’s ${percentOf(p.odds)} to play, and the backup plays later.`], missing: not(p.id, p.backup), pair: both(p.id, p.backup) })
  for (const x of pickups) {
    if (!on(x.id)) continue
    const swap = team.swaps.find((s) => s.in === x.id && !s.close)
    const over = swap ? swap.out : (team.over[x.id] ?? null)
    out.push({
      key: `a${x.id}`, kind: 'add', missing: not(over), pair: both(x.id, over) ?? both(x.id, x.drops[0]),
      say: [
        'My team suggests adding ', { id: x.id }, ...(x.drops.length ? [' and dropping ', ...list(x.drops)] : []), ...(over && Math.abs(gap(x.id, over) - tenths(x.net)) <= 1 ? [] : [`: ${plus(tenths(x.net))} ${unit}`]),
        ...(swap ? [team.claim === x.id ? '. If you get him, he starts ' : '. Once added, he starts ', ...(over ? ['over ', { id: over }, ', who’s in your Sleeper lineup now'] : ['in an empty spot'])]
          : over ? ['. In your best lineup he’d start over ', { id: over }] : []), '.',
      ],
    })
  }
  return out
}

/** The scorer's own word on who's compared, for whoever needs several. */
export const headsOf = (ids: string[], ctx: HeadCtx) => ids.map((id) => headOf(id, ctx))
