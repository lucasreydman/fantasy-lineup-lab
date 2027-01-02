// Lineup Lab's projections are LAZER's (shared/lazer/README.md). Here its stat lines are scored with the league's
// settings and put in the shape the tabs use. No number is adjusted: what LAZER says is what's shown.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { pointsOf, score, viewOf, type Game, type LaterPlayer, type LeftOut, type Manifest, type Quote, type RosFile, type View, type WeekFile, type WeekPlayer } from '../../shared/lazer/lazer'
import type { LazerFeed } from '../../shared/lazerFeed'
import type { PropLine, PropMarket } from '../../shared/market'
import type { GameWeather } from '../../shared/weather'
import { outIsOld } from '../../shared/whoPlays'
import { SITTING } from './availability'
import { getJson } from './market'
import { impliedOf, marketOf, type PlayerMarket, type Props, type TeamGame } from './odds'
import { percentOf } from './percent'
import type { Player, PlayerProjections, ThisWeek } from './types'

// ── getting it ──────────────────────────────────────────────────────────────

/** LAZER's numbers. The same object until they change, so nothing is scored twice. */
export interface Lazer { week: WeekFile; ros: RosFile; /** The week before, while Sleeper is still on it. */ before: WeekFile | null }

interface Held {
  lazer: Lazer | null
  /** The newest word on `lazer`: when it was last checked and what was missing. It moves on when the numbers don't. */
  manifest: Manifest | null
  problem: string | null
  /** An answer is in, good or bad. */
  settled: boolean
}

const NONE: Held = { lazer: null, manifest: null, problem: null, settled: false }
let held = NONE
const watching = new Set<() => void>()
const put = (next: Held) => {
  held = next
  for (const f of watching) f()
}

/** An answer out of a cache can be older than the one in hand: the clock never goes back. */
export const newer = (had: Manifest | null, got: Manifest) => !had || got.checkedAt >= had.checkedAt

let askedAt = 0
let asking: Promise<Lazer> | null = null
/** One download between everything that opens at once. Rejects when there are no numbers at all. */
export function loadLazer(now = false): Promise<Lazer> {
  if (asking) return asking
  if (!now && held.lazer && !held.problem && Date.now() - askedAt < 60_000) return Promise.resolve(held.lazer)
  askedAt = Date.now()
  const once = () => getJson<LazerFeed>('/api/lazer')
  asking = once()
    .catch(() => new Promise<LazerFeed>((done, fail) => setTimeout(() => once().then(done, fail), held.lazer ? 0 : 3_000)))
    .then(
      ({ copy, before: sent, problem }) => {
        if (!copy || !newer(held.manifest, copy.manifest)) return put({ ...held, problem: problem ?? held.problem, settled: true })
        // An answer without last week doesn't take it away from a page that may still be on it.
        const had = held.lazer?.before ?? held.lazer?.week
        const before = sent ?? (had && had.season === copy.week.season && had.week === copy.week.week - 1 ? had : null)
        const same = held.manifest?.snapshot === copy.manifest.snapshot && !before === !held.lazer?.before
        put({ lazer: same ? held.lazer : { week: copy.week, ros: copy.ros, before }, manifest: copy.manifest, problem, settled: true })
      },
      (e: Error) => put({ ...held, problem: e.message || 'no answer', settled: true }),
    )
    .then(() => {
      asking = null
      // For whoever looks into it: the page says it in plain words.
      if (held.problem) console.warn(`LAZER: ${held.problem}`)
      if (!held.lazer) throw new Error(held.problem ?? 'no answer')
      return held.lazer
    })
  return asking
}

export interface LazerState extends Held { /** Ends once there's an answer, good or bad. */ retry: () => Promise<unknown> }

const retry = () => loadLazer(true).catch(() => undefined)

/** The numbers in use, the same ones on every tab. A new `refresh` asks again behind the ones on screen. */
export function useLazer(refresh = 0): LazerState {
  const now = useSyncExternalStore((f) => (watching.add(f), () => watching.delete(f)), () => held)
  useEffect(() => {
    loadLazer().catch(() => undefined)
  }, [refresh])
  return { ...now, retry }
}

/** How old the numbers are, by this device's clock, looked at again every half minute. */
export function useAge({ lazer, manifest, problem }: Held): View {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return viewOf(lazer && manifest && { ...lazer, manifest }, Math.max(now, manifest?.checkedAt ?? 0), problem)
}

// ── which line is whose ─────────────────────────────────────────────────────

type Row = WeekPlayer | LaterPlayer
const weekFile = ({ week: now, before }: Lazer, week: number) => (now.week === week ? now : before?.week === week ? before : null)
const rowsOf = (lazer: Lazer, week: number): Record<string, Row | null> | undefined => weekFile(lazer, week)?.players ?? lazer.ros.weeks[week]

/** Why these numbers can't run a page about these weeks, or null. A week LAZER has nothing for would read as zeros for everyone. */
export function lazerGap(lazer: Lazer | null, season: string, weeks: number[]): string | null {
  if (!lazer) return "LAZER's projections can't be loaded right now."
  if (String(lazer.week.season) !== season) return `LAZER has no projections for the ${season} season yet.`
  const none = weeks.filter((w) => !Object.values(rowsOf(lazer, w) ?? {}).some(Boolean))
  return none.length ? `LAZER has no projections for Week ${none.join(', ')} right now.` : null
}
/** His tag is about his last game, and nobody has said about this one. A LAZER from before `carried` shows it by giving someone who's out a real chance. */
export const isCarried = (row: WeekPlayer) => row.carried ?? (SITTING.has(row.status ?? '') && row.plays > 0.05)

const onIr = (p: Player) => p.status === 'Injured Reserve' || p.status === 'PUP' || p.injury === 'IR' || p.injury === 'PUP'

/** How bad a tag is. From 4 it's a longer absence, never only his last game. */
const BADNESS: Record<string, number> = { Questionable: 1, Doubtful: 2, Out: 3, IR: 4, PUP: 4, Sus: 4, NA: 4, DNR: 4, COV: 4 }
const badness = (tag: string | null) => BADNESS[tag ?? ''] ?? 0
/** LAZER's copy of Sleeper can be 20 minutes old when it reads it, and `injuryRead` is only kept to 10. */
const LAG = 30 * 60_000

/**
 * The most chance to play Sleeper's tag on him here leaves him, or null when LAZER's odds stand. The same rule as Playcaller's
 * `tagLeaves`, so both apps start the same people: change it in both. From 60 hours before kickoff, or when nobody knows when that is,
 * Out is zero and Doubtful next to it, whatever LAZER knew. Earlier those two can be about his last game and don't count, and a longer
 * absence does unless LAZER had seen one. A better tag LAZER surely read later ends it: an old Out here can't bench a man just cleared.
 */
function tagLeaves(row: WeekPlayer, p: Player, kickoff: number | undefined, now: number): number | null {
  const bad = badness(p.injury)
  if (bad < 2) return null
  if (row.tag && p.injuryRead !== undefined && row.tag.at - LAG > p.injuryRead && badness(row.tag.is) < bad) return null
  if (outIsOld('Out', undefined, kickoff, now) && (bad < 4 || badness(row.tag ? row.tag.is : row.status) >= 4)) return null
  const most = bad === 2 ? 0.02 : 0
  return row.plays > most ? most : null
}

/** Sleeper's tag here is surely from after the one LAZER read, and another. */
const isNewer = (row: WeekPlayer, p: Player) => !!row.tag && !!p.injury && p.injury !== row.tag.is && (p.injuryAt ?? 0) > row.tag.at

/**
 * Who plays this week by LAZER's word, laid over the players: his chance, his status and what playing hurt costs.
 * The practice days and the quote are LAZER's too once it sends them, and the reports' until then. A game that has started is left alone: what LAZER
 * knew ends at kickoff, and the tags go on.
 */
export function withLazer(players: Map<string, Player>, lazer: Lazer, week: number, clock = Date.now()): Map<string, Player> {
  const file = weekFile(lazer, week)
  if (!file) return players
  const out = new Map(players)
  const kickoffs = new Map(file.games.flatMap((g) => [[g.home, g.kickoff], [g.away, g.kickoff]] as [string, number][]))
  for (const [id, row] of Object.entries(file.players)) {
    const p = players.get(id)
    if (!row || !p || p.pos === 'DEF' || row.frozenAt) continue
    if (!p.week && !p.injury && !row.status && !row.report && row.plays >= 1 && row.hurt >= 1) continue
    const { hurt: _hurt, carried: _carried, ...told } = p.week ?? { status: null, fromReport: false, practice: null, cleared: false, plays: 1 }
    const { part: _part, ...report } = row.report ?? {}
    const said = sends(file, 'report') ? { status: told.status, cleared: told.cleared, official: told.official, practice: null, ...report } : told
    // LAZER's line stays as it is. Only his chance to play goes down, so nobody is told to start a man who's out.
    const most = tagLeaves(row, p, kickoffs.get(row.team), clock)
    // A newer Questionable is only shown.
    const shown = most !== null || (isNewer(row, p) && badness(p.injury) === 1 && !isCarried(row) && !row.status)
    const now: ThisWeek = {
      ...said, status: shown ? p.injury : row.status, fromReport: !shown && !!row.status && row.status !== p.injury, plays: most ?? row.plays,
      ...(most !== null && { own: week }), ...(shown && isNewer(row, p) && { newer: true }),
      ...(row.hurt < 1 && { hurt: row.hurt }), ...(!shown && isCarried(row) && { carried: true }),
    }
    out.set(id, { ...p, week: now })
  }
  return out
}

/** Sleeper's rows with an opponent for everyone LAZER has a line on and Sleeper doesn't, so no row reads as if he had no game. */
export function withOpponents(projections: Map<string, PlayerProjections>, lazer: Lazer, weeks: number[]): Map<string, PlayerProjections> {
  const out = new Map(projections)
  for (const w of weeks) {
    const games = weekFile(lazer, w)?.games
    for (const [id, row] of Object.entries(rowsOf(lazer, w) ?? {}))
      if (row && !out.get(id)?.[w]) out.set(id, { ...out.get(id), [w]: { stats: {}, opponent: row.opp, ...(games && { away: games.some((g) => g.away === row.team) }) } })
  }
  return out
}

// ── one player's week ───────────────────────────────────────────────────────

/** One step to a projection, in the league's points. The first is where it starts from, and they add up to the number shown. */
export interface DetailStep { part: string; label: string; points: number }

/** A change to his number earlier this week. */
export interface DetailMove { at: number; label: string; /** What it did to his points at full health. */ points: number; /** From, to: his chance of playing. */ plays?: [number, number]; /** From, to: the share he keeps if he plays hurt. */ hurt?: [number, number] }

export interface Detail {
  points: number
  /** Sleeper's own projection, for comparing. */
  sleeper: number
  /** The same without the odds he sits: what counts once he's on the field. Zero for a player who's out. */
  ifPlays: number
  /** At full health: a player ruled out mid-game still had a projection going in. */
  healthy: number
  /** Empty on Sleeper's own projections. */
  steps: DetailStep[]
  /** The stat line behind `healthy`. */
  stats?: Record<string, number>
  /** What the books and the forecast say about his game, in the week being priced. */
  market?: PlayerMarket
  /** LAZER's own words on his line. */
  reasons?: string[]
  /** What changed in it this week, newest first. */
  moves?: DetailMove[]
  /** Set once his game has kicked off: when the line was fixed (ms). */
  frozenAt?: number
  /** Something to know about his game's numbers. */
  caution?: string
  /** Worked out after his game had started. */
  late?: boolean
  /** Why there's nothing for him, when Sleeper thinks otherwise. */
  left?: string
  /** ESPN lists him and projects nothing. */
  espnZero?: boolean
}

/** Which way LAZER is making its numbers: from Sleeper's and ESPN's (v0), or from its own model first (v2). Null for one this version doesn't know, or none yet. */
export const wayOf = (model: string | undefined): 'blend' | 'own' | null => (/^v0\./.test(model ?? '') ? 'blend' : /^v2\./.test(model ?? '') ? 'own' : null)
export const useWay = () => wayOf(useLazer().lazer?.week.model)

/** How a number is made, in the one sentence every page uses (`HowMade`). Without knowing which way, only what's true of both. */
export const howMade = (way: ReturnType<typeof wayOf>) =>
  way === 'blend' ? 'Starts from Sleeper and ESPN, then moves most of the way to the betting line where there is one.'
  : way === 'own' ? 'For most players it starts from LAZER’s own number, mixes in Sleeper’s and ESPN’s, then moves about halfway to the betting line where there is one.'
  : 'Puts several projections together, Sleeper’s and ESPN’s among them, and counts the betting lines where there are any.'

const LABEL: Record<string, string> = {
  own: 'LAZER’s own number', sleeper: 'Sleeper’s view', team: 'Fitting his team’s total', alone: 'Only LAZER likes him', covering: 'Starter ahead may be out', espn: 'ESPN’s view', books: 'Betting lines', game: 'His team’s expected score', weather: 'Weather',
}
/** The same words as Playcaller's. A part this version has no words for is shown by its own name, never left out. */
const labelOf = (part: string, pos?: string, first = false) => (first && part === 'sleeper' ? 'Starts from Sleeper' : part === 'game' && pos === 'DEF' ? 'Opponent’s expected score' : (LABEL[part] ?? part[0].toUpperCase() + part.slice(1).replaceAll('_', ' ')))

const MOVED: Record<string, string> = { own: 'LAZER’s own number changed', team: 'His teammates’ numbers changed', alone: 'How much he’s held down changed', sleeper: 'Sleeper changed its projection', covering: 'Covering for the starter', espn: 'ESPN changed its projection', books: 'Betting lines moved', game: 'Odds on the game moved', weather: 'The forecast changed', health: 'Word on his health', model: 'LAZER changed how it projects' }
const movesOf = (row: WeekPlayer, scoring: Record<string, number>): DetailMove[] =>
  (row.moves ?? [])
    .map(({ at, part, delta, plays, hurt }) => ({ at, label: MOVED[part] ?? labelOf(part), points: score(delta, scoring), ...(plays && { plays }), ...(hurt && { hurt }) }))
    .filter((m) => Math.abs(m.points) >= 0.05 || m.plays || m.hurt)

const sending = new WeakMap<WeekFile, Record<'lines' | 'report', boolean>>()
/** LAZER gives these for a player only when there's something in them, so whether it gives them at all shows on everyone together. */
function sends(file: WeekFile, what: 'lines' | 'report'): boolean {
  let hit = sending.get(file)
  if (!hit) {
    const all = Object.values(file.players)
    sending.set(file, (hit = { lines: all.some((p) => p?.lines), report: all.some((p) => p?.report) }))
  }
  return hit[what]
}

const propsFrom = (lines: Record<string, Quote> | null | undefined): Props =>
  Object.fromEntries(Object.entries(lines ?? {}).filter(([, q]) => q).map(([m, q]): [string, PropLine] => [m, { name: '', home: '', away: '', market: m as PropMarket, line: q.line, overProb: q.over, price: q.price, books: q.books?.length ?? 0, sources: q.books ?? [] }]))

const r2 = (x: number) => Math.round(x * 100) / 100
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

/** Each step as the difference between two rounded totals, so what's on screen adds up to the cent. */
function stepsOf(row: Row, scoring: Record<string, number>): DetailStep[] {
  const { points, ifPlays, healthy } = pointsOf(row, scoring)
  const sum: Record<string, number> = {}
  let last = 0
  // A later week whose line is Sleeper's alone comes without steps.
  const steps = (row.steps?.length ? row.steps : [{ part: 'sleeper', delta: row.stats }]).map(({ part, delta }, i) => {
    for (const k in delta) sum[k] = (sum[k] ?? 0) + delta[k]
    const now = score(sum, scoring)
    const step = { part, label: labelOf(part, row.pos, !i), points: r2(now - last) }
    last = now
    return step
  })
  // The deltas are rounded to four places each: whatever that leaves belongs to the last one.
  if (steps.length) steps[steps.length - 1].points = r2(steps[steps.length - 1].points + healthy - last)
  if (row.plays > 0) steps.push({ part: 'hurt', label: 'hurt' in row ? 'Playing hurt' : 'Less at first after an injury', points: r2(ifPlays - healthy) })
  steps.push({ part: 'sits', label: row.plays > 0 ? `Only ${percentOf(row.plays)} to play` : 'hurt' in row ? 'Ruled out' : 'Not expected back', points: r2(points - (row.plays > 0 ? ifPlays : healthy)) })
  return steps.filter((s, i) => !i || Math.abs(s.points) >= 0.005)
}

/**
 * The steps at one decimal, without those that read 0.0. What the rounding and the hidden ones leave goes on the
 * largest step after the first, as in Playcaller: the lines add up to `total` as it's shown, and the number he
 * starts from stays as it is.
 */
export function shownSteps(steps: DetailStep[], total: number): DetailStep[] {
  const tenths = (x: number) => Math.round(Number(x.toFixed(1)) * 10)
  if (!steps.length) return []
  const lines = steps.map((s) => ({ ...s, points: tenths(s.points) }))
  const size = (i: number) => Math.abs(steps[i].points)
  const largest = steps.reduce((best, _, i) => (i && (!best || size(i) > size(best)) ? i : best), 0)
  lines[largest].points += tenths(total) - lines.reduce((sum, s) => sum + s.points, 0)
  return lines.filter((s, i) => !i || s.points).map((s) => ({ ...s, points: s.points / 10 }))
}

/** What the weather took off him: the points, and their share of his number before it. */
export function weatherTook(steps: DetailStep[]): { points: number; share: number } | undefined {
  const i = steps.findIndex((s) => s.part === 'weather')
  const from = steps.slice(0, Math.max(0, i)).reduce((sum, s) => sum + s.points, 0)
  return i > 0 && from > 0 && steps[i].points < 0 ? { points: steps[i].points, share: -steps[i].points / from } : undefined
}

const gamesBy = new WeakMap<WeekFile, Map<string, { game: Game; team: TeamGame }>>()
function gamesOf(file: WeekFile) {
  let all = gamesBy.get(file)
  if (!all) {
    all = new Map()
    for (const game of file.games) {
      // The sharpest book with a line on it. DraftKings is the one on ESPN's scoreboard.
      const named = Object.entries(game.lines).filter(([, l]) => l.spread !== null || l.total !== null)
      const [source, line] = named.find(([b]) => b === 'pinnacle') ?? named.find(([b]) => b === 'draftkings') ?? named[0] ?? ['', { spread: null, total: null, homeTT: null, awayTT: null }]
      const { home, away } = impliedOf(line)
      const side = { total: line.total, kickoff: game.kickoff, source }
      all.set(game.home, { game, team: { ...side, opp: game.away, home: true, spread: line.spread, implied: home, oppImplied: away } })
      all.set(game.away, { game, team: { ...side, opp: game.home, home: false, spread: line.spread === null ? null : -line.spread, implied: away, oppImplied: home } })
    }
    gamesBy.set(file, all)
  }
  return all
}

const skyOf = (g: Game): GameWeather => ({ home: g.home, away: g.away, kickoff: g.kickoff, roof: g.roof as GameWeather['roof'], sky: g.sky })

const cautionOf = (g: Game): string | undefined =>
  g.held
    ? g.held.from ? `Newer numbers for this game looked wrong, so these are from ${clock(g.held.from)}.` : 'Something about the numbers for this game looks wrong. Be careful with them.'
    : g.late ? 'There were no numbers from before this kickoff, so these were worked out after it.' : undefined

/** His game as the books and the forecast see it, in the weeks LAZER has games for. `props`: the books' lines on him, only for show; null when they aren't in. */
export function gameFacts(lazer: Lazer | null, p: Player | undefined, week: number, props: Props | null = null, team = p?.team): PlayerMarket | undefined {
  const file = lazer && weekFile(lazer, week)
  const all = file && gamesOf(file)
  const mine = team ? all?.get(team) : undefined
  return all && mine && p ? { ...marketOf([...all.values()].map((x) => x.team), mine.team, team!, p.pos), props, weather: skyOf(mine.game) } : undefined
}

/** The weather at his game. */
export const weatherAt = (lazer: Lazer | null, p: Player | undefined, week: number) => gameFacts(lazer, p, week)?.weather

/** The betting lines on him: the ones LAZER used once it sends them, and this app's own read until then. */
export function propsFor(lazer: Lazer | null, id: string, week: number, propsOf: (id: string, week: number) => Props | null): Props | null {
  const file = lazer && weekFile(lazer, week)
  return file && sends(file, 'lines') ? propsFrom(file.players[id]?.lines) : propsOf(id, week)
}

/** Why Sleeper has a line for him and LAZER doesn't. Nothing to add when it's only too small to count. */
function whyLeft({ why, until }: LeftOut): string | undefined {
  if (why === 'out') return until ? `He isn’t expected back until ${new Date(`${until}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.` : 'He isn’t expected back this week.'
  if (why === 'no team') return 'He isn’t on an NFL team.'
  if (why === 'after kickoff') return 'Sleeper only projected him once his game had started, so it isn’t counted.'
  if (why === 'held') return 'His game is keeping earlier numbers because newer ones looked wrong, and he wasn’t in those.'
  return undefined
}

/** What a Scorer needs, straight from LAZER. `propsOf`: the books' lines on him, until LAZER sends the ones it used. */
export function lazerLines(lazer: Lazer, players: Map<string, Player>, projections: Map<string, PlayerProjections>, scoring: Record<string, number>, propsOf: (id: string, week: number) => Props | null) {
  const cache = new Map<string, Detail>()
  const rowOf = (id: string, week: number) => {
    const row = rowsOf(lazer, week)?.[id]
    // This app's own word on him, in the one week it's about (`withLazer`).
    const own = players.get(id)?.week
    return row && own?.own === week ? { ...row, plays: own.plays, status: own.status } : row
  }
  const detail = (id: string, week: number): Detail => {
    const key = `${id}:${week}`
    let d = cache.get(key)
    if (d) return d
    const row = rowOf(id, week)
    const theirs = row && 'baselines' in row ? row.baselines.sleeper : null
    const file = weekFile(lazer, week)
    const props = propsFor(lazer, id, week, propsOf)
    const left = row === undefined ? file?.left?.[id] : undefined
    const market = gameFacts(lazer, players.get(id), week, props, row?.team ?? undefined)
    const game = file && row ? gamesOf(file).get(row.team)?.game : undefined
    d = {
      ...pointsOf(row, scoring), sleeper: score(theirs ?? projections.get(id)?.[week]?.stats ?? {}, scoring), steps: row ? stepsOf(row, scoring) : [],
      ...(row && { stats: row.stats }), ...(market && { market }), ...(row && 'reasons' in row && { reasons: row.reasons, frozenAt: row.frozenAt, moves: movesOf(row, scoring) }), ...(left && { left: whyLeft(left) }), ...(row && 'espnZero' in row && row.espnZero && { espnZero: true }), ...(game && { caution: cautionOf(game), late: !!game.late }),
    }
    cache.set(key, d)
    return d
  }
  const availability = (id: string, week: number): { plays: number; kept: number } => {
    const row = rowOf(id, week)
    // His odds for this week are in this week's number, unless they're odds of a return.
    if (row && 'hurt' in row) return isCarried(row) ? { plays: row.plays, kept: row.hurt } : SURE
    if (row) return { plays: row.plays, kept: row.kept }
    const p = players.get(id)
    // A hurt player nobody has a line for isn't expected back that week.
    return p && row === undefined && !weekFile(lazer, week) && (onIr(p) || SITTING.has(p.week?.status ?? p.injury ?? '')) ? { plays: 0, kept: 1 } : SURE
  }
  const priced = (id: string, week: number) => {
    const row = rowOf(id, week)
    return !!row && 'priced' in row && row.priced
  }
  return { detail, availability, priced }
}
const SURE = { plays: 1, kept: 1 }

// ── what's missing ──────────────────────────────────────────────────────────

const SOURCE: Record<string, string> = {
  sleeper_players: 'Sleeper’s player list', sleeper_schedule: 'The schedule', sleeper_projections: 'Sleeper’s projections', sleeper_projections_later: 'Sleeper’s later weeks', sleeper_projections_past: 'Sleeper’s last few weeks',
  sleeper_results: 'This season’s results', espn_scoreboard: 'ESPN’s game times', espn_projections: 'ESPN’s projections', espn_injuries: 'ESPN’s injury list', espn_notes: 'Player notes', nfl_report: 'The NFL’s injury report',
  team_reports: 'The teams’ practice reports', pinnacle: 'Pinnacle’s lines', underdog: 'Underdog’s lines', weather: 'The forecast', weather_us: 'The US weather service', nflverse_ids: 'The player id list', depth_charts: 'Depth charts',
}

/** A line for each thing that isn't as it should be, the biggest first. Empty when all is well. */
export function lazerNotes({ copy, state, age, problem }: View): string[] {
  if (!copy) return []
  const m = copy.manifest
  const out: string[] = []
  if (state === 'stale') out.push(`These projections were last checked ${ageText(age ?? 0)} ago${m.held ? `, and newer ones were held back: ${m.held}` : ', so they may miss the latest news'}.`)
  else if (problem && !m.held) out.push(`Couldn't get newer projections just now. These were checked ${ageText(age ?? 0)} ago.`)
  for (const g of m.heldGames) out.push(g.from ? `${g.away} at ${g.home} keeps its numbers from ${clock(g.from)}, because newer ones looked wrong.` : `The numbers for ${g.away} at ${g.home} look wrong. Be careful with them.`)
  const off = Object.entries(m.sources).filter(([, s]) => !s.unused && s.use !== 'fresh')
  for (const [name, s] of off.sort(([, a], [, b]) => Number(a.use !== 'none') - Number(b.use !== 'none'))) {
    const who = SOURCE[name] ?? name.replaceAll('_', ' ')
    const plural = /s$/.test(who) && !/results$/.test(who) ? 'are' : /results$/.test(who) ? 'are' : 'is'
    out.push(s.use === 'none' ? `${who} ${plural} missing. ${s.effect.replace(/\.$/, '')}.` : `${who} ${plural} from ${s.at ? clock(s.at) : 'earlier'}: the latest read failed.`)
  }
  return out
}

/** "4 minutes", "3 hours", "2 days". */
export function ageText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000))
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  return m < 60 ? say(m, 'minute') : m < 48 * 60 ? say(Math.round(m / 60), 'hour') : say(Math.round(m / 1440), 'day')
}
