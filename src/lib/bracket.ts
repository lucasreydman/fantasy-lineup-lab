// Where a team stands once the playoffs start, read from Sleeper's own brackets: in a
// playoff game, on a bye, playing for a place after being knocked out, in the
// consolation bracket, or done.

import type { Standing, Tag } from './arrange'
import { finalPlaces, playoffRounds } from './power'
import { choppedWeek, isChopped, LAST_NFL_WEEK } from './season'
import { buildTeams } from './sleeper'
import type { BracketMatch, League, LeagueUser, Roster, Team } from './types'

export interface Brackets {
  winners: BracketMatch[]
  losers: BracketMatch[]
}

export type SeasonStatus =
  /** Before the playoffs. */
  | { kind: 'regular' }
  /** Playing this week. `title`: a game on the road to the championship (not a placement or consolation game). */
  | { kind: 'game'; bracket: 'winners' | 'losers'; title: boolean; label: string; round: number; opponent: number | null; match: number }
  /** Through to a later round without playing this week. */
  | { kind: 'bye'; label: string; nextWeek: number | null; opponent: number | null; feeder: number | null }
  /** Knocked out of the playoffs, no game this week. */
  /** `next`: a later game that's already his, e.g. for 5th place after a week off, and `nextWeek` when it starts. */
  /** `open`: the game that put him out isn't official yet. */
  | { kind: 'eliminated'; label: string; next?: string; nextWeek?: number; open?: boolean }
  /** Not in the playoff field (and no consolation game this week). */
  | { kind: 'missed'; next?: string; nextWeek?: number }
  /** The bracket is done. `place` when the winners bracket settled it. */
  | { kind: 'finished'; place: number | null }

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

/**
 * The games on the road to the title: those whose winner is headed for the `p: 1` game.
 * Sleeper marks only the last game for each place, so in a 7-team bracket the game two
 * beaten teams play to reach the fifth-place game has no `p`. It's told apart by who's in
 * it, what feeds it and what it feeds: a league that reseeds each round loses the feeding
 * links once the teams are set.
 */
export function titleGames(winners: BracketMatch[]): BracketMatch[] {
  const beaten = new Set<number | null>()
  const off = new Set<number>()
  const toPlace = new Set(winners.filter((m) => m.p && m.p !== 1).flatMap((m) => [m.t1_from?.w, m.t2_from?.w]))
  for (const m of [...winners].sort((a, b) => a.r - b.r)) {
    const fromLoss = [m.t1_from, m.t2_from].some((f) => f?.l != null || (f?.w != null && off.has(f.w)))
    if (m.p ? m.p !== 1 : fromLoss || beaten.has(m.t1) || beaten.has(m.t2) || toPlace.has(m.m)) off.add(m.m)
    if (m.l != null) beaten.add(m.l)
  }
  return winners.filter((m) => !off.has(m.m))
}

/** "Quarterfinal", "Semifinal", "Championship" by distance from the final. */
export function roundName(r: number, totalRounds: number): string {
  const left = totalRounds - r
  return left <= 0 ? 'Championship' : left === 1 ? 'Semifinal' : left === 2 ? 'Quarterfinal' : `Round ${r}`
}

/** A game's name: its round on the title path, or the place it's for. */
export function matchName(m: BracketMatch, winners: BracketMatch[], bracket: 'winners' | 'losers' = 'winners'): string {
  if (bracket === 'losers') return 'Consolation'
  if (titleGames(winners).includes(m)) return roundName(m.r, titleRounds(winners))
  if (m.p) return `${ordinal(m.p)} place game`
  const next = winners.find((x) => x.p && (x.t1_from?.w === m.m || x.t2_from?.w === m.m))
  return next ? `${ordinal(next.p!)} place semifinal` : 'Game for a lower place'
}

const titleRounds = (winners: BracketMatch[]) => Math.max(0, ...titleGames(winners).map((m) => m.r))

/**
 * The playoff round a week belongs to: 0 before the playoffs, and one past the last round
 * once they're over. Two-week rounds count as one.
 */
export function roundOfWeek(settings: Record<string, unknown>, week: number): number {
  const rounds = playoffRounds(settings)
  if (week < rounds[0][0]) return 0
  const i = rounds.findIndex((ws) => ws.includes(week))
  return i >= 0 ? i + 1 : rounds.length + 1
}

/** The two sides of a game: rosters where they're known, null where the game feeding it isn't decided. */
export function sidesOf(m: BracketMatch, byM: Map<number, BracketMatch>): [number | null, number | null] {
  const side = (t: number | null, from: BracketMatch['t1_from']) => {
    if (t != null) return t
    if (from?.w != null) return byM.get(from.w)?.w ?? null
    if (from?.l != null) return byM.get(from.l)?.l ?? null
    return null
  }
  return [side(m.t1, m.t1_from), side(m.t2, m.t2_from)]
}

/** The game a side comes from, when it isn't known yet. */
export const feederOf = (from: BracketMatch['t1_from']) => from?.w ?? from?.l ?? null

/**
 * The brackets with this round's games settled on the score, for the days before Sleeper posts
 * them. A tie stays open. In a toilet bowl (`playoff_type` 0) the losers bracket sends the lower
 * score through.
 */
export function onScore(brackets: Brackets, settings: Record<string, unknown>, week: number, scored: (rosterId: number) => number): Brackets {
  const R = roundOfWeek(settings, week)
  const settle = (list: BracketMatch[], lowWins: boolean) => {
    const byM = new Map(list.map((m) => [m.m, m]))
    return list.map((m) => {
      const [a, b] = sidesOf(m, byM)
      if (m.r !== R || m.w != null || a == null || b == null) return m
      const gap = (scored(a) - scored(b)) * (lowWins ? -1 : 1)
      return gap ? { ...m, w: gap > 0 ? a : b, l: gap > 0 ? b : a } : m
    })
  }
  return { winners: settle(brackets.winners, false), losers: settle(brackets.losers, Number(settings.playoff_type) !== 1) }
}

/** Where `rosterId` stands in `week`. */
export function seasonStatus(rosterId: number, brackets: Brackets, settings: Record<string, unknown>, week: number): SeasonStatus {
  const R = roundOfWeek(settings, week)
  const { winners, losers } = brackets
  if (R === 0 || winners.length === 0) return { kind: 'regular' }
  const total = titleRounds(winners)
  const title = titleGames(winners)
  const byW = new Map(winners.map((m) => [m.m, m]))
  const byL = new Map(losers.map((m) => [m.m, m]))
  const inWinners = winners.some((m) => m.t1 === rosterId || m.t2 === rosterId)
  const final = winners.find((m) => m.p === 1) ?? title.find((m) => m.r === total)

  if (R > playoffRounds(settings).length || (final?.w != null && R > (final?.r ?? 0))) {
    if (!inWinners) return { kind: 'missed' }
    for (const m of winners) {
      if (!m.p) continue
      if (m.w === rosterId) return { kind: 'finished', place: m.p }
      if (m.l === rosterId) return { kind: 'finished', place: m.p + 1 }
    }
    return { kind: 'finished', place: null }
  }

  const find = (list: BracketMatch[], byM: Map<number, BracketMatch>) =>
    list.find((m) => m.r === R && sidesOf(m, byM).includes(rosterId))
  const w = find(winners, byW)
  if (w) {
    const [a, b] = sidesOf(w, byW)
    return { kind: 'game', bracket: 'winners', title: title.includes(w), label: matchName(w, winners), round: R, opponent: a === rosterId ? b : a, match: w.m }
  }
  const l = find(losers, byL)
  if (l) {
    const [a, b] = sidesOf(l, byL)
    return { kind: 'game', bracket: 'losers', title: false, label: 'Consolation', round: R, opponent: a === rosterId ? b : a, match: l.m }
  }

  // Placed straight into a later round: a bye.
  const later = title.filter((m) => m.r > R && (m.t1 === rosterId || m.t2 === rosterId)).sort((x, y) => x.r - y.r)[0]
  if (later) {
    const mine = later.t1 === rosterId ? 't1' : 't2'
    const other = mine === 't1' ? later.t2 : later.t1
    const from = mine === 't1' ? later.t2_from : later.t1_from
    return {
      kind: 'bye',
      label: roundName(later.r, total),
      nextWeek: playoffRounds(settings)[later.r - 1]?.[0] ?? null,
      opponent: other,
      feeder: other == null ? feederOf(from) : null,
    }
  }
  // Out of the title race, with nothing on this week, but a game for a place still to come.
  const nextIn = (list: BracketMatch[], byM: Map<number, BracketMatch>) =>
    [...list].sort((x, y) => x.r - y.r).find((m) => m.r > R && sidesOf(m, byM).includes(rosterId))
  const w2 = nextIn(winners, byW)
  const l2 = w2 ? undefined : nextIn(losers, byL)
  const at = (w2 ?? l2) && playoffRounds(settings)[(w2 ?? l2)!.r - 1]?.[0]
  const next = at ? { next: `${w2 ? matchName(w2, winners) : 'Consolation game'} in Week ${at}`, nextWeek: at } : {}
  if (inWinners) {
    const lost = title.find((m) => m.l === rosterId)
    return { kind: 'eliminated', label: lost ? `Out in the ${roundName(lost.r, total).toLowerCase()}` : 'Out of the playoffs', ...next, ...(lost?.unofficial && { open: true }) }
  }
  return { kind: 'missed', ...next }
}

/** The last week whose playoff results are read off the scores because Sleeper hasn't posted them; null when it has. */
export const unofficialWeek = (b: Partial<Brackets> | null | undefined): number | null =>
  Math.max(0, ...[...(b?.winners ?? []), ...(b?.losers ?? [])].map((m) => m.unofficial ?? 0)) || null

/** What the asterisk stands for. */
export const unofficialNote = (week: number) => `* Based on Week ${week}'s final scores. Sleeper hasn't made the results official yet.`

export type StatusTone = 'up' | 'brand' | 'warn' | 'down' | 'muted'

/** A short pill and a line of detail for a status, e.g. "Bye" / "Semifinal in Week 16 vs the winner of A vs B". */
export function describeStatus(
  s: SeasonStatus,
  nameOf: (rosterId: number) => string,
  brackets?: Brackets,
): { pill: string; tone: StatusTone; detail: string; unofficial?: number } {
  const text = describe(s, nameOf, brackets)
  // Until Sleeper posts the results it rests on. A team that missed the playoffs, or went out earlier, is out either way.
  const rests = s.kind === 'game' ? s.bracket === 'winners' : s.kind === 'eliminated' ? !!s.open : s.kind === 'bye' || s.kind === 'finished'
  const week = rests && unofficialWeek(brackets)
  return week ? { ...text, pill: `${text.pill}*`, unofficial: week } : text
}

function describe(s: SeasonStatus, nameOf: (rosterId: number) => string, brackets?: Brackets): { pill: string; tone: StatusTone; detail: string } {
  switch (s.kind) {
    case 'regular':
      return { pill: 'Regular season', tone: 'muted', detail: '' }
    case 'game': {
      const vs = s.opponent != null ? ` vs ${nameOf(s.opponent)}` : ''
      if (s.title) return { pill: 'Playoffs', tone: 'up', detail: `${s.label}${vs}` }
      if (s.bracket === 'winners') return { pill: 'Eliminated', tone: 'down', detail: `${s.label}${vs}` }
      return { pill: 'Missed playoffs', tone: 'muted', detail: `Consolation game${vs}` }
    }
    case 'bye': {
      let vs = ''
      if (s.opponent != null) vs = ` vs ${nameOf(s.opponent)}`
      else if (s.feeder != null && brackets) {
        const byW = new Map(brackets.winners.map((m) => [m.m, m]))
        const f = byW.get(s.feeder)
        const [a, b] = f ? sidesOf(f, byW) : [null, null]
        if (a != null && b != null) vs = ` vs the winner of ${nameOf(a)} and ${nameOf(b)}`
      }
      return { pill: 'Bye', tone: 'brand', detail: `${s.label}${s.nextWeek ? ` in Week ${s.nextWeek}` : ''}${vs}` }
    }
    case 'eliminated':
      return { pill: 'Eliminated', tone: 'down', detail: `${s.label}. ${s.next ? `Next: ${s.next}` : 'Season over'}.` }
    case 'missed':
      return { pill: 'Missed playoffs', tone: 'muted', detail: s.next ? `Next: ${s.next}` : 'Season over' }
    case 'finished':
      return s.place === 1
        ? { pill: 'Champion', tone: 'warn', detail: 'Won the league' }
        : s.place === 2
          ? { pill: 'Runner-up', tone: 'brand', detail: 'Lost in the championship' }
          : s.place
            ? { pill: `${ordinal(s.place)} place`, tone: 'muted', detail: 'Season over' }
            : { pill: 'Season over', tone: 'muted', detail: '' }
  }
}

export const TONE_CLASS: Record<StatusTone, string> = {
  up: 'bg-up/15 text-up',
  brand: 'bg-brand/15 text-brand',
  warn: 'bg-warn/15 text-warn',
  down: 'bg-down/15 text-down',
  muted: 'bg-panel-3 text-muted',
}

/** Teams still in the title chase: in the winners bracket and not beaten in a title-path game. */
export function aliveTeams(winners: BracketMatch[]): Set<number> {
  const alive = new Set<number>()
  const title = titleGames(winners)
  for (const m of title) for (const t of [m.t1, m.t2]) if (t != null) alive.add(t)
  for (const m of title) if (m.l != null) alive.delete(m.l)
  return alive
}

/**
 * Can this team still win the title? In a title-path game or on a bye, and not beaten yet
 * (Sleeper can post a result before the NFL week turns over). A league whose playoffs
 * haven't started counts too: nobody's out of it.
 */
export function stillAlive(rosterId: number, status: SeasonStatus, brackets: Brackets): boolean {
  if (status.kind === 'regular') return true
  if (status.kind !== 'bye' && !(status.kind === 'game' && status.title)) return false
  return !titleGames(brackets.winners).some((m) => m.l === rosterId)
}

/** Where every team in a chopped league stands: one place below everyone who outlasted it. */
export function choppedPlaces(teams: Team[]): Map<number, number> {
  const out = (t: Team) => t.eliminated || Infinity
  return new Map(teams.map((t) => [t.rosterId, 1 + teams.filter((x) => out(x) > out(t)).length]))
}

/** The league picker's word on a chopped team. */
function choppedStatus(league: Pick<League, 'settings'>, teams: Team[], rosterId: number, over: boolean): MyLeagueStatus['text'] {
  const week = choppedWeek(league, teams.find((t) => t.rosterId === rosterId)!)
  const of = `${ordinal(choppedPlaces(teams).get(rosterId)!)} of ${teams.length}`
  if (week) return { pill: 'Chopped', tone: 'down', detail: `Out in Week ${week}, ${of}` }
  const left = teams.filter((t) => !t.eliminated).length
  if (!over) return { pill: 'Still in', tone: 'up', detail: `${left} of ${teams.length} teams left` }
  return left === 1 ? { pill: 'Champion', tone: 'warn', detail: 'Won the league' } : { pill: 'Season over', tone: 'muted', detail: of }
}

export interface SeasonResult {
  /** Finishing places, as far as they were settled. Null while the final isn't posted, or with no playoffs to settle them. */
  places: Map<number, number> | null
  champion: number | null
  /** How it ended for one team, in a few words. */
  text: string
}

/** How a season ended: who won it, and what became of `rosterId`'s team. */
export function seasonResult(rosterId: number, league: Pick<League, 'settings'>, teams: Team[], winners: BracketMatch[]): SeasonResult {
  const places = isChopped(league) ? choppedPlaces(teams) : finalPlaces(winners)
  const firsts = places ? [...places].filter(([, place]) => place === 1) : []
  const place = places?.get(rosterId)
  const of = (n: number) => `You finished ${ordinal(n)} of ${teams.length}`
  const made = winners.some((m) => m.t1 === rosterId || m.t2 === rosterId)
  const text = place
    ? place === 1 && firsts.length === 1
      ? 'You won the league'
      : of(place)
    : !winners.length
      ? of(standingOrder(teams).indexOf(rosterId) + 1)
      : made
        ? 'You made the playoffs'
        : 'You missed the playoffs'
  return { places, champion: firsts.length === 1 ? firsts[0][0] : null, text }
}

/** Playoffs under way in `week`: started, and not past the last round. */
export function inPlayoffs(settings: Record<string, unknown>, week: number): boolean {
  const round = roundOfWeek(settings, week)
  return round > 0 && round <= playoffRounds(settings).length
}

/**
 * What a team is playing for, to put leagues in order: the final, then a semifinal and so on back (a
 * bye just after a game that far from the title), then a league whose playoffs haven't started, then
 * games for a place, 3rd first, then consolation games, finished seasons by place, and last the teams
 * with nothing left.
 */
export function stage(status: SeasonStatus, alive: boolean | null, brackets: Brackets | null, settings: Record<string, unknown>): number {
  const wins = (round: number) => (brackets ? titleRounds(brackets.winners) : round) - round + 1
  switch (status.kind) {
    case 'regular':
      return 20
    case 'game': {
      if (status.title) return alive === false ? 50 : 2 * wins(status.round)
      if (status.bracket === 'losers') return 60
      // "3rd place game", "5th place semifinal"; one for a lower place has no number.
      return 30 + Math.min(19, Number.parseInt(status.label) || 19)
    }
    case 'bye':
      return status.nextWeek ? 2 * wins(roundOfWeek(settings, status.nextWeek)) + 1 : 19
    case 'finished':
      return status.place ? 60 + Math.min(19, status.place) : 80
    case 'eliminated':
      return status.next ? 50 : 80
    case 'missed':
      return 90
  }
}

/** A status as a small tag: an icon and what you're playing for in the playoffs, your seed before them. `cut`: how many teams make it. */
export function tagOf(status: SeasonStatus, alive: boolean | null, seed: number, cut: number): Tag {
  switch (status.kind) {
    case 'regular':
      return { text: `#${seed} seed`, tone: seed <= cut ? 'brand' : 'muted' }
    case 'game':
      if (status.title) return alive === false ? { icon: 'out', text: 'Eliminated', tone: 'down' } : { icon: status.label === 'Championship' ? 'trophy' : 'bracket', text: status.label, tone: 'up' }
      if (status.bracket === 'losers') return { text: 'Consolation game', tone: 'muted' }
      return { icon: 'medal', text: status.label, tone: 'brand' }
    case 'bye':
      return { icon: 'pause', text: `Bye to the ${status.label.toLowerCase()}`, tone: 'up' }
    case 'finished':
      return status.place === 1
        ? { icon: 'trophy', text: 'Champion', tone: 'warn' }
        : { icon: status.place && status.place <= 3 ? 'medal' : undefined, text: status.place === 2 ? 'Runner-up' : status.place ? `${ordinal(status.place)} place` : 'Season over', tone: status.place === 2 ? 'brand' : 'muted' }
    case 'eliminated':
      return { icon: 'out', text: 'Eliminated', tone: 'down' }
    case 'missed':
      return { icon: 'out', text: 'Missed playoffs', tone: 'muted' }
  }
}

/** What goes beside the tag: your record, then your seed and opponent in the playoffs, how it ended when it has, or points a week before them. */
export function tagDetails(status: SeasonStatus, record: string, seed: number, teams: number, points: number, nameOf: (rosterId: number) => string): string[] {
  const vs = (id: number | null) => (id != null ? [`vs ${nameOf(id)}`] : [])
  const finish = `${ordinal(seed)} of ${teams}`
  switch (status.kind) {
    case 'regular':
      return [record, `${points.toFixed(1)} pts a week`]
    case 'game':
      return [record, status.bracket === 'losers' ? finish : `#${seed} seed`, ...vs(status.opponent)]
    case 'bye':
      return [record, `#${seed} seed`, ...(status.nextWeek ? [`plays Week ${status.nextWeek}`] : []), ...vs(status.opponent)]
    case 'eliminated':
      return [record, `#${seed} seed`, status.next ? `Next: ${status.next}` : status.label]
    case 'finished':
      return [record, `#${seed} seed`]
    case 'missed':
      return [record, finish, ...(status.next ? [`Next: ${status.next}`] : [])]
  }
}

export interface MyLeagueStatus {
  /** Null when the bracket couldn't be read. */
  standing: Standing | null
  status: SeasonStatus
  /** Still in the hunt for the title. Null when the bracket couldn't be read. */
  alive: boolean | null
  /** Null in a chopped league, which has no games to win. */
  record: { wins: number; losses: number; ties: number } | null
  /** Place in the standings by record, then points for. */
  rank: number
  teams: number
  text: { pill: string; tone: StatusTone; detail: string; unofficial?: number }
}

/**
 * Where a user's team stands in a league, for the league picker: record and place, and
 * once the playoffs start, in them, on a bye, eliminated, and so on. Null when the user
 * has no team there.
 */
export async function myLeagueStatus(
  league: Pick<League, 'league_id' | 'settings'>,
  userId: string,
  week: number,
  /** The league has played its last game, whatever week the NFL is in. */
  over: boolean,
  api: {
    getRosters: (id: string) => Promise<Roster[]>
    getLeagueUsers: (id: string) => Promise<LeagueUser[]>
    /** The brackets going into a week, played rounds settled (`loadBrackets`). */
    getBrackets: (id: string, week: number) => Promise<Brackets>
  },
): Promise<MyLeagueStatus | null> {
  const [rosters, users] = await Promise.all([api.getRosters(league.league_id), api.getLeagueUsers(league.league_id)])
  const mine = rosters.find((r) => r.owner_id === userId || (r.co_owners ?? []).includes(userId))
  if (!mine) return null
  if (isChopped(league)) {
    const teams = buildTeams(rosters, users)
    const text = choppedStatus(league, teams, mine.roster_id, over)
    const place = choppedPlaces(teams).get(mine.roster_id)!
    const alive = !over && !mine.settings?.eliminated
    const me = teams.find((t) => t.rosterId === mine.roster_id)!
    const left = teams.filter((t) => !t.eliminated)
    const lasted = teams.filter((t) => t.eliminated && t.eliminated < (me.eliminated || Infinity)).length
    const weeks = me.eliminated || Number(league.settings.last_scored_leg) || week
    const tag: Tag = { icon: over && place === 1 ? 'trophy' : alive || over ? undefined : 'out', text: over && place !== 1 ? `${ordinal(place)} place` : alive ? `${left.length} teams left` : text.pill, tone: text.tone, details: [alive || over ? `${ordinal(1 + left.filter((t) => t.record.pf > me.record.pf).length)} in points` : text.detail, `${(me.record.pf / weeks).toFixed(1)} pts a week`] }
    const standing = {
      tag,
      // Two left is the final, four a semifinal.
      stage: over ? 60 + Math.min(19, place) : !alive ? 80 : left.length <= 2 ? 2 : left.length <= 4 ? 4 : 20,
      record: lasted / Math.max(1, teams.length - 1),
      // Everyone still in shares first place, so points tell them apart.
      seed: alive ? 1 + left.filter((t) => t.record.pf > me.record.pf).length : place,
      points: me.record.pf / weeks,
    }
    return { status: { kind: 'regular' }, alive, record: null, rank: place, teams: teams.length, text, standing }
  }
  const at = over ? LAST_NFL_WEEK + 1 : week
  const round = roundOfWeek(league.settings, at)
  const brackets = round > 0 ? await api.getBrackets(league.league_id, at).catch(() => null) : null
  const status: SeasonStatus = brackets ? seasonStatus(mine.roster_id, brackets, league.settings, at) : { kind: 'regular' }
  const userOf = new Map(users.map((u) => [u.user_id, u]))
  const nameOf = (rosterId: number) => {
    const r = rosters.find((x) => x.roster_id === rosterId)
    const u = r?.owner_id ? userOf.get(r.owner_id) : undefined
    return u?.metadata?.team_name?.trim() || u?.display_name || `Team ${rosterId}`
  }
  const winPts = (r: Roster) => (r.settings?.wins ?? 0) + (r.settings?.ties ?? 0) / 2
  const pf = (r: Roster) => (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100
  const rank = 1 + rosters.filter((r) => winPts(r) > winPts(mine) || (winPts(r) === winPts(mine) && pf(r) > pf(mine))).length
  const alive = over ? false : brackets ? stillAlive(mine.roster_id, status, brackets) : round > 0 ? null : true
  const { wins = 0, losses = 0, ties = 0 } = mine.settings ?? {}
  const games = wins + losses + ties
  const seeds = brackets && playoffSeeds(brackets.winners, standingOrder(buildTeams(rosters, users)))
  const seed = seeds?.get(mine.roster_id) ?? rank
  const text = describeStatus(status, nameOf, brackets ?? undefined)
  // A league that also plays the median counts two games a week.
  const points = games ? pf(mine) / (Number(league.settings.league_average_match) === 1 ? games / 2 : games) : 0
  const standing = round > 0 && !brackets ? null : {
    tag: games
      ? { ...tagOf(status, alive, seed, Number(league.settings.playoff_teams) || 6), details: tagDetails(status, `${wins}-${losses}${ties ? `-${ties}` : ''}`, seed, rosters.length, points, nameOf), unofficial: !!text.unofficial }
      : undefined,
    stage: stage(status, alive, brackets, league.settings),
    record: games ? (wins + ties / 2) / games : 0,
    seed,
    points,
  }
  return {
    status,
    standing,
    alive,
    record: { wins: mine.settings?.wins ?? 0, losses: mine.settings?.losses ?? 0, ties: mine.settings?.ties ?? 0 },
    rank,
    teams: rosters.length,
    text,
  }
}

/**
 * Playoff seeds from Sleeper's winners bracket: the teams that skip the first round are
 * the top seeds, then the rest, each group in standings order (`standing`: record, then
 * points for). Sleeper's game order isn't the seed order (it can list the 6 seed first),
 * so it isn't used. Null when the bracket isn't drawn yet.
 */
export function playoffSeeds(winners: BracketMatch[], standing: number[]): Map<number, number> | null {
  const title = titleGames(winners)
  if (!title.length) return null
  const first = Math.min(...title.map((m) => m.r))
  const opening = new Set(
    title.filter((m) => m.r === first).flatMap((m) => [m.t1, m.t2]).filter((t): t is number => t != null),
  )
  // A later-round team that won its way there is in the opening round too, so it isn't counted as a bye.
  const byes = [...new Set(title.filter((m) => m.r > first).flatMap((m) => [m.t1, m.t2]))].filter(
    (t): t is number => t != null && !opening.has(t),
  )
  const order = (ids: number[]) => [...ids].sort((a, b) => standing.indexOf(a) - standing.indexOf(b))
  return new Map([...order(byes), ...order([...opening])].map((t, i) => [t, i + 1]))
}

/** Standings order by roster id: record, then points for (Sleeper's default). */
export function standingOrder(teams: { rosterId: number; record: { wins: number; ties: number; pf: number } }[]): number[] {
  return [...teams]
    .sort((a, b) => b.record.wins + b.record.ties / 2 - (a.record.wins + a.record.ties / 2) || b.record.pf - a.record.pf)
    .map((t) => t.rosterId)
}

/**
 * How much each remaining week counts for a team: the chance it's still playing a game
 * that matters then. Before the playoffs every week counts. In the title chase, this
 * round counts in full (a bye week not at all), and each later round at the chance of
 * having won every game before it. Out of the title chase, only a game this week counts
 * (a placement or consolation game), and nothing after; with this week off, the next one already set.
 */
export function survivalWeights(opts: {
  weeks: number[]
  settings: Record<string, unknown>
  currentWeek: number
  status: SeasonStatus | null
  /** Chance of winning this week's game, live where games have started. */
  currentWin: number | null
  /** Chance of winning a later round, from that round's first week. */
  futureWin: (week: number) => number
}): Map<number, number> {
  const { weeks, settings, currentWeek, status } = opts
  const out = new Map(weeks.map((w) => [w, 1]))
  if (!status || status.kind === 'regular') return out
  const rounds = playoffRounds(settings)
  const roundOf = (w: number) => rounds.findIndex((ws) => ws.includes(w))
  const R = roundOf(currentWeek)
  if (status.kind !== 'game' && status.kind !== 'bye') {
    const at = status.kind !== 'finished' && status.nextWeek ? roundOf(status.nextWeek) : null
    for (const w of weeks) out.set(w, roundOf(w) === at ? 1 : 0)
    return out
  }
  if (status.kind === 'game' && !status.title) {
    for (const w of weeks) out.set(w, roundOf(w) === R ? 1 : 0)
    return out
  }
  let alive = 1
  for (let r = R; r < rounds.length; r++) {
    const playing = !(r === R && status.kind === 'bye')
    for (const w of rounds[r]) if (out.has(w)) out.set(w, playing ? alive : 0)
    if (!playing) continue
    alive *= r === R ? (opts.currentWin ?? 0.5) : opts.futureWin(rounds[r][0])
  }
  for (const w of weeks) if (roundOf(w) < 0) out.set(w, 0)
  return out
}
