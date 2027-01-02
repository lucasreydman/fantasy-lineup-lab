// LAZER's contract, version 1. Copied whole into each app and never edited there: contract/check.mjs fails the app's tests
// if it was. Types, the scorer, and a client that keeps the last good copy. No model in here, and no imports.

export const CONTRACT = 1

export type Stats = Record<string, number>
export interface Step { part: string; delta: Stats }
/** `part` is a step's name, `health` for the odds he plays, or `model` when LAZER changed its model. `delta` is in stats, so score it like a step. */
export interface Move { at: number; part: string; delta: Stats; /** from, to */ plays?: [number, number]; /** from, to */ hurt?: [number, number] }
/** `over`: chance of the over with the margin out (for `atd`, of scoring). `price`: the touchdown price as listed, American. `at`: when it was read, the older of two books. */
export interface Quote { line: number | null; over: number | null; price?: number; books: string[]; at: number | null }
export interface Report {
  practice?: 'none' | 'limited' | 'full'
  /** His practices so far, a letter a day: N missed, L or P limited, F full, - not listed, ? not known. `on` has the days. */
  days?: string; on?: string[]
  /** He didn't play in his team's last game. */
  missed?: true
  /** A coach or reporter saying he'll play. */
  says?: { text: string; at: number }
  /** What is hurt, in Sleeper's word. */
  part?: string
  /** The injuries whose odds differ. */
  kind?: 'hamstring' | 'illness'
}
export interface WeekPlayer {
  team: string; opp: string; pos: string
  /** What he does if he plays at full health. Keys are Sleeper's, so a league's scoring settings fit straight on. */
  stats: Stats
  /** Chance he plays, 0 to 1. */
  plays: number
  /** Share of his line he keeps if he plays hurt, 0 to 1. */
  hurt: number
  /** The one to plan on, after every source. A defender's is Sleeper's tag alone. */
  status: string | null
  /**
   * Sleeper's own tag, and when LAZER read it. `is` is null when he had none. Without `tag`, LAZER doesn't know: Sleeper couldn't be read.
   * A game or a run that is held back keeps its tags and their times.
   *
   * Out or Doubtful can be about his LAST game: Sleeper leaves it up until the new week's reports. Check `carried` first, and treat an Out
   * you read yourself early in the week the same way. Never bench on `tag.is` alone before this week's reports are due.
   *
   * Sleeper's own copies can be old when read: by its headers up to 20 minutes for the projections LAZER reads, 15 for the player list.
   * A tag you read past that cache (with a query used once, like `?_=<now>`) after `at` is newer than this one. One from the plain address
   * surely is only when you read it more than 15 minutes after `at`.
   */
  tag?: { is: string | null; at: number }
  reasons: string[]
  /** How the line came about, in order. The deltas add up to `stats` exactly. */
  steps: Step[]
  /** A book has a line on him beyond a touchdown price. */
  priced: boolean
  baselines: { sleeper: Stats | null; espn: Stats | null }
  /** ESPN lists him and projects nothing. Without it, `baselines.espn: null` means ESPN doesn't list him, or hasn't put the week up. */
  espnZero?: true
  spread?: { p10: number; p50: number; p90: number }
  /** His tag is about his last game: nobody has said anything about this one yet. */
  carried?: true
  /**
   * What changed in his numbers this week, newest first, at most about six. The entries add up to the whole change from the oldest
   * one's start to the newest one's time. Changes too small to matter (under half a point) wait until they do.
   */
  moves?: Move[]
  /** The betting lines this number used, by market. */
  lines?: Record<string, Quote>
  /** What is known about his week. Only what there is something to say about. */
  report?: Report
  /** His game has kicked off: this is the line he went into it with. */
  frozenAt?: number
}
export interface LaterPlayer { team: string; opp: string; pos: string; stats: Stats; plays: number; kept: number; steps?: Step[] }
export interface Line { spread: number | null; total: number | null; homeTT: number | null; awayTT: number | null; /** the book has taken it down, and this is when it was last seen */ at?: number; open?: { spread: number | null; total: number | null } }
/** Something looked wrong with this one game. `from`: when the numbers it kept were made, or null when it had none and shows the new ones. */
export interface Held { why: string; from: number | null; since: number }
export interface Game {
  home: string; away: string; kickoff: number; state: 'pre' | 'live' | 'final' | 'cancelled' | 'postponed'; neutral: boolean; roof: string | null; venue: string | null
  sky: { temp: number; wind: number; gust: number; rain: number; snow: number; chance: number | null; cloudy: boolean; night: boolean } | null
  lines: Record<string, Line>; frozenAt: number | null
  /** LAZER had no run before this kickoff, so its numbers are from after it. */
  late?: true
  /** Kickoff was moved back after it had seemed to start. */
  delayed?: true
  held?: Held
}
interface File { contract: number; snapshot: string; season: number; week: number; generatedAt: number; model: string }
/**
 * Sleeper has a line for him and LAZER doesn't use it. `out`: he is expected back only after this week, on `until`. `no team`: he is on
 * no roster. `after kickoff`: his line came once his game had begun.
 * `held`: his game is held back, and he wasn't in the numbers it keeps. `nothing`: nothing is left of the line once rounded.
 */
export interface LeftOut { team: string | null; pos: string; why: 'out' | 'no team' | 'after kickoff' | 'held' | 'nothing'; /** a date, like 2027-01-10 */ until?: string }
/** A bye is null, and so is a game that was called off. Who isn't in `players` is expected to do nothing; `left` says why when Sleeper thinks otherwise. */
export interface WeekFile extends File { games: Game[]; players: Record<string, WeekPlayer | null>; left?: Record<string, LeftOut> }
export interface RosFile extends File { weeks: Record<string, Record<string, LaterPlayer | null>> }
export interface SourceState { ok: boolean; at: number | null; count: number; warnAfter: number; errorAfter: number; use: 'fresh' | 'last good' | 'none'; effect: string; error: string | null; unused?: true }
export interface Manifest extends File {
  changedAt: number; checkedAt: number; expiresAt: number; status: 'ok' | 'degraded' | 'stale'
  /** Why newer numbers were held back. */
  held?: string
  /** Games that kept earlier numbers while the others moved on. */
  heldGames: (Held & { home: string; away: string })[]
  sources: Record<string, SourceState>; files: Record<'week' | 'ros', { path: string; sha256: string }>
}

// ── scoring ─────────────────────────────────────────────────────────────────

const cents = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100
const raw = (stats: Stats, scoring: Stats) => { let t = 0; for (const k in scoring) if (stats[k]) t += stats[k] * scoring[k]; return t }
/** A stat line in a league's scoring. */
export const score = (stats: Stats, scoring: Stats): number => cents(raw(stats, scoring))

export interface Points { /** the number to show */ points: number; /** if he's on the field */ ifPlays: number; /** at full health */ healthy: number }
/** One player's week. Undefined (not in the file) and null (a bye) are both zero. Rounded once, at the end. */
export function pointsOf(p: WeekPlayer | LaterPlayer | null | undefined, scoring: Stats): Points {
  if (!p) return { points: 0, ifPlays: 0, healthy: 0 }
  const full = raw(p.stats, scoring); const keeps = 'hurt' in p ? p.hurt : p.kept
  return { points: cents(full * p.plays * keeps), ifPlays: p.plays > 0 ? cents(full * keeps) : 0, healthy: cents(full) }
}
/** What each step was worth in this league, for showing why. */
export const stepPoints = (p: { steps?: Step[] }, scoring: Stats) => (p.steps ?? []).map((s) => ({ part: s.part, points: score(s.delta, scoring) }))

// ── the client ──────────────────────────────────────────────────────────────

export interface Copy { manifest: Manifest; week: WeekFile; ros: RosFile }
export interface View {
  /** The numbers to use, or null when there have never been any. Never anyone else's. */
  copy: Copy | null
  /** fresh: checked lately. stale: old by the clock, or LAZER says so. none: nothing to show. */
  state: 'fresh' | 'stale' | 'none'
  /** How long ago the numbers were last known to be right (ms). */
  age: number | null
  /** Why the last try failed, for the person reading. */
  problem: string | null
}
export interface ClientOptions {
  /** Gets a path such as /v1/manifest. In the browser that is the app's own address; on its server, see `signed`. */
  get: (path: string) => Promise<Response>
  /** Somewhere to keep the last good copy between visits: IndexedDB, Blob, a file. */
  load?: () => Promise<Copy | null>
  save?: (copy: Copy) => Promise<void>
  now?: () => number
}

/** Calls LAZER from an app's server with the short-lived token Vercel gives every function, so no secret is shared. */
export const signed = (base: string, token: () => Promise<string>) => async (path: string): Promise<Response> => {
  const t = await token()
  return fetch(base + path, { headers: { authorization: `Bearer ${t}`, 'x-vercel-trusted-oidc-idp-token': t }, signal: AbortSignal.timeout(15_000) })
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** By the clock on this device, so a dead connection can't look fresh. */
export function viewOf(copy: Copy | null, now: number, problem: string | null = null): View {
  if (!copy) return { copy, state: 'none', age: null, problem }
  const m = copy.manifest
  return { copy, state: now > m.expiresAt || m.status === 'stale' ? 'stale' : 'fresh', age: Math.max(0, now - m.checkedAt), problem: problem ?? m.held ?? null }
}

export function createClient({ get, load, save, now = Date.now }: ClientOptions) {
  let copy: Copy | null = null; let problem: string | null = null; let loaded = false; let going: Promise<View> | null = null

  async function file<T extends File>(name: 'week' | 'ros', m: Manifest): Promise<T> {
    const r = await get(`/v1/${name}?snapshot=${m.snapshot}`); if (!r.ok) throw new Error(`LAZER answered ${r.status} for ${name}`)
    const text = await r.text()
    if (hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))) !== m.files[name].sha256) throw new Error(`${name} arrived damaged`)
    const f = JSON.parse(text) as T
    if (f.contract !== CONTRACT || f.snapshot !== m.snapshot) throw new Error(`${name} is not from snapshot ${m.snapshot}`)
    return f
  }
  async function run(): Promise<View> {
    if (!loaded) { try { copy = (await load?.()) ?? null; if (copy?.manifest?.contract !== CONTRACT) copy = null } catch { copy = null } loaded = true }
    try {
      const r = await get('/v1/manifest'); if (!r.ok) throw new Error(`LAZER answered ${r.status}`)
      const m = (await r.json()) as Manifest
      if (m.contract !== CONTRACT) throw new Error(`LAZER speaks contract ${m.contract}, this app knows ${CONTRACT}`)
      // An answer from a cache somewhere must not turn the clock back.
      if (copy && m.checkedAt < copy.manifest.checkedAt) return view()
      const same = copy?.manifest.snapshot === m.snapshot
      const [week, ros] = same && copy ? [copy.week, copy.ros] : await Promise.all([file<WeekFile>('week', m), file<RosFile>('ros', m)])
      copy = { manifest: m, week, ros }; problem = null // all three at once: never a week from one run with a season from another
      try { await save?.(copy) } catch { /* it is still here in memory */ }
    } catch (e) { problem = reason(e) }
    return view()
  }
  const view = () => viewOf(copy, now(), problem)
  return { /** Asks LAZER again. Never throws: on failure the last good copy stays, and `problem` says why. */ refresh: () => (going ??= run().finally(() => { going = null })), /** What is held now, aged by the clock. */ view }
}

// ── alerts ──────────────────────────────────────────────────────────────────

export interface Alert { id: string; level: 'watch' | 'bad'; title: string; body: string; since: number | null }
/**
 * For an app that can push. Ask /api/health (public, no token) every few minutes and give this what was told before:
 * `send` is what to push now, `told` what to keep. A problem is told once, and again only after it went away.
 * Anything short of `bad` has to last 15 minutes first. When /api/health itself can't be reached, pass null.
 */
export function newAlerts(health: { alerts: Alert[] } | null, told: string[], now: number): { send: Alert[]; told: string[] } {
  const open: Alert[] = health?.alerts ?? [{ id: 'unreachable', level: 'bad', title: 'LAZER cannot be reached', body: 'The apps keep their last good numbers.', since: null }]
  const ripe = open.filter((a) => a.level === 'bad' || (a.since !== null && now - a.since > 15 * 60_000))
  return { send: ripe.filter((a) => !told.includes(a.id)), told: open.filter((a) => told.includes(a.id) || ripe.includes(a)).map((a) => a.id) }
}
