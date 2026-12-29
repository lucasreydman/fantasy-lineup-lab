// The playoff bracket as it stands, ahead of Sleeper: it takes up to a day after a round's last game to post
// who won and set the next games. The scores already say, so they're filled in, marked `unofficial`, until it does.

import { onScore, playoffSeeds, roundOfWeek, sidesOf, standingOrder, titleGames, type Brackets } from './bracket'
import { playoffRounds } from './power'
import { buildTeams, getBrackets, getMatchupRows, getRosters } from './sleeper'
import type { BracketMatch, League, MatchupRow } from './types'
import { pointsSoFar } from './useLiveWeek'

interface Feeds {
  /** A week's points by roster. */
  points: (weeks: number[]) => Promise<Map<number, number>>
  /** Roster ids in standings order, for ties and reseeding. */
  standing: () => Promise<number[]>
}

/** Every round played before `week` settled on its scores, where Sleeper hasn't posted it. The same brackets back when there's nothing to add. */
export async function settlePlayed(brackets: Brackets, settings: Record<string, unknown>, week: number, feeds: Feeds): Promise<Brackets> {
  let out = brackets
  if (!brackets.winners.length) return out
  for (const [i, weeks] of playoffRounds(settings).entries()) {
    if (!weeks.length || weeks[weeks.length - 1] >= week) break
    const round = i + 1
    const open = (list: BracketMatch[]) => {
      const byM = new Map(list.map((m) => [m.m, m]))
      return list.filter((m) => m.r === round && m.w == null && !sidesOf(m, byM).includes(null))
    }
    if (!open(out.winners).length && !open(out.losers).length) continue
    const points = await feeds.points(weeks)
    const was = out
    out = onScore(out, settings, weeks[0], (id) => points.get(id) ?? 0)
    const reseeds = Number(settings.playoff_seed_type) === 1 && titleGames(out.winners).filter((m) => m.r === round + 1).length > 1
    const tied = open(out.winners).length > 0
    const seeds = tied || reseeds ? playoffSeeds(out.winners, await feeds.standing()) : null
    const seed = (id: number) => seeds?.get(id) ?? Infinity
    if (tied) {
      const byM = new Map(out.winners.map((m) => [m.m, m]))
      const ties = new Set(open(out.winners).map((m) => m.m))
      out = {
        ...out,
        winners: out.winners.map((m) => {
          if (!ties.has(m.m)) return m
          const [a, b] = sidesOf(m, byM) as [number, number]
          // Nothing to nothing isn't a tie: the scores aren't in.
          if (!points.get(a)) return m
          return seed(a) < seed(b) ? { ...m, w: a, l: b } : { ...m, w: b, l: a }
        }),
      }
    }
    const mark = (now: BracketMatch[], before: BracketMatch[]) => now.map((m, k) => (m.w != null && before[k].w == null ? { ...m, unofficial: weeks[weeks.length - 1] } : m))
    out = { winners: mark(out.winners, was.winners), losers: mark(out.losers, was.losers) }
    if (reseeds) out = { ...out, winners: reseed(out.winners, round, seed) }
  }
  return out
}

/** The next round's title games in a league that reseeds: the best seed left plays the worst. Untouched until every game before it is settled. */
function reseed(winners: BracketMatch[], round: number, seed: (id: number) => number): BracketMatch[] {
  const title = titleGames(winners)
  const done = title.filter((m) => m.r === round)
  const next = title.filter((m) => m.r === round + 1)
  if (!done.some((m) => m.unofficial) || done.some((m) => m.w == null)) return winners
  const byes = next.flatMap((m) => [m.t1, m.t2]).filter((t): t is number => t != null)
  const left = [...new Set([...byes, ...done.map((m) => m.w!)])].sort((a, b) => seed(a) - seed(b))
  if (left.length !== next.length * 2) return winners
  const games = next.map((m, i) => {
    const [t1, t2] = [left[i], left[left.length - 1 - i]]
    return [m.m, { ...m, t1, t2, t1_from: null, t2_from: null }] as const
  })
  const byM = new Map(games)
  return winners.map((m) => byM.get(m.m) ?? m)
}

/** Worked out once per copy of the brackets Sleeper sends. */
const settled = new WeakMap<Brackets, Map<number, Promise<Brackets>>>()

/** A league's brackets going into `week`, with the rounds already played settled. Fails when the scores needed can't be had: a guess would say the wrong teams are out. */
export async function loadBrackets(league: Pick<League, 'league_id' | 'settings'>, week: number): Promise<Brackets> {
  const id = league.league_id
  const raw = await getBrackets(id)
  let byWeek = settled.get(raw)
  if (!byWeek) settled.set(raw, (byWeek = new Map()))
  let p = byWeek.get(week)
  if (!p) {
    p = settlePlayed(raw, league.settings, week, {
      points: async (weeks) => pointsSoFar(await Promise.all(weeks.map((w) => getMatchupRows(id, w)))),
      standing: async () => standingOrder(buildTeams(await getRosters(id), [])),
    })
    byWeek.set(week, p)
    p.catch(() => byWeek.delete(week))
  }
  return p
}

/** A playoff week's rows paired up from the bracket while Sleeper hasn't paired anyone. */
export function pairFromBracket(rows: MatchupRow[], brackets: Brackets | null, settings: Record<string, unknown>, week: number): MatchupRow[] {
  const round = roundOfWeek(settings, week)
  if (!brackets || !round || rows.some((r) => r.matchup_id != null)) return rows
  const gameOf = new Map<number, number>()
  let n = 0
  for (const list of [brackets.winners, brackets.losers]) {
    const byM = new Map(list.map((m) => [m.m, m]))
    for (const m of list) {
      const [a, b] = sidesOf(m, byM)
      if (m.r !== round || a == null || b == null || gameOf.has(a) || gameOf.has(b)) continue
      n++
      gameOf.set(a, n).set(b, n)
    }
  }
  return gameOf.size ? rows.map((r) => ({ ...r, matchup_id: gameOf.get(r.roster_id) ?? null })) : rows
}
