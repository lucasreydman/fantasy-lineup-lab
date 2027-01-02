import { DEMO_ID } from './demoId'
import { trimPlayers, type PlayerRow, type PlayersSnapshot } from '../../shared/players'
import { missedFresh, PLAYERS_KEY, stamped, wantsFresh } from './refresh'
import { feedReady, playoffWeeks } from './season'
import type {
  BracketMatch,
  League,
  MatchupRow,
  NewsItem,
  LeagueUser,
  NflState,
  Player,
  PlayerProjections,
  RawTrade,
  Roster,
  Team,
} from './types'

const API = 'https://api.sleeper.app/v1'
const PROJ_API = 'https://api.sleeper.com/projections/nfl'

/** A hung request should fail, so it can be retried or said, not spin forever. */
const TIMEOUT = 20_000

/** `fresh` skips the browser's own copy: for the feeds that move during a game. */
/** Answers the service worker had kept, because Sleeper couldn't be reached (it marks them, vite.config.ts). */
const kept = new WeakSet<object>()

async function get<T>(url: string, fresh = false, timeout = TIMEOUT, priority?: RequestPriority): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), priority, ...(fresh || wantsFresh() ? { cache: 'no-store' } : {}) })
  if (!res.ok) throw new Error(`Sleeper request failed (${res.status})`)
  const body = (await res.json()) as T
  if (body && typeof body === 'object' && res.headers.get('x-kept')) kept.add(body)
  return body
}

function cacheRead<T>(key: string, maxAgeMs: number): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const { t, v } = JSON.parse(raw)
    return Date.now() - t < maxAgeMs ? (v as T) : null
  } catch {
    return null
  }
}

function cacheWrite(key: string, v: unknown, t = Date.now()) {
  try {
    localStorage.setItem(key, JSON.stringify({ t, v }))
  } catch {
    // Quota or privacy mode: just refetch next time.
  }
}

/** How long a copy made after the tap on Refresh is waited for, before one that may be older will do. */
const FRESH_WAIT = 12_000

/** What changes when you do something in Sleeper: after a tap on Refresh, never a copy from before it (lib/refresh.ts). */
async function getOwn<T>(url: string, fresh = false): Promise<T> {
  if (wantsFresh()) {
    try {
      return await get<T>(stamped(url, undefined, true), true, FRESH_WAIT)
    } catch {
      missedFresh()
    }
  }
  return get<T>(stamped(url, undefined, false), fresh)
}

/** A league's own data. The demo league's is made up on the device. */
const ofLeague = <T>(id: string, path: string, fresh = false) =>
  id === DEMO_ID ? import('./demo').then((demo) => demo.demoReply(path) as Promise<T>) : getOwn<T>(`${API}/league/${id}/${path}`, fresh)

export const getState = () => get<NflState>(`${API}/state/nfl`)

export async function getUser(username: string) {
  const u = await get<{ user_id: string; display_name: string; avatar: string | null } | null>(
    `${API}/user/${encodeURIComponent(username.trim())}`,
  )
  if (!u) throw new Error(`No Sleeper user named "${username}"`)
  return u
}

export const getLeagues = (userId: string, season: string) =>
  getOwn<League[]>(`${API}/user/${userId}/leagues/nfl/${season}`)

/** The league a finished one was renewed as, if this user is in it. Null when there's none, or it can't be looked up. */
export const getRenewal = (league: Pick<League, 'league_id' | 'season'>, userId: string): Promise<League | null> =>
  getLeagues(userId, String(Number(league.season) + 1)).then(
    (ls) => ls?.find((l) => l.previous_league_id === league.league_id) ?? null,
    () => null,
  )

export async function getLeague(id: string) {
  const l = await getOwn<League | null>(`${API}/league/${id}`)
  if (!l) throw new Error(`League ${id} not found`)
  return l
}

export const getRosters = (id: string) => getOwn<Roster[]>(`${API}/league/${id}/rosters`, true)
export const getLeagueUsers = (id: string) => getOwn<LeagueUser[]>(`${API}/league/${id}/users`)

/** How long our own copy of the list gets before Sleeper is asked instead. */
const SLIM_WAIT = 10_000

/** The list from our own function, a tenth of the size, or from Sleeper itself when that can't be had. */
async function downloadPlayers(timeout: number): Promise<PlayersSnapshot> {
  try {
    const slim = await get<PlayersSnapshot>('/api/players', false, SLIM_WAIT)
    if (slim.players.length) return slim
  } catch {
    // Sleeper's own, below.
  }
  return { updatedAt: Date.now(), players: trimPlayers(await get(`${API}/players/nfl`, false, timeout)) }
}

/**
 * The full player DB is ~15MB; keep a trimmed copy for a day, as Sleeper asks. Past that a new
 * one is fetched, and if it can't be had the old copy still opens the app: who's hurt this week
 * is laid over it from the live feeds either way.
 */
export function getPlayers(): Promise<Map<string, Player>> {
  // Asked for by the picker and by the league opened from it: one download between them.
  playersComing ??= loadPlayers().finally(() => (playersComing = null))
  return playersComing
}
let playersComing: Promise<Map<string, Player>> | null = null

const DAY = 24 * 3600 * 1000

/**
 * The device's own list when it's past its day but under two weeks old: enough to open a league on
 * while getPlayers fetches the new one. Null when there's none, or when today's is there anyway.
 */
export function olderPlayers(): Map<string, Player> | null {
  if (cacheRead(PLAYERS_KEY, DAY)) return null
  const rows = cacheRead<PlayerRow[]>(PLAYERS_KEY, 14 * DAY)
  return rows && playerMap(rows, keptAt())
}

/** When the list on the device was made. */
function keptAt(): number | undefined {
  try {
    return Number(/^\{"t":(\d+)/.exec(localStorage.getItem(PLAYERS_KEY) ?? '')?.[1]) || undefined
  } catch {
    return undefined
  }
}

async function loadPlayers(): Promise<Map<string, Player>> {
  let rows = cacheRead<PlayerRow[]>(PLAYERS_KEY, DAY)
  let at = keptAt()
  if (!rows) {
    const old = cacheRead<PlayerRow[]>(PLAYERS_KEY, Infinity)
    try {
      // A big download on a phone: with nothing to fall back on, give it time.
      const list = await downloadPlayers(old ? TIMEOUT : 60_000)
      rows = list.players
      at = list.updatedAt
      // Kept from when Sleeper was asked: our copy can already be some hours old.
      cacheWrite(PLAYERS_KEY, rows, list.updatedAt)
    } catch (e) {
      if (!old) throw e
      rows = old
    }
  }
  return playerMap(rows, at)
}

const playerMap = (rows: PlayerRow[], at?: number): Map<string, Player> =>
  new Map(
    rows.map(
      ([id, first, last, pos, positions, team, injury, status, practice, espnId, rank, bodyPart, injuryNotes, injuryStart, practiceNote, newsUpdated]) => [
        id,
        {
          id, first, last, pos, positions: positions.split(','), team, injury, status, practice,
          espnId: espnId ? Number(espnId) : null, rank, bodyPart, injuryNotes, injuryStart, practiceNote, newsUpdated,
          ...(injury && at && { injuryRead: at }),
        },
      ],
    ),
  )

/** Projections move through the week (injury reports, depth charts): a copy is good for this long. */
const PROJECTION_TTL = 9 * 60_000
/** The current week's rows carry the injury tags, read again every few minutes. */
const TAGS_TTL = 2 * 60_000
/** Finished weeks only change on a stat correction. */
const STATS_TTL = 60 * 60_000

const projCache = new Map<string, { at: number; p: Promise<PlayerProjections> }>()

type RawProjections = Record<string, { stats: Record<string, number>; opponent: string | null; is_away_team?: boolean } | null>

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function getPlayerProjections(id: string, season: string): Promise<PlayerProjections> {
  const key = `${season}:${id}`
  const hit = projCache.get(key)
  let p = hit && Date.now() - hit.at < PROJECTION_TTL ? hit.p : undefined
  if (!p) {
    const url = `${PROJ_API}/player/${id}?season=${season}&season_type=regular&grouping=week`
    p = (async () => {
      // Sleeper rate-limits bursts (a roster pair plus the waiver scan is ~80 calls), so
      // retry with backoff. A failure must never be cached as "no projections": that
      // would score a healthy player 0 for the whole session.
      for (let attempt = 0; ; attempt++) {
        try {
          const raw = await get<RawProjections>(url)
          const out: PlayerProjections = {}
          for (const [wk, v] of Object.entries(raw ?? {})) {
            out[Number(wk)] = v ? { stats: v.stats ?? {}, opponent: v.opponent ?? null, away: !!v.is_away_team } : null
          }
          return out
        } catch (e) {
          if (attempt >= 3) {
            projCache.delete(key)
            throw e
          }
          await sleep(400 * 2 ** attempt + Math.random() * 200)
        }
      }
    })()
    projCache.set(key, { at: Date.now(), p })
  }
  return p
}

/** Fetch projections for many players with bounded concurrency. One that can't be had is missing from the result, never 0. */
export async function getProjectionsFor(
  ids: string[],
  season: string,
): Promise<Map<string, PlayerProjections>> {
  const out = new Map<string, PlayerProjections>()
  const queue = [...new Set(ids)]
  let failed = 0
  const worker = async () => {
    // Six players refused, four tries each, is an outage: say so now, not after a minute of asking for the rest.
    for (let id = queue.shift(); id && failed < 6; id = queue.shift()) {
      try {
        out.set(id, await getPlayerProjections(id, season))
      } catch {
        // Left out of the result on purpose, so the next load asks for it again.
        failed++
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return out
}

const OFFENSE = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map((p) => `position[]=${p}`).join('&')
/** Sleeper files every end, tackle, corner and safety under one of these three. */
const DEFENDERS = ['DL', 'LB', 'DB'].map((p) => `position[]=${p}`).join('&')

/** Does the league start individual defenders? They're more rows than the offense, so only then are they asked for. */
export const startsDefenders = (league: Pick<League, 'roster_positions'>) =>
  league.roster_positions.some((s) => ['DL', 'LB', 'DB', 'IDP_FLEX'].includes(s))

export interface StatRow {
  player_id: string
  stats: Record<string, number> | null
  opponent: string | null
  team?: string | null
  /** The day of his team's game, YYYY-MM-DD. */
  date?: string | null
  /** A live copy of the player's injury report rides along with every projection row. */
  player?: {
    position?: string
    team?: string | null
    injury_status?: string | null
    injury_body_part?: string | null
    injury_notes?: string | null
    injury_start_date?: string | null
    news_updated?: number | null
    metadata?: { injury_return_date?: string | null } | null
  } | null
}

/** Sleeper answered, but without the week's projections in it: a season not posted yet, or a feed that changed shape. */
export class NoProjections extends Error {}

const bulkCache = new Map<string, { at: number; p: Promise<StatRow[]> }>()

/**
 * `settled` marks a finished week past its stat corrections. Sleeper ignores it; the service worker
 * goes by it to keep that week on the device instead of downloading it every visit (vite.config.ts).
 */
const weekUrl = (kind: 'projections' | 'stats', season: string, week: number, positions = OFFENSE, settled = false) =>
  `${kind === 'stats' ? 'https://api.sleeper.com' : 'https://api.sleeper.app'}/${kind}/nfl/${season}/${week}?season_type=regular&${positions}${settled ? '&final=1' : ''}`

/**
 * One call for every player's line in a week: projections, or actual stats. A failure isn't cached.
 * Projections with next to nothing in them are a failure too, or everyone would be on bye with 0 points.
 */
function weekRows(
  kind: 'projections' | 'stats', season: string, week: number,
  { ttl = kind === 'stats' ? STATS_TTL : PROJECTION_TTL, positions = OFFENSE, settled = false } = {},
): Promise<StatRow[]> {
  const key = `${kind}:${season}:${week}:${positions}`
  const hit = bulkCache.get(key)
  let p = hit && Date.now() - hit.at < ttl ? hit.p : undefined
  if (!p) {
    p = get<StatRow[] | null>(weekUrl(kind, season, week, positions, settled), false, TIMEOUT, kind === 'stats' ? 'low' : undefined)
      .then((rows) => {
        if (kind === 'projections' && positions === OFFENSE && !feedReady(rows ?? [], season)) throw new NoProjections(`Sleeper's Week ${week} projections are missing or incomplete`)
        return rows ?? []
      })
      .catch((e) => {
        bulkCache.delete(key)
        throw e
      })
    bulkCache.set(key, { at: Date.now(), p })
  }
  return p
}

/** The same rows for each of several weeks, with the defenders' laid on the end when they're wanted. */
const weeksRows = (kind: 'projections' | 'stats', season: string, weeks: number[], defenders: boolean, onWeek?: () => void, finished = false) =>
  Promise.all(
    weeks.map(async (w) => {
      // Stats are only asked for once a week is over; the latest of them can still be corrected.
      const settled = finished || (kind === 'stats' && w < Math.max(...weeks))
      const ttl = finished ? Infinity : undefined
      const [offense, defense] = await Promise.all([
        weekRows(kind, season, w, { settled, ttl }),
        defenders ? weekRows(kind, season, w, { positions: DEFENDERS, settled, ttl }) : [],
      ])
      onWeek?.()
      return defense.length ? [...offense, ...defense] : offense
    }),
  )


/** Every projected player's row for one week. */
export const getWeekRows = (season: string, week: number, defenders = false): Promise<StatRow[]> =>
  weeksRows('projections', season, [week], defenders).then(([rows]) => rows)

/** The week in progress, straight from Sleeper every time: stat lines move with the games. */
export const fetchWeekStats = (season: string, week: number, defenders = false): Promise<StatRow[]> =>
  Promise.all(
    (defenders ? [OFFENSE, DEFENDERS] : [OFFENSE]).map((positions) => get<StatRow[] | null>(weekUrl('stats', season, week, positions), true)),
  ).then((all) => all.flatMap((rows) => rows ?? []))

const roads = new Map<string, Promise<Set<string> | null>>()

/** "16:PHI" for every team on the road that week: the weekly feed names the opponent but not whose field it's on. Null if the schedule can't be had. */
function roadTeams(season: string): Promise<Set<string> | null> {
  let p = roads.get(season)
  if (!p) {
    p = fetch(`https://api.sleeper.app/schedule/nfl/regular/${season}`, { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json() as Promise<{ week: number; away: string }[] | null>)
      .then((games) => (games?.length ? new Set(games.map((g) => `${g.week}:${g.away}`)) : null))
      .catch(() => null)
      .then((set) => {
        if (!set) roads.delete(season)
        return set
      })
    roads.set(season, p)
  }
  return p
}

/** The day of a week's last game (YYYY-MM-DD), or null when the rows don't say. */
export const lastDay = (rows: StatRow[]): string | null => rows.reduce<string | null>((max, r) => (r.date && (!max || r.date > max) ? r.date : max), null)

/** Sleeper expects him back only after the week's games. A date on his next game is what everyone hurt gets, so it says nothing. */
export const backLater = (r: StatRow, day: string | null): boolean => {
  const back = r.player?.metadata?.injury_return_date
  return !!day && !!back && back > day
}

/**
 * Projections for every player over a run of weeks, one call per week (a whole league
 * is ~200 players, far too many for the per-player endpoint). Bye = null, as there.
 * A player with no game listed while his team plays is hurt, not on bye: that week is
 * left without a line (0 points) instead.
 * `current`: the first week is the one in progress, so what's known now about who's hurt applies: nobody has a
 * line before Sleeper expects him back.
 * `finished`: these weeks are over, so they're kept and never asked for twice.
 */
export async function getWeekProjections(season: string, weeks: number[], defenders = false, current = false, finished = false): Promise<Map<string, PlayerProjections>> {
  const [all, road] = await Promise.all([
    weeksRows('projections', season, weeks, defenders, undefined, finished),
    roadTeams(season),
  ])
  const out = new Map<string, PlayerProjections>()
  all.forEach((rows, i) => {
    const playing = new Set<string>()
    for (const r of rows) if (r.opponent && r.team) playing.add(r.team)
    const day = current ? lastDay(rows) : null
    for (const r of rows) {
      let p = out.get(r.player_id)
      if (!p) out.set(r.player_id, (p = {}))
      if (r.opponent && backLater(r, day)) continue
      if (r.opponent) p[weeks[i]] = { stats: r.stats ?? {}, opponent: r.opponent, away: road?.has(`${weeks[i]}:${r.team}`) }
      else if (!playing.has(r.team ?? r.player?.team ?? '')) p[weeks[i]] = null
    }
  })
  return out
}

/** The NFL team each player was on in each of these weeks (the weekly feed's own record): id -> week -> team. */
export async function getWeekTeams(season: string, weeks: number[], defenders = false): Promise<Map<string, Record<number, string>>> {
  const all = await weeksRows('projections', season, weeks, defenders)
  const out = new Map<string, Record<number, string>>()
  all.forEach((rows, i) => {
    for (const r of rows) {
      const team = r.team ?? r.player?.team
      if (!team) continue
      let p = out.get(r.player_id)
      if (!p) out.set(r.player_id, (p = {}))
      p[weeks[i]] = team
    }
  })
  return out
}

/**
 * The player DB is cached for a day, and an injury tag can change in that time (Out last
 * Sunday, Questionable by Wednesday's report). The week's projection feed carries each
 * player's current tag, so lay it over the cached copy. On failure the cached tags stand.
 */
export async function withLiveInjuries(players: Map<string, Player>, season: string, week: number): Promise<Map<string, Player>> {
  let rows: StatRow[]
  try {
    rows = await weekRows('projections', season, week, { ttl: TAGS_TTL })
  } catch {
    return players
  }
  const out = new Map(players)
  let changed = false
  // However old a copy Sleeper, or this device, handed out, it isn't older than the newest news in it.
  const at = Math.min(Date.now(), rows.reduce((t, r) => Math.max(t, r.player?.news_updated ?? 0), 0))
  // And no newer than now. The copy on the device says nothing of when it was made: a few hours past that news at most.
  const old = kept.has(rows)
  const read = old && at ? Math.min(Date.now(), at + 6 * 3_600_000) : Date.now()
  const moved = (now: number, then = 0) => now - then > 10 * 60_000
  for (const r of rows) {
    const p = out.get(r.player_id)
    const live = r.player
    if (!p || !live) continue
    const injury = live.injury_status ?? null
    const team = live.team ?? p.team
    // The time alone is only worth a new map now and then.
    if (injury === p.injury && team === p.team && !(injury && (moved(at, p.injuryAt) || moved(read, p.injuryRead)))) continue
    // An older copy than the last one: what's known stands.
    if (old && at < (p.injuryAt ?? 0)) continue
    changed = true
    out.set(p.id, {
      ...p,
      team,
      injury,
      ...(at && { injuryAt: at }),
      injuryRead: read,
      bodyPart: live.injury_body_part ?? null,
      injuryNotes: live.injury_notes ?? null,
      injuryStart: live.injury_start_date ?? null,
      newsUpdated: live.news_updated ?? p.newsUpdated,
      // The cached practice report belonged to the old tag, and so did "Inactive".
      ...(injury === p.injury ? {} : { practice: null, practiceNote: null, status: null, week: undefined }),
    })
  }
  // The same map back when nothing moved, so nothing downstream recomputes.
  return changed ? out : players
}

/** What every player actually did in each of these weeks: id -> week -> stat line (only players who played). */
export async function getWeekStats(
  season: string, weeks: number[], defenders = false, /** Told as each week arrives. */ onWeek?: () => void,
): Promise<Map<string, Record<number, Record<string, number>>>> {
  const all = await weeksRows('stats', season, weeks, defenders, onWeek)
  const out = new Map<string, Record<number, Record<string, number>>>()
  all.forEach((rows, i) => {
    for (const r of rows) {
      if (!r.stats || !((r.stats.gp ?? 0) > 0)) continue
      let p = out.get(r.player_id)
      if (!p) out.set(r.player_id, (p = {}))
      p[weeks[i]] = r.stats
    }
  })
  return out
}

/** Every week still to play: what a lineup can't be worked out without. */
export const preloadProjections = (league: Pick<League, 'season' | 'settings' | 'roster_positions'>, week: number) =>
  getWeekProjections(league.season, range(week, Math.max(week, playoffWeeks(league.settings).end)), startsDefenders(league), true)

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)

/**
 * The big downloads the lineup advice waits for: every week still to play and the season so far. The
 * tabs ask for the same ones and share these requests. Settles when they're in, or can't be had.
 */
export function preloadAdvice(league: Pick<League, 'season' | 'settings' | 'roster_positions'>, week: number): Promise<unknown> {
  return Promise.allSettled([
    preloadProjections(league, week),
    getWeekStats(league.season, range(1, week - 1), startsDefenders(league)),
  ])
}

/**
 * The weeks each NFL team played, from the same season stat rows: a bye is a week a team has
 * no one with a game. Used to count an injured player's missed games without counting byes.
 */
export async function getTeamWeeks(season: string, weeks: number[]): Promise<Map<string, Set<number>>> {
  const all = await weeksRows('stats', season, weeks, false)
  const out = new Map<string, Set<number>>()
  all.forEach((rows, i) => {
    for (const r of rows) {
      if (!r.team || !r.stats || !((r.stats.gp ?? 0) > 0)) continue
      let set = out.get(r.team)
      if (!set) out.set(r.team, (set = new Set()))
      set.add(weeks[i])
    }
  })
  return out
}

/** Every roster's line in a week's matchups: who it plays (`matchup_id`), its lineup and its points so far. Never the browser's own copy, which can be minutes old. */
export const getMatchupRows = (leagueId: string, week: number) =>
  ofLeague<MatchupRow[] | null>(leagueId, `matchups/${week}`, true).then((rows) => rows ?? [])

/** One key for a game, whichever side is named first. */
export const pairKey = (p: [number, number]) => [...p].sort((a, b) => a - b).join('-')

/** Pair up a week's matchup rows by `matchup_id`. During the playoffs a team on a bye, or out, has none. */
export function pairRows(rows: { roster_id: number; matchup_id: number | null }[]): [number, number][] {
  const byMatch = new Map<number, number[]>()
  for (const r of rows) if (r.matchup_id != null) byMatch.set(r.matchup_id, [...(byMatch.get(r.matchup_id) ?? []), r.roster_id])
  return [...byMatch.values()].filter((m) => m.length === 2).map((m) => [m[0], m[1]])
}

/**
 * The second week of a two-week round, with the first week's pairings: Sleeper leaves
 * `matchup_id` empty for everyone in it, though the same teams are still playing.
 */
export function carryPairs(rows: MatchupRow[], before: MatchupRow[] = []): MatchupRow[] {
  if (rows.some((r) => r.matchup_id != null)) return rows
  const ids = new Map(before.map((r) => [r.roster_id, r.matchup_id]))
  return rows.map((r) => ({ ...r, matchup_id: ids.get(r.roster_id) ?? null }))
}

/** A week's head-to-head pairings as roster ids; empty when the league has none that week. */
export async function getPairings(leagueId: string, week: number): Promise<[number, number][]> {
  return pairRows(await getMatchupRows(leagueId, week))
}

const bracketCache = new Map<string, { at: number; p: Promise<{ winners: BracketMatch[]; losers: BracketMatch[] }> }>()

/**
 * The league's playoff brackets (empty before Sleeper draws them). Results land in them
 * as rounds finish, so a copy is kept only five minutes. A failure isn't cached.
 */
export function getBrackets(leagueId: string): Promise<{ winners: BracketMatch[]; losers: BracketMatch[] }> {
  const hit = bracketCache.get(leagueId)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.p
  const p = Promise.all([
    ofLeague<BracketMatch[] | null>(leagueId, 'winners_bracket'),
    ofLeague<BracketMatch[] | null>(leagueId, 'losers_bracket'),
  ])
    .then(([winners, losers]) => ({ winners: winners ?? [], losers: losers ?? [] }))
    .catch((e) => {
      bracketCache.delete(leagueId)
      throw e
    })
  bracketCache.set(leagueId, { at: Date.now(), p })
  return p
}

const txCache = new Map<string, { at: number; p: Promise<RawTrade[]> }>()

/** Every completed transaction in a league this season, oldest first. A copy is good for five minutes, so a new trade shows up. */
function getTransactions(leagueId: string): Promise<RawTrade[]> {
  const hit = txCache.get(leagueId)
  let p = hit && Date.now() - hit.at < 5 * 60_000 ? hit.p : undefined
  if (!p) {
    p = Promise.all(
      Array.from({ length: 18 }, (_, i) => ofLeague<RawTrade[] | null>(leagueId, `transactions/${i + 1}`)),
    )
      .then((rounds) => {
        const seen = new Set<string>()
        return rounds
          .flatMap((r) => r ?? [])
          .filter((t) => t.status === 'complete' && !seen.has(t.transaction_id) && !!seen.add(t.transaction_id))
          .sort((a, b) => a.status_updated - b.status_updated)
      })
      .catch((e) => {
        txCache.delete(leagueId)
        throw e
      })
    txCache.set(leagueId, { at: Date.now(), p })
  }
  return p
}

/** Every roster move made in a week and the one before it, read anew. */
export const getMoves = (leagueId: string, week: number): Promise<RawTrade[]> =>
  Promise.all([week - 1, week].filter((w) => w > 0).map((w) => ofLeague<RawTrade[] | null>(leagueId, `transactions/${w}`, true))).then((all) => all.flatMap((t) => t ?? []))

export const getTrades = (leagueId: string) => getTransactions(leagueId).then((all) => all.filter((t) => t.type === 'trade'))

/** Every roster move outside a trade that let a player go: waiver and free-agent swaps, plain drops, commissioner cuts. */
export const getRosterDrops = (leagueId: string) =>
  getTransactions(leagueId).then((all) => all.filter((t) => t.type !== 'trade' && t.drops && Object.keys(t.drops).length > 0))

/** Commissioner roster moves, which is how a trade gets reversed. */
export const getCommissionerMoves = (leagueId: string) =>
  getTransactions(leagueId).then((all) => all.filter((t) => t.type === 'commissioner'))

/** Waiver claims that cost FAAB: who paid how much for whom. */
export const getWaiverClaims = (leagueId: string) =>
  getTransactions(leagueId).then((all) => all.filter((t) => t.type === 'waiver' && (t.settings?.waiver_bid ?? 0) > 0))

/** One season's draft in a league that keeps its players. */
export interface RookieDraft {
  season: string
  /** When it was finished (or is due to start). */
  at: number
  /** The first one, which filled whole rosters. */
  startup: boolean
  /** Roster id -> where its own picks fall in a round. */
  slotOf: Map<number, number>
  /** The player taken with the pick that first belonged to `from`. */
  playerAt: (round: number, from: number) => string | undefined
}

const draftCache = new Map<string, Promise<RookieDraft[]>>()
/** Drafts a league has held or set the order for. */
export function getDrafts(leagueId: string): Promise<RookieDraft[]> {
  let p = draftCache.get(leagueId)
  if (!p) {
    p = (async () => {
      const list = (await ofLeague<{ draft_id: string }[] | null>(leagueId, 'drafts')) ?? []
      return Promise.all(
        list.map(async ({ draft_id }): Promise<RookieDraft> => {
          const [d, picks] = await Promise.all([
            get<{ season: string; status: string; start_time: number | null; last_picked?: number | null; settings: { rounds: number }; slot_to_roster_id: Record<string, number> | null }>(`${API}/draft/${draft_id}`),
            get<{ round: number; draft_slot: number; player_id: string }[] | null>(`${API}/draft/${draft_id}/picks`),
          ])
          const slotOf = new Map(Object.entries(d.slot_to_roster_id ?? {}).flatMap(([slot, roster]) => (slot && roster ? [[roster, Number(slot)] as const] : [])))
          const taken = new Map((picks ?? []).map((x) => [`${x.round}.${x.draft_slot}`, x.player_id]))
          return {
            season: d.season,
            at: d.last_picked || d.start_time || Date.now(),
            startup: d.settings.rounds > 10,
            slotOf,
            playerAt: (round, from) => taken.get(`${round}.${slotOf.get(from)}`) || undefined,
          }
        }),
      )
    })()
    p.catch(() => draftCache.delete(leagueId))
    draftCache.set(leagueId, p)
    // A draft under way, or an order just set, shows up on a later visit.
    window.setTimeout(() => draftCache.delete(leagueId), 5 * 60_000)
  }
  return p
}

/** Future draft picks that have changed hands: `roster_id` is whose pick it was, `owner_id` who has it now. */
export const getTradedPicks = async (leagueId: string) =>
  (await ofLeague<{ season: string; round: number; roster_id: number; owner_id: number }[] | null>(leagueId, 'traded_picks')) ?? []

/** Who was on each roster in each of these (played) weeks: week -> roster id -> player ids. */
export async function getRosterWeeks(leagueId: string, weeks: number[]): Promise<Map<number, Map<number, Set<string>>>> {
  const all = await Promise.all(
    weeks.map((w) => ofLeague<{ roster_id: number; players: string[] | null }[] | null>(leagueId, `matchups/${w}`)),
  )
  return new Map(weeks.map((w, i) => [w, new Map((all[i] ?? []).map((r) => [r.roster_id, new Set(r.players ?? [])]))]))
}

/** Each roster's players and starters in each of these (played) weeks. */
export async function getLineupWeeks(leagueId: string, weeks: number[]): Promise<Map<number, { roster: number; players: string[]; starters: string[] }[]>> {
  const all = await Promise.all(weeks.map((w) => ofLeague<MatchupRow[] | null>(leagueId, `matchups/${w}`)))
  return new Map(weeks.map((w, i) => [w, (all[i] ?? []).map((r) => ({ roster: r.roster_id, players: r.players ?? [], starters: r.starters ?? [] }))]))
}

export function buildTeams(rosters: Roster[], users: LeagueUser[]): Team[] {
  const byId = new Map(users.map((u) => [u.user_id, u]))
  return rosters
    .map((r) => {
      const u = r.owner_id ? byId.get(r.owner_id) : undefined
      const reserve = r.reserve ?? []
      const taxi = r.taxi ?? []
      const sidelined = new Set([...reserve, ...taxi])
      return {
        rosterId: r.roster_id,
        name: u?.metadata?.team_name?.trim() || u?.display_name || `Team ${r.roster_id}`,
        ownerName: u?.display_name ?? 'Orphan',
        avatarUrl:
          u?.metadata?.avatar ?? (u?.avatar ? `https://sleepercdn.com/avatars/thumbs/${u.avatar}` : null),
        ownerIds: [r.owner_id, ...(r.co_owners ?? [])].filter(Boolean) as string[],
        active: (r.players ?? []).filter((id) => !sidelined.has(id)),
        reserve,
        taxi,
        starters: r.starters ?? [],
        record: {
          wins: r.settings?.wins ?? 0,
          losses: r.settings?.losses ?? 0,
          ties: r.settings?.ties ?? 0,
          pf: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
        },
        eliminated: r.settings?.eliminated,
      }
    })
    .sort((a, b) => a.rosterId - b.rosterId)
}

/**
 * Load it with crossOrigin, or the service worker can't keep it. The `cors` is for browsers that
 * already hold the plain URL from an ordinary request: that copy lacks the header and would be refused.
 */
export const playerThumb = (id: string, pos?: string) =>
  pos === 'DEF' || /^[A-Z]{2,3}$/.test(id)
    ? `https://sleepercdn.com/images/team_logos/nfl/${id.toLowerCase()}.png?cors`
    : `https://sleepercdn.com/content/nfl/players/thumb/${id}.jpg?cors`

export const leagueAvatar = (avatar: string | null) =>
  avatar ? `https://sleepercdn.com/avatars/thumbs/${avatar}` : null

export function scoringLabel(scoring: Record<string, number>): string {
  const rec = scoring.rec ?? 0
  const base = rec >= 1 ? 'PPR' : rec >= 0.5 ? 'Half PPR' : rec > 0 ? `${rec} PPR` : 'Standard'
  const tep = scoring.bonus_rec_te ? ` · TEP ${scoring.bonus_rec_te}` : ''
  return base + tep
}

const SOURCES: Record<string, string> = { fantasy_pros: 'FantasyPros', rotowire: 'Rotowire', rotoballer: 'RotoBaller' }
/** The league's kind and scoring: "Dynasty · PPR". */
export const leagueLabel = (l: Pick<League, 'settings' | 'scoring_settings'>) => `${Number(l.settings.type) === 2 ? 'Dynasty · ' : ''}${scoringLabel(l.scoring_settings)}`

/** "fantasy_pros" -> "FantasyPros"; unknown feeds get title-cased ("some_feed" -> "Some Feed"). */
const sourceName = (s: string | undefined) =>
  !s ? 'News' : (SOURCES[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))

const newsCache = new Map<string, { at: number; items: Promise<NewsItem[]> }>()

/**
 * Latest news blurbs for a player (Rotowire, FantasyPros) from Sleeper's own feed,
 * newest first. Cached ten minutes (less when asked: news during a game goes stale fast); a failure isn't cached.
 */
export function getPlayerNews(id: string, maxAgeMs = 10 * 60_000): Promise<NewsItem[]> {
  const hit = newsCache.get(id)
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.items
  type Raw = { metadata?: { title?: string; description?: string; analysis?: string; url?: string }; source?: string; published?: number }
  const items = get<Raw[] | null>(`https://api.sleeper.app/players/nfl/${id}/news`)
    .then((raw) =>
      (raw ?? [])
        .filter((n) => n.metadata?.title)
        .map((n) => ({
          title: n.metadata!.title!.trim(),
          description: n.metadata?.description?.trim() || null,
          analysis: n.metadata?.analysis?.trim() || null,
          url: n.metadata?.url || null,
          source: sourceName(n.source),
          published: n.published ?? 0,
        }))
        .sort((a, b) => b.published - a.published),
    )
    .catch((e) => {
      newsCache.delete(id)
      throw e
    })
  newsCache.set(id, { at: Date.now(), items })
  return items
}
