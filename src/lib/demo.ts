import { DEMO_ID } from './demoId'
import { optimizeLineup, starterSlots } from './lineup'
import { mulberry32 } from './power'
import { scoreStats } from './scoring'
import { roundRobin } from './season'
import { fetchWeekStats, getWeekRows, getWeekStats, type StatRow } from './sleeper'
import type { BracketMatch, League, LeagueUser, MatchupRow, Player, RawTrade, Roster } from './types'

export { DEMO_ID }

const PPR: Record<string, number> = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2,
  rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 1, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2,
  fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50p: 5, xpm: 1, xpmiss: -1,
  sack: 1, int: 2, fum_rec: 2, def_td: 6, safe: 2, blk_kick: 2, st_td: 6, ff: 1,
  pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1,
  pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4,
}

const NAMES = [
  'You (Demo)', 'Gridiron Gurus', 'Waiver Wire Wizards', 'Fourth & Long', 'Bye Week Blues',
  'Hail Marys', 'Red Zone Rascals', 'Pick Six Pack', 'Sunday Scaries', 'The Taxi Squad',
]

const POSITIONS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN']
const SLOTS = starterSlots(POSITIONS)
const ROUNDS = 14
const LAST_REGULAR = 14
const DAY = 86_400_000
/** Out of season the demo is this week of the last finished one: records, trades to grade and a playoff race. */
const REPLAY_WEEK = 10
/** Tags that keep a player out of a lineup. */
const OUT = new Set(['Out', 'Doubtful', 'IR', 'PUP', 'Sus', 'NA'])

/** The deals: two draft slots, and the rounds of the picks each side has now that were the other's before. */
const DEALS = [
  { sides: [0, 1], rounds: [[3], [3]] },
  { sides: [2, 3], rounds: [[1, 8], [2, 5]] },
  { sides: [4, 5], rounds: [[4], [2]] },
]

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const r2 = (x: number) => Math.round(x * 100) / 100
const adpOf = (r: StatRow) => r.stats?.adp_dd_ppr ?? 999
const pointsOf = (r: StatRow | undefined) => (r?.opponent && r.stats ? scoreStats(r.stats, PPR) : 0)

interface Demo {
  league: League
  users: LeagueUser[]
  rosters: Roster[]
  meId: string
  brackets: { winners: BracketMatch[]; losers: BracketMatch[] }
  trades: RawTrade[]
  matchups: (week: number) => Promise<MatchupRow[]>
}

let built: Promise<Demo> | null = null

/** Told how many weeks of stats are in, of how many. */
export type WeeksIn = (got: number, of: number) => void

/** The demo league for a week, built from the NFL's real players, projections and scores. No week (the season isn't on): a replay. */
export function buildDemo(season: string, week: number | null, onWeek?: WeeksIn): Promise<Demo> {
  built = week === null ? replayLast(season, onWeek) : build(season, week, false, onWeek)
  return built
}

/** Week 10 again, from this season if it got that far, else the one before. */
async function replayLast(season: string, onWeek?: WeeksIn): Promise<Demo> {
  const played = await getWeekStats(season, [REPLAY_WEEK]).catch(() => null)
  return build(played?.size ? season : String(Number(season) - 1), REPLAY_WEEK, true, onWeek)
}

/** The players as they stood in a replayed week: on that week's teams, without today's injuries and news. */
export async function asReplayed(players: Map<string, Player>, season: string, week: number): Promise<Map<string, Player>> {
  const teams = new Map((await getWeekRows(season, week)).map((r) => [r.player_id, r.team]))
  return new Map(
    [...players].map(([id, p]) => [
      id,
      {
        ...p, team: teams.get(id) ?? p.team, injury: null, status: null, practice: null, practiceNote: null,
        bodyPart: null, injuryNotes: null, injuryStart: null, newsUpdated: null, week: undefined,
      },
    ]),
  )
}

/** What Sleeper would answer for the demo league: `path` is what follows /league/<id>/ in its API. */
export async function demoReply(path: string): Promise<unknown> {
  if (!built) throw new Error('The demo league is not open')
  const demo = await built
  const [what, n] = path.split('/')
  if (what === 'matchups') return demo.matchups(Number(n))
  if (what === 'transactions') return demo.trades.filter((t) => t.leg === Number(n))
  return what === 'winners_bracket' ? demo.brackets.winners : demo.brackets.losers
}

/**
 * A 10-team PPR league snake-drafted by ADP, so the tool can be tried without a Sleeper
 * account. The draft goes by the last two finished weeks (two, as a team on its bye has no
 * ADP), whose numbers no longer move: the rosters are the same all week. Only Week 1 has to
 * go by its own. The results so far are what these teams would really have scored. Before
 * the new season's ADP is out, it's a replay of last season: that week's scores and today's
 * injury tags are left out.
 */
async function build(season: string, week: number, replay = false, onWeek?: WeeksIn): Promise<Demo> {
  const load = (w: number) => getWeekRows(season, w).catch(() => [] as StatRow[])
  const played = range(1, week - 1)
  let got = 0
  const [now, stats, ...before] = await Promise.all([load(week), getWeekStats(season, played, false, () => onWeek?.(++got, played.length)), ...played.slice(-2).reverse().map(load)])
  const drafted = new Map<string, StatRow>()
  const finished = before.flat()
  for (const r of finished.length ? finished : now) {
    const old = drafted.get(r.player_id)
    if (!old || (!old.opponent && r.opponent)) drafted.set(r.player_id, r)
  }
  const rows = [...drafted.values()]
  const posOf = (id: string) => drafted.get(id)?.player?.position ?? '?'
  const skill = rows
    .filter((r) => adpOf(r) < 999 && ['QB', 'RB', 'WR', 'TE'].includes(posOf(r.player_id)))
    .sort((a, b) => adpOf(a) - adpOf(b))
  if (skill.length < NAMES.length * ROUNDS) {
    if (replay) throw new Error('Could not load demo projections')
    return build(String(Number(season) - 1), REPLAY_WEEK, true, onWeek)
  }

  const picks: string[][] = NAMES.map(() => [])
  const counts = NAMES.map(() => ({ QB: 0, TE: 0 }) as Record<string, number>)
  const taken = new Set<string>()
  for (let round = 0; round < ROUNDS; round++) {
    for (let k = 0; k < picks.length; k++) {
      const t = round % 2 === 0 ? k : picks.length - 1 - k
      const pick = skill.find((r) => {
        const p = posOf(r.player_id)
        return !taken.has(r.player_id) && !((p === 'QB' || p === 'TE') && counts[t][p] >= 2)
      })
      if (!pick) continue
      taken.add(pick.player_id)
      picks[t].push(pick.player_id)
      counts[t][posOf(pick.player_id)]++
    }
  }
  for (const p of ['K', 'DEF']) {
    const best = rows.filter((r) => posOf(r.player_id) === p).sort((a, b) => pointsOf(b) - pointsOf(a))
    picks.forEach((ids, t) => best[t] && ids.push(best[t].player_id))
  }

  const lineup = (ids: string[], points: (id: string) => number) =>
    optimizeLineup(SLOTS, ids.map((id) => ({ id, positions: [posOf(id)], points: points(id) }))).slots.map((s) => s.playerId ?? '0')

  // Three trades, a few weeks apart, each on a Wednesday (so it counts from that week on).
  const trades: RawTrade[] = DEALS.map(({ sides, rounds }, i) => {
    const leg = Math.ceil((Math.min(week, LAST_REGULAR) * (i + 1)) / 4)
    // Before the season there's been no Week 1 yet: a deal isn't dated in the future.
    const at = Math.min(Date.now(), seasonStart(season) + (leg - 1) * 7 * DAY + 18 * 3_600_000)
    const moved = sides.flatMap((t, s) => rounds[s].map((round) => [picks[t][round], t + 1, sides[1 - s] + 1] as const))
    return {
      transaction_id: `demo-trade-${i}`, type: 'trade', status: 'complete', status_updated: at, created: at, leg,
      roster_ids: sides.map((t) => t + 1),
      adds: Object.fromEntries(moved.map(([id, to]) => [id, to])),
      drops: Object.fromEntries(moved.map(([id, , from]) => [id, from])),
      draft_picks: [], waiver_budget: [],
    }
  })
  /** A team's players in a week, with the trades still to come then undone. */
  const rosterIn = (t: number, w: number) => {
    let ids = picks[t]
    for (const x of [...trades].reverse()) {
      if (x.leg <= w || !x.roster_ids.includes(t + 1)) continue
      ids = [...ids.filter((id) => x.adds![id] !== t + 1), ...Object.keys(x.drops!).filter((id) => x.drops![id] === t + 1)]
    }
    return ids
  }

  // The weeks played: each team's best lineup going in, from whoever played, and what it scored.
  const past = new Map(
    played.map((w) => [
      w,
      picks.map((_, t): MatchupRow => {
        const players = rosterIn(t, w)
        const scored = Object.fromEntries(players.map((id) => [id, scoreStats(stats.get(id)?.[w] ?? {}, PPR)]))
        const starters = lineup(players.filter((id) => stats.get(id)?.[w]), (id) => pointsOf(drafted.get(id)))
        return { roster_id: t + 1, matchup_id: null, starters, players, players_points: scored, points: total(starters, scored) }
      }),
    ]),
  )
  const scoreOf = (rosterId: number, w: number) => past.get(w)?.[rosterId - 1].points ?? 0

  // Week 18 is only a fantasy week if the playoffs run through it.
  const start = week > 17 ? 16 : 15
  const { me, order, table, brackets } = findSeason(week, start, scoreOf)

  // The lineups set for this week. Yours has one mistake in it, and a healthy player in the IR slot.
  const line = new Map((now.some((r) => r.opponent) ? now : rows).map((r) => [r.player_id, r]))
  const tag = (id: string) => (replay ? null : line.get(id)?.player?.injury_status)
  const points = (id: string) => (OUT.has(tag(id) ?? '') ? 0 : pointsOf(line.get(id)))
  const sum = (ids: string[]) => ids.reduce((s, id) => s + points(id), 0)
  const rosters: Roster[] = picks.map((all, t) => {
    let starters = lineup(all, points)
    let reserve: string[] = []
    if (t === me) {
      const spare = all.slice(7, ROUNDS).find((id) => !starters.includes(id) && points(id) > 0 && !tag(id))
      if (spare) reserve = [spare]
      const active = all.filter((id) => id !== spare)
      // One who should start sits: your earliest pick at back or receiver whose place on the bench costs something real.
      const empty = (ids: string[]) => ids.filter((id) => id === '0').length
      const benched = all
        .filter((id) => starters.includes(id) && ['RB', 'WR'].includes(posOf(id)))
        .map((id) => lineup(active.filter((x) => x !== id), points))
        .filter((set) => empty(set) === empty(starters))
        .map((set) => ({ set, cost: sum(starters) - sum(set) }))
      starters = (benched.slice(2).find((x) => x.cost >= 3) ?? benched.sort((x, y) => y.cost - x.cost)[0])?.set ?? starters
    }
    const { wins, losses, ties, pf } = table.get(t + 1)!
    return {
      roster_id: t + 1, owner_id: `demo-${(t - me + picks.length) % picks.length}`, players: all, starters, reserve, taxi: [],
      settings: { wins, losses, ties, fpts: Math.floor(pf), fpts_decimal: Math.round((pf % 1) * 100) },
    }
  })

  const league: League = {
    league_id: DEMO_ID,
    name: 'Demo League (10-team PPR)',
    season,
    avatar: null,
    total_rosters: picks.length,
    roster_positions: POSITIONS,
    scoring_settings: PPR,
    ...(replay ? { replay: week } : {}),
    settings: { playoff_week_start: start, playoff_teams: 6, reserve_slots: 1, taxi_slots: 0 },
  }
  const users: LeagueUser[] = NAMES.map((n, i) => ({
    user_id: `demo-${i}`,
    display_name: n,
    avatar: null,
    metadata: { team_name: n },
  }))

  const matchups = async (w: number): Promise<MatchupRow[]> => {
    const pairs = w < start ? roundRobin(order, w) : gamesIn(brackets, w - start + 1)
    // This week's scores move with the games.
    const live = w === week ? new Map((replay ? [] : await fetchWeekStats(season, w)).map((r) => [r.player_id, r.stats ?? {}])) : null
    return rosters.map((r, t) => {
      const at = pairs.findIndex((p) => p.includes(r.roster_id))
      const matchup_id = at < 0 ? null : at + 1
      const row = past.get(w)?.[t]
      if (row) return { ...row, matchup_id }
      const scored = Object.fromEntries((live ? r.players! : []).map((id) => [id, scoreStats(live!.get(id) ?? {}, PPR)]))
      const starters = live ? r.starters : []
      return { roster_id: r.roster_id, matchup_id, starters, players: r.players, players_points: scored, points: total(starters!, scored) }
    })
  }
  return { league, users, rosters, meId: 'demo-0', brackets, trades, matchups }
}

const total = (starters: string[], scored: Record<string, number>) => r2(starters.reduce((s, id) => s + (scored[id] ?? 0), 0))

/** The Wednesday after Labor Day, when Week 1 starts. */
function seasonStart(season: string): number {
  const sep1 = Date.UTC(Number(season), 8, 1)
  return sep1 + (((8 - new Date(sep1).getUTCDay()) % 7) + 2) * DAY
}

/** The pairs playing in a playoff round, as far as they're known. */
const gamesIn = ({ winners, losers }: Demo['brackets'], round: number) =>
  [...winners, ...losers].filter((m) => m.r === round && m.t1 && m.t2).map((m) => [m.t1!, m.t2!])

interface Line { wins: number; losses: number; ties: number; pf: number }
type ScoreOf = (rosterId: number, week: number) => number

/**
 * A schedule, and which of the teams that traded is yours. The scores are real, so not every
 * schedule leaves you with something to play for: take the first one that has you in the
 * race, or once the playoffs start, playing for the title this week.
 */
function findSeason(week: number, start: number, scoreOf: ScoreOf) {
  const ids = range(1, NAMES.length)
  let first: ReturnType<typeof tryOne> | null = null
  const tryOne = (me: number, seed: number) => {
    const rand = mulberry32(seed)
    const order = ids.map((id) => ({ id, at: rand() })).sort((a, b) => a.at - b.at).map((x) => x.id)
    const table = standings(order, Math.min(week, start) - 1, scoreOf)
    const ranked = [...ids].sort((a, b) => {
      const [x, y] = [table.get(a)!, table.get(b)!]
      return y.wins + y.ties / 2 - (x.wins + x.ties / 2) || y.pf - x.pf
    })
    const brackets = week < start ? { winners: [], losers: [] } : drawBrackets(ranked, week, start, scoreOf)
    return { me, order, table, brackets, place: ranked.indexOf(me + 1) + 1 }
  }
  for (let seed = 1; seed <= 100; seed++)
    for (let me = 0; me < DEALS.length * 2; me++) {
      const s = tryOne(me, seed)
      first ??= s
      const playing = s.brackets.winners.some((m) => m.r === week - start + 1 && (m.p ?? 1) === 1 && [m.t1, m.t2].includes(me + 1))
      if (week < start ? s.place >= 2 && s.place <= 6 : playing) return s
    }
  return first!
}

function standings(order: number[], through: number, scoreOf: ScoreOf): Map<number, Line> {
  const table = new Map(order.map((id) => [id, { wins: 0, losses: 0, ties: 0, pf: 0 }]))
  for (const w of range(1, through))
    for (const pair of roundRobin(order, w))
      pair.forEach((id, i) => {
        const [mine, theirs] = [scoreOf(id, w), scoreOf(pair[1 - i], w)]
        const line = table.get(id)!
        line[mine > theirs ? 'wins' : mine < theirs ? 'losses' : 'ties']++
        line.pf = r2(line.pf + mine)
      })
  return table
}

/** Six teams play for the title (the top two sit out the first round) and four for nothing, the way Sleeper draws it. */
function drawBrackets(seeds: number[], week: number, start: number, scoreOf: ScoreOf): Demo['brackets'] {
  const game = (m: number, r: number, t1: number | null, t2: number | null, more: Partial<BracketMatch> = {}): BracketMatch => {
    const w = start + r - 1
    const done = t1 && t2 && w < week
    const won = done && scoreOf(t1, w) >= scoreOf(t2, w)
    return { m, r, t1, t2, w: done ? (won ? t1 : t2) : null, l: done ? (won ? t2 : t1) : null, ...more }
  }
  const a = game(1, 1, seeds[3], seeds[4])
  const b = game(2, 1, seeds[2], seeds[5])
  const c = game(3, 2, seeds[0], a.w, { t2_from: { w: 1 } })
  const d = game(4, 2, seeds[1], b.w, { t2_from: { w: 2 } })
  const fifth = game(5, 2, a.l, b.l, { p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } })
  const final = game(6, 3, c.w, d.w, { p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } })
  const third = game(7, 3, c.l, d.l, { p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } })
  const x = game(1, 1, seeds[6], seeds[9])
  const y = game(2, 1, seeds[7], seeds[8])
  return {
    winners: [a, b, c, d, fifth, final, third],
    losers: [
      x,
      y,
      game(3, 2, x.w, y.w, { p: 1, t1_from: { w: 1 }, t2_from: { w: 2 } }),
      game(4, 2, x.l, y.l, { p: 3, t1_from: { l: 1 }, t2_from: { l: 2 } }),
    ],
  }
}
