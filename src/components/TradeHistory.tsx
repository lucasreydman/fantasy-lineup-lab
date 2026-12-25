import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  fallbackFaabRate, faabRate, firstUnplayed, firstWeek, gradeTrade, KIND_LABEL, replacementByPosition, seasonStartFrom, splitReversed,
  stillToCome, traderBoard, traderRankings,
  type HistoryCtx, type TradeEval, type TradeKind, type TradeSide,
} from '../lib/history'
import { gradeDynasty, isDynasty, pickName, startsTwoQbs } from '../lib/dynasty'
import { starterSlots } from '../lib/lineup'
import { gameFor, getKickoffs, type LiveWeek } from '../lib/live'
import { leagueStarters } from '../lib/playerRanks'
import { makeScorer, scoreStats, withLive } from '../lib/scoring'
import { playoffWeeks } from '../lib/season'
import {
  getCommissionerMoves, getProjectionsFor, getRosterDrops, getRosterWeeks, getTrades, getWaiverClaims, getWeekProjections, getWeekStats,
  getWeekTeams, startsDefenders,
} from '../lib/sleeper'
import type { League, Player, Team } from '../lib/types'
import { availabilityOn, getAbsences } from '../lib/useProjections'
import { Fold } from './Fold'
import { Who } from './bits'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { shortName } from './PlayerRow'
import { TradeMarket } from './TradeMarket'
import { TraderRankings } from './TraderRankings'
import { MARKET, PickBadge, pickLabel, pickOf, POINTS, UnitContext, useUnit, type Unit } from './unit'
import { Dots, fmt1, glue, PlayerAvatar, PosText, signed, solid, TeamAvatar } from './ui'

/** The feeds counted on the loading bar. */
const FEEDS = 5

interface Props {
  league: League
  /** The season the NFL is in, which an old league link isn't. */
  nflSeason: string
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  /** First day of Week 1 (YYYY-MM-DD), when Sleeper gave it. */
  seasonStart?: string
  meRosterId: number | null
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, new trades) should be fetched again. */
  refresh?: number
}

interface Loaded {
  trades: TradeEval[]
  /** Trades the commissioner reversed, left out of everything. */
  reversed: number
  /** What a dollar of FAAB is worth here: this league's own claims, or `estimated` from leagues that have spent enough. rate 0 = no budget. */
  faab: { rate: number; claims: number; spent: number; estimated: boolean }
  /** Dynasty leagues, graded on market value: the day today's values are from. */
  marketDay?: string
}

type LensId = 'new' | 'now' | 'fleece' | 'then' | 'flip' | 'aged' | 'winwin' | 'loselose' | 'pickups' | 'busts'

/** A way of ranking the season's trades: which ones qualify, what they're ordered by, and the number shown for it. */
interface Lens {
  id: LensId
  label: string
  /** What the ranking means, shown above the list. */
  blurb: string
  keep: (t: TradeEval) => boolean
  score: (t: TradeEval) => number
  metric: (t: TradeEval, u: Unit) => string
  /** The same in a dynasty league, where it's said differently. */
  market?: string
}

const haulFloor = (t: TradeEval) => Math.min(...t.sides.map((s) => Math.abs(s.haulMove)))
const LENSES: Lens[] = [
  { id: 'new', label: 'Newest first', blurb: 'Every trade, most recent first.', keep: () => true, score: (t) => t.when, metric: () => '' },
  {
    id: 'now', label: 'Biggest wins', blurb: 'Every deal with a winner, ranked by how far ahead that side is today.',
    keep: (t) => t.winnerNow !== null, score: (t) => t.marginNow, metric: (t, u) => `+${u.n(t.marginNow)} now`,
  },
  {
    id: 'fleece', label: 'Biggest fleeces', blurb: 'Lopsided the day they were made (four points a week or more) and still lopsided the same way with the injuries taken out, ranked by the smaller of the two gaps: no luck needed.',
    market: 'Lopsided the day they were made and still lopsided the same way, ranked by the smaller of the two gaps.',
    keep: (t) => t.kind === 'robbery', score: (t) => Math.min(t.marginThen, t.marginNow),
    metric: (t, u) => `+${u.n(t.marginThen)} on the day, +${u.n(t.marginNow)} now`,
  },
  {
    id: 'then', label: 'Most lopsided on the day', blurb: 'Ranked by the gap when the deal was made, whatever has happened since.',
    keep: (t) => t.winnerThen !== null, score: (t) => t.marginThen, metric: (t, u) => `+${u.n(t.marginThen)} on the day`,
  },
  {
    id: 'flip', label: 'Turned around', blurb: 'The side that had the better deal on the day is now behind, ranked by how far the result has swung.',
    keep: (t) => t.flipped, score: (t) => t.swing, metric: (t, u) => u.market ? `${u.n(t.swing)} swing` : `${u.n(t.swing)}-point swing`,
  },
  {
    id: 'aged', label: 'Broke one way', blurb: 'About even on the day, ranked by how far one side has pulled clear since.',
    keep: (t) => t.kind === 'aged', score: (t) => t.marginNow, metric: (t, u) => `+${u.n(t.marginNow)} now`,
  },
  {
    id: 'winwin', label: 'Best win-wins', blurb: "Both sides' players have beaten what they were dealt for, ranked by the side that gained least.",
    keep: (t) => t.mood === 'win-win', score: haulFloor, metric: (t, u) => `both up ${u.n(haulFloor(t))}+`,
  },
  {
    id: 'loselose', label: 'Worst lose-loses', blurb: "Neither side's players lived up to what they were dealt for, ranked by the side that lost least.",
    keep: (t) => t.mood === 'lose-lose', score: haulFloor, metric: (t, u) => `both down ${u.n(haulFloor(t))}+`,
  },
]
/** Rankings of the players moved, not the deals. */
const PLAYER_LENSES: { id: LensId; label: string; blurb: string; sign: 1 | -1 }[] = [
  { id: 'pickups', label: 'Best pickups', blurb: 'Players who have beaten what they were dealt for by the most.', sign: 1 },
  { id: 'busts', label: 'Biggest busts', blurb: 'Players who have fallen furthest short of what they were dealt for.', sign: -1 },
]

const KIND_COLOR: Record<TradeKind, string> = {
  robbery: 'var(--color-down)',
  held: 'var(--color-wr)',
  flipped: 'var(--color-warn)',
  aged: 'var(--color-k)',
  fizzled: 'var(--color-muted)',
  even: 'var(--color-muted)',
  ungraded: 'var(--color-muted)',
}

/** Trades shown at a time. */
const PAGE = 10
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const OTHERS = ['var(--color-wr)', 'var(--color-te)', 'var(--color-k)', 'var(--color-qb)']
/** One color a side. The accent is only ever you. */
const sideColors = (trade: TradeEval, me: number | null) => {
  let k = 0
  return trade.sides.map((s) => (s.rosterId === me ? 'var(--color-brand)' : OTHERS[k++ % OTHERS.length]))
}
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const yearFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export function TradeHistory({ league, nflSeason, teams, players, currentWeek: weekNow, seasonStart, meRosterId, live: liveWeek, refresh = 0 }: Props) {
  // Trades are graded again when a game goes final (and on the slow beat): a finished
  // game this week counts as points scored, not as a projection.
  const liveRef = useRef(liveWeek)
  useEffect(() => {
    liveRef.current = liveWeek
  }, [liveWeek])
  const finals = liveWeek?.finals ?? 0
  const gradedOnce = useRef(false)
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** Downloads in so far: the list of trades, then each feed they're judged on. */
  const [got, setGot] = useState(0)
  const [filter, setFilter] = useState<number | 'all'>('all')
  const [lensId, setLensId] = useState<LensId>('new')
  const [focus, setFocus] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)

  // The league's last week, and not a week more: once the season is past it (Week 18, the
  // NFL playoffs) every week it covers has been played and nothing is left to project.
  const endWeek = useMemo(() => playoffWeeks(league.settings).end, [league.settings])
  const currentWeek = firstUnplayed(league, nflSeason, weekNow, endWeek)
  const over = currentWeek > endWeek
  const dynasty = isDynasty(league)
  /** Dynasty leagues: every trade since the league began, not just this season's. */
  const [every, setEvery] = useState(false)
  /** How much of a dynasty league's pricing is done. */
  const [priced, setPriced] = useState(0)

  useEffect(() => {
    let live = true
    const count = <T,>(p: Promise<T>) => p.then((x) => (live && !gradedOnce.current && setGot((n) => n + 1), x))
    setGot(0)
    const inPoints = async (): Promise<Loaded> => {
      const none = { trades: [], reversed: 0, faab: { rate: 0, claims: 0, spent: 0, estimated: false } }
      const [all, moves, claims, drops] = await Promise.all([
        getTrades(league.league_id),
        getCommissionerMoves(league.league_id),
        getWaiverClaims(league.league_id).catch(() => []),
        getRosterDrops(league.league_id).catch(() => []),
      ])
      if (live && !gradedOnce.current) setGot(1)
      const { kept: raw, reversed } = splitReversed(all, moves)
      if (!raw.length) return { ...none, reversed: reversed.length }
      const ids = [...new Set([...raw, ...claims].flatMap((t) => Object.keys(t.adds ?? {})))]
      const season = range(1, endWeek)
      const defenders = startsDefenders(league)
      const past = range(1, Math.min(currentWeek - 1, endWeek))
      const [projections, stats, field, rosterWeeks, teamsByWeek, kickoffs] = await Promise.all([
        count(getProjectionsFor(ids, league.season)),
        count(getWeekStats(league.season, past, defenders)),
        // Every week, not just the ones ahead: this feed is what tells a bye from a week missed hurt.
        count(getWeekProjections(league.season, season, defenders)),
        count(getRosterWeeks(league.league_id, past).catch(() => new Map<number, Map<number, Set<string>>>())),
        getWeekTeams(league.season, season, defenders).catch(() => new Map<string, Record<number, string>>()),
        // Exact kickoffs for every week so far; without them the Sunday-kickoff rule stands in.
        count(getKickoffs(league.season, range(1, Math.min(currentWeek, endWeek))).catch(() => null)),
      ])
      // The player-by-player feed has gaps when Sleeper is refusing calls; the weekly one has the same numbers.
      if (ids.some((id) => !projections.has(id) && !field.has(id))) throw new Error('some projections are missing')
      const scoring = league.scoring_settings
      const posOf = (id: string) => players.get(id)?.pos ?? '?'
      // Replacement level from how the whole player pool projects across the whole season:
      // the archived pre-game numbers for the weeks played, today's for the rest. One bar
      // for every week of every deal, and one that barely moves from visit to visit.
      const fieldPoints = (id: string, w: number) => {
        const wk = field.get(id)?.[w]
        return wk ? scoreStats(wk.stats, scoring) : 0
      }
      const rates = [...field.keys()].map((id) => {
        const games = season.map((w) => fieldPoints(id, w)).filter((x) => x > 0)
        return { pos: posOf(id), rate: games.length ? games.reduce((s, x) => s + x, 0) / games.length : 0 }
      })
      const slots = starterSlots(league.roster_positions)
      // How many of each position the league really starts (flexes go to whoever is best), not an even split of each flex.
      const starters = new Map(
        leagueStarters({ teams: teams.length, slots, weeks: season, ids: [...field.keys()], points: fieldPoints, posOf }).map((m) => [m.pos, m.starters]),
      )
      // The weeks after this one at the odds a hurt player is back, as everywhere else in the app.
      const now = liveRef.current
      const odds =
        currentWeek < endWeek
          ? availabilityOn(
              withLive(
                makeScorer(new Map([...field, ...projections]), scoring),
                now?.week === currentWeek && now.season === league.season ? now : null,
                players,
                scoring,
              ),
              players,
              currentWeek,
              await getAbsences(league.season, currentWeek).catch(() => null),
              now,
            )
          : null
      const ctx: HistoryCtx = {
        currentWeek,
        endWeek,
        outlook: odds?.availability && ((id, w) => ({ plays: odds.availability!(id, w).plays, points: odds.proj(id, w) })),
        projected: (id, w) => {
          const wk = (projections.get(id) ?? field.get(id))?.[w]
          if (wk) return scoreStats(wk.stats, scoring)
          // No line that week: a bye if his team was off (or the weekly feed doesn't know him), otherwise he was out.
          const row = field.get(id)
          return row ? (row[w] === null ? null : 0) : wk === null ? null : 0
        },
        actual: (id, w) => {
          const line = stats.get(id)?.[w]
          return line ? scoreStats(line, scoring) : null
        },
        settled: (id) => {
          const now = liveRef.current
          if (!now || now.week !== currentWeek || now.season !== league.season) return undefined
          if (gameFor(now, id, players.get(id)?.team)?.state !== 'final') return undefined
          const line = now.stats.get(id)
          return line && (line.gp ?? 0) > 0 ? scoreStats(line, scoring) : null
        },
        replacement: replacementByPosition(rates, slots, teams.length, starters),
        kickoff: kickoffs
          ? (id, w) => kickoffs.get(w)?.get(teamsByWeek.get(id)?.[w] ?? players.get(id)?.team ?? (posOf(id) === 'DEF' ? id : '')) ?? null
          : undefined,
        posOf,
        seasonStart: seasonStart ? Date.parse(`${seasonStart}T00:00:00Z`) : seasonStartFrom(kickoffs?.get(1)?.values() ?? []),
      }

      // What FAAB bought here: each paid claim's player, counted only while the team that
      // paid for him kept him (and for the weeks ahead if he's still there).
      const holds = new Map(teams.map((t) => [t.rosterId, new Set([...t.active, ...t.reserve, ...t.taxi])]))
      const results = claims.flatMap((c) =>
        Object.entries(c.adds ?? {}).map(([id, rosterId]) => {
          const from = Math.min(firstWeek(c, id, ctx), endWeek)
          const repl = ctx.replacement(posOf(id))
          let value = 0
          for (let w = from; w <= endWeek; w++) {
            const proj = ctx.projected(id, w) ?? 0
            if (w < currentWeek) {
              // Counted like a traded player: the weeks he was projected to beat replacement, for whatever he scored.
              const a = ctx.actual(id, w)
              if (a !== null && proj > repl && rosterWeeks.get(w)?.get(rosterId)?.has(id)) value += a - repl
            } else if (holds.get(rosterId)?.has(id)) value += stillToCome(id, w, ctx)
          }
          return { bid: c.settings?.waiver_bid ?? 0, weeksLeft: endWeek - from + 1, value }
        }),
      )
      // Too little spending to price FAAB from this league's own claims: use what a dollar
      // buys in leagues that have, scaled to this budget. A few dollars in a deal then counts
      // for the point or two it's worth instead of holding up the verdict.
      const measured = faabRate(results)
      const rate = measured > 0 ? measured : fallbackFaabRate(Number(league.settings.waiver_budget) || 0)
      const graded = raw.map((t) => gradeTrade(t, { ...ctx, faabValue: (week) => rate * (endWeek - week + 1) }, raw, drops))
      return {
        trades: graded.reverse(),
        reversed: reversed.length,
        faab: { rate, claims: results.length, spent: results.reduce((s, r) => s + r.bid, 0), estimated: measured <= 0 },
      }
    }
    const load = async (): Promise<Loaded> => {
      if (!dynasty) return inPoints()
      // The points give what each player has scored since. The grades are on market value, picks included.
      const points = await inPoints().catch(() => null)
      const { trades, reversed, day } = await gradeDynasty(league, teams, every, points?.trades ?? [], (x) => live && setPriced(x))
      return { trades, reversed, marketDay: day, faab: points?.faab ?? { rate: 0, claims: 0, spent: 0, estimated: false } }
    }
    load().then(
      (loaded) => {
        if (!live) return
        gradedOnce.current = true
        setError(null)
        setData(loaded)
      },
      // A re-grade that fails leaves the trades on screen alone.
      (e: Error) => live && !gradedOnce.current && setError(e.message || 'Could not load trades'),
    )
    return () => {
      live = false
    }
  }, [league, teams, players, currentWeek, endWeek, seasonStart, attempt, finals, refresh, dynasty, every])

  const trades = data?.trades
  const board = useMemo(() => traderBoard(trades ?? []), [trades])
  const unit = data?.marketDay ? MARKET : POINTS
  const ranks = useMemo(() => traderRankings(trades ?? [], unit.per), [trades, unit])
  const byId = useMemo(() => new Map(teams.map((t) => [t.rosterId, t])), [teams])
  const nameOf = (rosterId: number) => byId.get(rosterId)?.name ?? `Team ${rosterId}`
  useEffect(() => {
    if (!focus) return
    document.getElementById(`trade-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = window.setTimeout(() => setFocus(null), 2500)
    return () => window.clearTimeout(t)
  }, [focus])

  const arrived = useArrived(!!trades)
  const canGoBack = dynasty && !!league.previous_league_id && league.previous_league_id !== '0'
  const seasons = canGoBack && (
    <div className="mt-3 flex w-fit max-w-full rounded-full bg-panel-2 p-1 ring-1 ring-line">
      {[false, true].map((on) => (
        <button
          key={String(on)}
          type="button"
          aria-pressed={every === on}
          onClick={() => {
            if (every === on) return
            gradedOnce.current = false
            setData(null)
            setPriced(0)
            setLimit(PAGE)
            setEvery(on)
          }}
          className={`min-h-9 rounded-full px-4 py-1.5 text-[13px] font-semibold transition ${every === on ? 'bg-brand text-bg' : 'text-muted hover:text-ink'}`}
        >
          {on ? 'Every season' : 'This season'}
        </button>
      ))}
    </div>
  )

  if (error)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        <p className="text-[13px] text-down">Couldn't load the trade history. Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => {
            setError(null)
            setAttempt((a) => a + 1)
          }}
          className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line"
        >
          Try again
        </button>
      </div>
    )
  if (!data || !trades || !arrived)
    return (
      <Loader
        id={every ? 'history:every' : dynasty ? 'history:dynasty' : 'history'}
        done={!!trades}
        bones={4}
        steps={[
          { says: [every ? 'Going back to your first season…' : 'Finding every trade in your league…', 'Reading the waiver claims too…'], done: got > 0 },
          { says: ["Loading what everyone was projected for, then and now…", 'Adding up what each player has scored since…', 'Checking who still has him…', ...(dynasty ? [] : ['Judging both sides of each trade…'])], done: Math.max(0, got - 1) / FEEDS },
          ...(dynasty ? [{ says: ['Pricing every player and pick on the day…', 'Seeing who each pick turned into…', 'Judging both sides of each trade…'], done: priced }] : []),
        ]}
      />
    )
  if (!trades.length)
    return (
      <div className="rounded-2xl bg-panel px-5 py-12 text-center text-[14px] text-muted ring-1 ring-transparent">
        <h2 className="sr-only">Trade history</h2>
        No trades in this league yet{every ? '' : ' this season'}.
        {seasons && <div className="flex justify-center">{seasons}</div>}
      </div>
    )

  const onTeam = (t: TradeEval) => filter === 'all' || t.sides.some((s) => s.rosterId === filter)
  const ranked = (l: Lens) => trades.filter((t) => onTeam(t) && l.keep(t)).sort((a, b) => l.score(b) - l.score(a))
  // The plain list opens on your own deals; a ranking keeps its order.
  const isMine = (t: TradeEval) => t.sides.some((s) => s.rosterId === meRosterId)
  const yoursFirst = (list: TradeEval[]) => [...list.filter(isMine), ...list.filter((t) => !isMine(t))]
  const lens = LENSES.find((l) => l.id === lensId)
  const playerLens = PLAYER_LENSES.find((l) => l.id === lensId)
  const split = lensId === 'new' && filter === 'all' && trades.some(isMine) && !trades.every(isMine)
  const shown = lens ? (split ? yoursFirst(ranked(lens)) : ranked(lens)) : []
  const yours = split ? shown.filter(isMine).length : 0
  const movers = (sign: 1 | -1) =>
    trades
      .filter(onTeam)
      .flatMap((t) => t.sides.flatMap((s) => s.gets.map((g) => ({ t, s, g, move: g.nowValue - g.thenValue }))))
      .filter((x) => (filter === 'all' || x.s.rosterId === filter) && sign * x.move >= 10 * unit.per)
      .sort((a, b) => sign * (b.move - a.move))
  const playerRows = playerLens ? movers(playerLens.sign).slice(0, 30) : []
  const count = (k: TradeKind) => trades.filter((t) => t.kind === k).length
  const { faab } = data
  const showLens = (id: LensId) => {
    setLensId(id)
    setLimit(PAGE)
  }
  const showTeam = (id: number | 'all') => {
    setFilter(id)
    setLimit(PAGE)
  }
  const pick = (id: LensId) => {
    showLens(id)
    window.setTimeout(() => document.getElementById('trade-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }
  const jump = (id: string) => {
    setFilter('all')
    setLensId('new')
    // Far enough down the list to have his card on the page.
    setLimit(Math.max(PAGE, yoursFirst([...trades].sort((a, b) => b.when - a.when)).findIndex((t) => t.id === id) + 1))
    setFocus(id)
  }
  const pname = (id: string) => {
    const pick = pickOf(id)
    return pick ? pickName(pick) : shortName(players.get(id), id)
  }
  // One card per ranking: what it ranks, how many are on it, and who tops it by how much.
  const whole = (x: number) => unit.s(x, true)
  const CAPTION: Record<string, string> = {
    now: 'Furthest ahead as things stand',
    fleece: 'Lopsided the day it was made, and still',
    then: 'Biggest gap the day it was made',
    flip: 'Behind on the day, ahead now',
    aged: 'Even on the day, tilted since',
    winwin: "Both sides' players beat what they cost",
    loselose: "Neither side's players delivered",
    pickups: 'Players who beat what they were dealt for',
    busts: 'Players who fell short of it',
  }
  const cards = [
    ...LENSES.filter((l) => l.id !== 'new').map((l) => {
      const list = ranked(l)
      const top = list[0]
      const winner = top ? (top.winnerNow ?? top.winnerThen) : null
      const both = top ? top.sides.map((x) => nameOf(x.rosterId)).join(' & ') : ''
      const lead: { who: string; value: string } | null = !top
        ? null
        : l.id === 'winwin'
          ? { who: both, value: `both ${whole(haulFloor(top))}+` }
          : l.id === 'loselose'
            ? { who: both, value: `both ${whole(-haulFloor(top))}` }
            : l.id === 'flip'
              ? { who: nameOf(top.winnerNow!), value: unit.market ? `${unit.n(top.swing)} swing` : `${Math.round(top.swing)}-pt swing` }
              : l.id === 'fleece'
                ? { who: nameOf(winner!), value: `${whole(top.marginThen)} then, ${whole(top.marginNow)} now` }
                : l.id === 'then'
                  ? { who: nameOf(top.winnerThen!), value: whole(top.marginThen) }
                  : { who: winner !== null ? nameOf(winner) : 'Even', value: whole(top.marginNow) }
      return { id: l.id, label: l.label, size: list.length, unit: 'trade', lead }
    }),
    ...PLAYER_LENSES.map((l) => {
      const list = movers(l.sign)
      const top = list[0]
      return {
        id: l.id,
        label: l.label,
        size: list.length,
        unit: 'player',
        lead: top ? { who: `${pname(top.g.id)} to ${nameOf(top.s.rosterId)}`, value: whole(top.move) } : null,
      }
    }),
  ]

  const turnaround = cards.find((c) => c.id === 'flip')?.lead

  return (
    <UnitContext value={unit}>
    <div data-tour="history" className="space-y-5">
      <div>
        <h2 className="text-xl font-bold">Trade history</h2>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
          {trades.length} {trades.length === 1 ? 'trade' : 'trades'} {every ? 'since the league began' : over ? `in ${league.season}` : 'this season'}, each graded on the day it was made and {over && !unit.market ? 'on how it finished' : 'as it stands now'}.{' '}
          {unit.market && count('ungraded') > 0 && `${count('ungraded')} ${count('ungraded') === 1 ? 'has' : 'have'} no verdict: something in ${count('ungraded') === 1 ? 'it' : 'them'} has no price. `}
          {!unit.market && count('ungraded') > 0 &&
            `${count('ungraded')} ${count('ungraded') === 1 ? 'has' : 'have'} no verdict because ${count('ungraded') === 1 ? 'it' : 'they'} moved draft picks, which aren't priced. `}
          {data.reversed > 0 &&
            `${data.reversed} more ${data.reversed === 1 ? 'was' : 'were'} reversed by the commissioner and ${data.reversed === 1 ? "isn't" : "aren't"} counted. `}
        </p>
        {seasons}
      </div>

      <Fold title="How grades work">
        {unit.market ? (
          <div className="space-y-2 text-[12.5px] leading-relaxed text-muted">
            <p>
              This is a dynasty league, so a trade is graded on what everything in it is worth for the years ahead, draft picks included. The best player is
              worth about 10,000. Value drops off fast, so two good players don't add up to a great one.
            </p>
            <p>
              <span className="font-semibold text-ink">On the day</span> is what each side got that week. <span className="font-semibold text-ink">Now</span> is what it's worth today. A pick
              that's been used counts as the player it became. A next-year pick is priced early, middle or late from how that team is doing. A player or pick
              traded on counts for what he was worth the day he left, and one who was dropped counts for nothing.
            </p>
            <p>
              Values are for {startsTwoQbs(league.roster_positions) ? 'leagues that can start two quarterbacks' : 'leagues that start one quarterback'}. They don't adjust for tight end bonuses. FAAB isn't counted.
              They come from{' '}
              <a href="https://github.com/dynastyprocess/data" target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                DynastyProcess
              </a>
              , worked out from expert rankings, and were last updated {dateFmt.format(Date.parse(`${data.marketDay}T12:00:00Z`))}.
            </p>
          </div>
        ) : (
          <p className="text-[12.5px] leading-relaxed text-muted">
            Value is points above replacement: what a player scores over the waiver-wire starter you'd play instead, counted in the
            weeks he was projected to beat that starter (the weeks you'd have played him), good games and bad. A player dropped or traded on counts only while he was held, plus what he was worth the day he was
            traded on.{' '}
            {faab.rate > 0
              ? `FAAB counts too: ${
                  faab.estimated
                    ? `this league hasn't spent enough to price it from its own claims, so a dollar is valued at what it buys in leagues that have (${faab.rate.toFixed(3)} points per week of season left for this budget)`
                    : `across ${faab.claims} paid claims ($${faab.spent}) a dollar here has bought ${faab.rate.toFixed(2)} points per week of season left`
                }, so $10 ${over ? '' : `is worth ${fmt1(10 * faab.rate * (endWeek - currentWeek + 1))} today and `}was worth ${fmt1(10 * faab.rate * endWeek)} in Week 1.`
              : 'This league has no FAAB budget to price, so FAAB in a deal is listed but not counted.'}
          </p>
        )}
      </Fold>

      <Fold
        title="Ranked lists"
        note={`Biggest wins, fleeces, turnarounds, busts and more${filter === 'all' ? '' : ` · ${nameOf(filter)}'s deals`}`}
        answer={turnaround && `Biggest turnaround: ${turnaround.who}, ${turnaround.value}`}
      >
        {/* Nine rankings: three rows of three, or pairs on a phone with the last one full width. */}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          {cards.map((c, i) => (
            <button
              key={c.id}
              type="button"
              onClick={() => pick(c.id)}
              disabled={c.size === 0}
              aria-pressed={lensId === c.id}
              className={`flex min-w-0 flex-col justify-start rounded-xl px-3.5 py-3 text-left ring-1 transition disabled:opacity-50 ${
                cards.length % 2 === 1 && i === cards.length - 1 ? 'col-span-2 lg:col-span-1' : ''
              } ${
                lensId === c.id ? 'bg-panel-2 ring-brand' : 'bg-panel ring-line hover:bg-panel-2 hover:ring-faint'
              }`}
            >
              <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2">
                <span className="min-w-0 break-words text-[13.5px] font-semibold">{c.label}</span>
                <span className="tabular text-[10.5px] whitespace-nowrap text-faint">
                  {c.size} {c.unit}
                  {c.size === 1 ? '' : 's'}
                </span>
              </span>
              <span className="mt-0.5 block w-full break-words text-[11.5px] text-muted">{CAPTION[c.id]}</span>
              <span className="mt-2 flex w-full flex-wrap items-baseline justify-between gap-x-3 border-t border-line/70 pt-2">
                {c.lead ? (
                  <>
                    <span className="min-w-0 break-words text-[12.5px]">
                      <span className="mr-1.5 text-[10.5px] font-semibold text-faint">#1</span>
                      {c.lead.who}
                    </span>
                    <span className="tabular text-[12.5px] font-semibold">{c.lead.value}</span>
                  </>
                ) : (
                  <span className="text-[12.5px] text-faint">None yet</span>
                )}
              </span>
            </button>
          ))}
        </div>
      </Fold>

      <TraderRankings
        ranks={ranks}
        teams={byId}
        meRosterId={meRosterId}
        active={filter === 'all' ? null : filter}
        onPick={(id) => showTeam(id ?? 'all')}
        onJump={jump}
      />

      <TradeMarket
        board={board}
        teams={byId}
        meRosterId={meRosterId}
        active={filter === 'all' ? null : filter}
        onPick={(id) => showTeam(id ?? 'all')}
      />

      <div id="trade-list" className="scroll-mt-20 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={lensId}
            onChange={(e) => showLens(e.target.value as LensId)}
            aria-label="Rank trades by"
            className="pill-select max-w-full rounded-full bg-brand py-2 pl-3.5 max-sm:w-full text-[12.5px] font-semibold text-bg"
          >
            {[...LENSES, ...PLAYER_LENSES].map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <select
            value={filter}
            onChange={(e) => showTeam(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            aria-label="Filter by team"
            className="pill-select max-w-full rounded-full bg-panel-2 py-2 pl-3.5 max-sm:w-full text-[12.5px] font-semibold outline-none ring-1 ring-line focus:ring-brand"
          >
            <option value="all">All teams</option>
            {teams.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.name}
              </option>
            ))}
          </select>
          <span className="text-[12px] text-faint">
            {lens ? `${shown.length} of ${trades.length} trades` : `${playerRows.length} players`}
          </span>
        </div>
        <p className="text-[12.5px] text-muted">{split ? 'Your trades, then everyone else\'s, most recent first.' : (unit.market && lens?.market) || (lens ?? playerLens)?.blurb}</p>
      </div>

      {(lens ? shown.length : playerRows.length) === 0 && (
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted ring-1 ring-transparent">
          Nothing on this list{filter !== 'all' ? ` for ${nameOf(filter)}` : ''}.
        </div>
      )}

      {playerLens && playerRows.length > 0 && (
        <ol className="overflow-hidden rounded-2xl bg-panel">
          {playerRows.map((x, i) => {
            const p = players.get(x.g.id)
            const unused = pickOf(x.g.id)
            return (
              <li key={`${x.t.id}:${x.g.id}`} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  onClick={() => jump(x.t.id)}
                  className="grid w-full grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left transition hover:bg-panel-2 sm:px-4"
                >
                  <span className="tabular text-[14px] font-bold text-muted">{i + 1}</span>
                  <span className="flex min-w-0 items-center gap-2.5">
                    {unused ? <PickBadge round={unused.round} size={30} /> : <PlayerAvatar id={x.g.id} pos={p?.pos ?? '?'} size={30} />}
                    <span className="min-w-0">
                      <span className="block break-words text-[13.5px] font-semibold">
                        {pname(x.g.id)} {!unused && <span className="text-[11px]"><PosText pos={p?.pos ?? '?'} /></span>}
                      </span>
                      <Dots className="text-[11px] text-faint">
                        <span>to {nameOf(x.s.rosterId)}</span>
                        <span>{solid((unit.market ? yearFmt : dateFmt).format(x.t.when))}</span>
                        {unit.market ? (x.g.pick && !unused ? `was a ${pickName(x.g.pick)}` : null) : x.g.games ? `${fmt1(x.g.scored)} pts in ${x.g.games} since` : 'no games since'}
                      </Dots>
                    </span>
                  </span>
                  <span className="tabular text-right leading-tight">
                    <span className={`block text-[14px] font-bold ${x.move > 0 ? 'text-up' : 'text-down'}`}>{unit.s(x.move)}</span>
                    <Dots end className="text-[10.5px] text-faint max-sm:flex-col max-sm:items-end">
                      {`${unit.n(x.g.thenValue)}\u00a0then · ${unit.n(x.g.nowValue)}\u00a0${unit.market && x.g.flip ? 'when traded' : unit.market && x.g.dropped ? 'dropped' : 'now'}`}
                    </Dots>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      )}

      {lens && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          {shown.slice(0, limit).map((t, i) => (
            <Fragment key={t.id}>
                {split && (i === 0 || i === yours) && (
                  <h3 className="font-sans text-[12px] font-semibold text-muted lg:col-span-2">{i === 0 ? 'Your trades' : 'Everyone else'}</h3>
                )}
                <TradeCard
                  trade={t}
                  meRosterId={meRosterId}
                  players={players}
                  nameOf={nameOf}
                  currentWeek={currentWeek}
                  byId={byId}
                  focused={focus === t.id}
                  rank={lens.id === 'new' ? null : i + 1}
                  metric={lens.metric(t, unit)}
                />
            </Fragment>
          ))}
        </div>
      )}
      {lens && shown.length > limit && (
        <button
          type="button"
          onClick={() => setLimit(limit + PAGE)}
          className="w-full rounded-full bg-panel-3 px-4 py-2.5 text-[13px] font-semibold hover:bg-line"
        >
          Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
        </button>
      )}
    </div>
    </UnitContext>
  )
}

function Verdict({
  label, winner, margin, nameOf, ungraded,
}: { label: string; winner: number | null; margin: number; nameOf: (id: number) => string; ungraded: boolean }) {
  const u = useUnit()
  return (
    <div className="min-w-0 flex-1 rounded-xl bg-panel-2 px-3 py-2">
      <div className="text-[12px] font-semibold text-faint">{label}</div>
      {winner === null ? (
        <div className="text-[13px] font-semibold text-muted">{ungraded ? 'No verdict' : 'Even'}</div>
      ) : (
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="min-w-0 break-words text-[13px] font-semibold">{nameOf(winner)}</span>
          <span className="tabular shrink-0 text-[12.5px] font-semibold text-up">+{u.n(margin)}</span>
        </div>
      )}
    </div>
  )
}

/** The verdict in plain words: who did what to whom, and the player that made the difference. */
/** Sets a player's id apart inside a sentence, to be shown as his face and name. */
const MARK = '\u0001'
const playerMark = (id: string) => `${MARK}${id}${MARK}`

/** The deal in words. `playerName` only appears in the detail. */
function story(
  trade: TradeEval,
  nameOf: (id: number) => string,
  playerName: (id: string) => string,
  /** Every week is played: nothing is projected any more. */
  over: boolean,
  u: Unit,
): { headline: string; detail: string } {
  const others = (winner: number) => trade.sides.filter((s) => s.rosterId !== winner).map((s) => nameOf(s.rosterId)).join(' and ')
  // The player whose value has moved furthest from what he was dealt for.
  const mover = trade.sides
    .flatMap((s) => s.gets.map((g) => ({ g, to: s.rosterId, move: g.nowValue - g.thenValue })))
    .sort((a, b) => Math.abs(b.move) - Math.abs(a.move))[0]
  const why =
    mover && Math.abs(mover.move) >= 10 * u.per
      ? ` The big mover: ${playerName(mover.g.id)}, who went to ${nameOf(mover.to)} worth ${u.n(mover.g.thenValue)} and ${over ? '' : u.market && mover.g.flip ? 'was ' : 'is '}${
          over ? 'ended up worth' : u.market && mover.g.flip ? 'worth' : mover.move > 0 ? 'now worth' : 'down to'
        } ${u.n(mover.g.nowValue)}${u.market && mover.g.flip ? ' when traded on' : ''}.`
      : ''
  const now = trade.winnerNow
  const then = trade.winnerThen
  const told = verdict()
  return { headline: told.headline, detail: told.detail + injuries() }

  /** How much of the result is players getting hurt after the deal, and what it would be without that. */
  function injuries(): string {
    const side = trade.sides.find((x) => x.rosterId === now) ?? [...trade.sides].sort((a, b) => Math.abs(b.injury) - Math.abs(a.injury))[0]
    if (!side || Math.abs(side.injury) < 10) return ''
    // The injury that explains this side's luck: one of its own players if it lost points to it, one it sent away if it gained.
    const hurt = trade.sides
      .filter((x) => (side.injury < 0 ? x.rosterId === side.rosterId : x.rosterId !== side.rosterId))
      .flatMap((x) => x.gets.map((g) => ({ g, to: x.rosterId })))
      .filter((x) => x.g.injuryLoss > 0)
      .sort((a, b) => b.g.injuryLoss - a.g.injuryLoss)[0]
    const who = hurt
      ? hurt.g.missed > 0
        ? `${playerName(hurt.g.id)} has missed ${hurt.g.missed} game${hurt.g.missed === 1 ? '' : 's'}${over ? '' : " (counting the ones he's projected to)"} since going to ${nameOf(hurt.to)}`
        : hurt.g.dropped || hurt.g.flip
          ? `${nameOf(hurt.to)} ${hurt.g.dropped ? 'dropped' : 'sold'} ${playerName(hurt.g.id)}${hurt.g.dropped ? '' : ' on'} while he was hurt`
          : `${playerName(hurt.g.id)}, now with ${nameOf(hurt.to)}, may miss games still to come`
      : ''
    const without = side.nowNet - side.injury
    const rest =
      Math.abs(without) < 5
        ? 'Take the injuries out and this is about even'
        : `Take the injuries out and ${nameOf(side.rosterId)} is ${without > 0 ? 'still up' : 'behind by'} ${u.n(Math.abs(without))}`
    return ` Luck: ${u.n(Math.abs(side.injury))} points of ${nameOf(side.rosterId)}'s ${u.s(side.nowNet)} ${
      side.injury > 0 ? 'came from' : 'were lost to'
    } injuries${who ? `; ${who}` : ''}. ${rest}.`
  }

  function verdict(): { headline: string; detail: string } {
  switch (trade.kind) {
    case 'robbery': {
      const grew = trade.marginNow > trade.marginThen * 1.25
      const shrank = trade.marginNow < trade.marginThen * 0.75
      return {
        headline: `${nameOf(now!)} fleeced ${others(now!)}`,
        detail: `It was lopsided the day it was made (+${u.n(trade.marginThen)}) and ${
          grew ? `has only got worse (+${u.n(trade.marginNow)})` : shrank ? `still is, by less (+${u.n(trade.marginNow)})` : `still is (+${u.n(trade.marginNow)})`
        }. No luck involved: ${others(now!)} lost this one at the table.${grew || shrank ? why : ''}`,
      }
    }
    case 'held':
      return {
        headline: `${nameOf(now!)} got the better of ${others(now!)}`,
        detail: `${nameOf(now!)} had the edge the day it was made (+${u.n(trade.marginThen)}) and ${
          trade.marginNow > trade.marginThen * 1.25 ? (over ? 'stretched it' : 'has stretched it') : over ? 'kept it' : 'still has it'
        } (+${u.n(trade.marginNow)}). ${
          trade.notFleece === 'small'
            ? "It wasn't lopsided when it was made, so not a fleece."
            : trade.notFleece === 'shrank'
              ? "The gap has closed since, so not a fleece."
              : "It isn't lopsided once the injuries are taken out, so not a fleece."
        }${why}`,
      }
    case 'flipped':
      return {
        headline: `${nameOf(now!)} has turned it around on ${nameOf(then!)}`,
        detail: `${nameOf(then!)} had the better deal on the day (+${u.n(trade.marginThen)}); ${nameOf(now!)} ${over ? 'finished ahead' : 'is ahead now'} (+${u.n(trade.marginNow)}).${why}`,
      }
    case 'aged':
      return {
        headline: `${nameOf(now!)} pulled ahead of ${others(now!)}`,
        detail: `A fair deal on the day. It has broken ${nameOf(now!)}'s way since (+${u.n(trade.marginNow)}).${why}`,
      }
    case 'fizzled':
      return {
        headline: 'Evened out',
        detail: `${nameOf(then!)} won it on the day (+${u.n(trade.marginThen)}), but it has washed out to level.${why}`,
      }
    case 'ungraded':
      return {
        headline: 'No verdict on this one',
        detail:
          u.market
            ? trade.ungraded === 'faab'
              ? "One side was paid in FAAB, which has no price in dynasty value, so there's no telling who won. The deal isn't on anyone's trading record."
              : "Something in this deal has no price: picks from the league's first draft, or a trade from before the values began. It isn't on anyone's trading record."
            : trade.ungraded === 'picks'
            ? "Draft picks changed hands, and a pick isn't valued here, so calling a winner from the players alone would be wrong. The players' numbers are below; the deal isn't on anyone's trading record."
            : "FAAB changed hands, and this league has spent too little of it to say what a dollar buys, so calling a winner from the players alone would be wrong. The players' numbers are below; the deal isn't on anyone's trading record.",
      }
    default:
      return { headline: 'Fair deal', detail: 'Nothing in it on the day, nothing in it now.' }
  }
  }
}

function TradeCard({
  trade, meRosterId, players, nameOf, currentWeek, byId, focused, rank, metric,
}: {
  trade: TradeEval
  meRosterId: number | null
  players: Map<string, Player>
  nameOf: (id: number) => string
  currentWeek: number
  byId: Map<number, Team>
  focused: boolean
  /** Place on the ranking being shown, and the number it's ranked on; null when the list is just chronological. */
  rank: number | null
  metric: string
}) {
  const u = useUnit()
  const over = currentWeek > trade.weeks[trade.weeks.length - 1]
  const colors = sideColors(trade, meRosterId)
  // Set apart, so a right-to-left name doesn't pull the numbers after it to its other side.
  const apart = (id: number) => `\u2068${nameOf(id)}\u2069`
  const { headline, detail } = story(trade, apart, playerMark, over, u)
  return (
    <article
      id={`trade-${trade.id}`}
      className={`min-w-0 rounded-2xl bg-panel p-4 ring-1 transition-shadow duration-500 ${focused ? 'ring-2 ring-brand' : 'ring-transparent'}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-muted">
          {rank !== null && (
            <span className="tabular shrink-0 rounded-lg bg-brand px-2 py-0.5 text-[13px] font-bold text-bg">#{rank}</span>
          )}
          <Dots>
            {rank !== null && metric ? <span className="text-ink">{metric}</span> : null}
            <span>{solid((u.market ? yearFmt : dateFmt).format(trade.when))}</span>
            {!u.market && `Week ${trade.week}`}
          </Dots>
        </div>
        <span className="flex flex-wrap gap-1.5 whitespace-nowrap">
        {trade.mood && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
              trade.mood === 'win-win' ? 'bg-up/15 text-up' : 'bg-down/15 text-down'
            }`}
          >
            {trade.mood}
          </span>
        )}
        {trade.kind !== 'even' && (
          <span
            className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
            style={{ color: KIND_COLOR[trade.kind], background: `color-mix(in srgb, ${KIND_COLOR[trade.kind]} 15%, transparent)` }}
          >
            {KIND_LABEL[trade.kind]}
          </span>
        )}
        </span>
      </header>

      <h4 className="mt-2 text-[16px] leading-snug font-bold">{headline}</h4>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        {detail.split(MARK).map((part, i) => (i % 2 ? pickOf(part) ? <span key={i} className="font-semibold text-ink">a {pickName(pickOf(part)!)}</span> : <Who key={i} id={part} players={players} /> : glue(part)))}
      </p>
      {trade.mood && (
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          <span className={`font-semibold ${trade.mood === 'win-win' ? 'text-up' : 'text-down'}`}>
            {trade.mood === 'win-win' ? 'Win-win all the same: ' : 'Lose-lose: '}
          </span>
          {trade.mood === 'win-win'
            ? "both sides' players have beaten what they were dealt for"
            : "neither side's players have lived up to what they were dealt for"}{' '}
          ({trade.sides.map((s) => `${apart(s.rosterId)} ${u.s(s.haulMove)}`).join(', ')}).
        </p>
      )}

      <div className="mt-3 flex gap-2">
        <Verdict label="On the day" winner={trade.winnerThen} margin={trade.marginThen} nameOf={nameOf} ungraded={!!trade.ungraded} />
        <Verdict label={over ? 'How it finished' : 'As it stands'} winner={trade.winnerNow} margin={trade.marginNow} nameOf={nameOf} ungraded={!!trade.ungraded} />
      </div>

      <div className="mt-3 space-y-2">
        {trade.sides.map((s, i) => (
          <SideBlock
            key={s.rosterId}
            side={s}
            result={s.result}
            ungraded={!!trade.ungraded}
            over={over}
            color={colors[i]}
            players={players}
            team={byId.get(s.rosterId)}
            name={nameOf(s.rosterId)}
            nameOf={nameOf}
          />
        ))}
      </div>

      {trade.weeks.length > 1 && <ValueChart trade={trade} currentWeek={currentWeek} colors={colors} />}
    </article>
  )
}

const RESULT = {
  won: { label: 'Winning', final: 'Won', color: 'var(--color-up)' },
  lost: { label: 'Losing', final: 'Lost', color: 'var(--color-down)' },
  even: { label: 'Level', final: 'Level', color: 'var(--color-muted)' },
}

function SideBlock({
  side, result, ungraded, over, color, players, team, name, nameOf,
}: {
  side: TradeSide
  result: keyof typeof RESULT
  /** Part of the deal has no number, so this side's net is only its players. */
  ungraded: boolean
  /** Every week is played. */
  over: boolean
  color: string
  players: Map<string, Player>
  team: Team | undefined
  name: string
  nameOf: (id: number) => string
}) {
  const u = useUnit()
  const money = `${side.faab > 0 ? '+' : '−'}$${Math.abs(side.faab)} FAAB`
  const extras = [
    ...(side.faab ? [side.faabValue ? `${money} (worth ${signed(side.faabValue, 1)})` : `${money} (not valued)`] : []),
    ...side.picks.map((p) => `+ ${p} pick (not valued)`),
  ]
  const r = RESULT[result]
  return (
    <div
      className="rounded-xl px-3 py-2.5"
      style={{
        background: `color-mix(in srgb, ${r.color} ${result === 'even' ? 0 : result === 'lost' ? 3 : 7}%, var(--color-panel-2))`,
        boxShadow: `inset 3px 0 0 ${r.color}`,
      }}
    >
      <div className="flex items-center gap-2">
        <TeamAvatar url={team?.avatarUrl ?? null} name={name} size={22} />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[13.5px] font-semibold">
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: color }} title="This side's line on the chart" />
            {name}
          </span>
          <Dots className="tabular text-[10.5px] text-faint">
            <span>on the day {u.s(side.thenNet)}</span>
            <span>{u.market ? `what they got has moved ${u.s(side.haulMove)}` : `haul ${u.s(side.haulMove)} vs. expected`}</span>
            {Math.abs(side.injury) >= 1 && <span className="text-warn">injuries {signed(side.injury, 1)}</span>}
          </Dots>
        </span>
        <span className="shrink-0 text-right leading-tight">
          <span className="block text-[9.5px] font-bold" style={{ color: r.color }}>
            {ungraded ? (u.market ? 'No verdict' : 'Players only') : over ? r.final : r.label}
          </span>
          <span className="tabular block text-[15px] font-bold" style={{ color: result === 'even' ? 'var(--color-ink)' : r.color }}>
            {u.s(side.nowNet)}
          </span>
        </span>
      </div>
      <div className="mt-2 text-[12px] font-semibold text-faint">Got</div>
      <ul className="mt-1 space-y-1">
        {side.gets.map((g) => {
          const p = players.get(g.id)
          const move = g.nowValue - g.thenValue
          const unused = pickOf(g.id)
          const left = (at?: number) => (at ? solid(yearFmt.format(at)) : '')
          return (
            <li key={g.id} className="flex items-center gap-2 text-[12.5px]">
              {unused ? <PickBadge round={unused.round} size={24} /> : <PlayerAvatar id={g.id} pos={p?.pos ?? '?'} size={24} />}
              <span className="min-w-0 flex-1">
                <span className="block break-words">
                  {unused ? (
                    pickName(unused)
                  ) : (
                    <>
                      {shortName(p, g.id)} <span className="text-[10.5px]"><PosText pos={p?.pos ?? '?'} /></span>
                    </>
                  )}
                </span>
                {u.market && (g.pick || g.games > 0) && (
                  <Dots className="tabular text-[10.5px] text-faint">
                    {g.pick && <span>{unused ? `${nameOf(g.pick.from)}'s own pick` : `was ${pickLabel(g.pick, nameOf)}`}</span>}
                    {g.games > 0 && `${fmt1(g.scored)} pts in ${g.games} ${g.flip || g.dropped ? 'while held' : 'since'}`}
                  </Dots>
                )}
                {u.market && (g.flip || g.dropped) && (
                  <Dots className="tabular text-[10.5px] text-warn">
                    {g.flip ? `traded on ${left(g.flip.at)}, worth ${u.n(g.flip.value)}` : `dropped ${left(g.dropped!)}`}
                  </Dots>
                )}
                {!u.market && <Dots className="tabular text-[10.5px] text-faint">
                  <span>{fmt1(g.thenRate)}/wk proj. then</span>
                  {g.games ? `${fmt1(g.scored)} pts in ${g.games} ${g.flip || g.dropped ? 'while held' : 'since'}` : g.flip || g.dropped ? 'no games while held' : 'no games since'}
                </Dots>}
                {!u.market && (g.flip || g.dropped || g.injuryLoss >= 1) && (
                  <Dots className="tabular text-[10.5px] text-warn">
                    {[
                      g.flip ? `flipped Wk ${g.flip.week} worth ${fmt1(g.flip.value)}` : '',
                      g.dropped ? `dropped Wk ${g.dropped}` : '',
                      g.missed > 0 ? `missed ${g.missed} game${g.missed === 1 ? '' : 's'}` : '',
                      g.injuryLoss >= 1 ? `${fmt1(g.injuryLoss)} lost to injury` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Dots>
                )}
              </span>
              <span className="tabular shrink-0 text-right text-[11px] leading-tight text-muted">
                then {u.n(g.thenValue)}
                <span className={`block font-semibold ${move >= 10 * u.per ? 'text-up' : move <= -10 * u.per ? 'text-down' : 'text-ink'}`}>
                  {u.market && g.flip ? 'when traded' : u.market && g.dropped ? 'dropped' : 'now'} {u.n(g.nowValue)}
                </span>
              </span>
            </li>
          )
        })}
        {side.gets.length === 0 && !side.faab && <li className="text-[12px] text-faint">No players</li>}
      </ul>
      {extras.length > 0 && <Dots className="mt-1.5 text-[11.5px] text-muted">{extras.join(' · ')}</Dots>}
    </div>
  )
}

/** Value each side has received, week by week: solid for games played, dashed for what's still projected. */
function ValueChart({ trade, currentWeek, colors }: { trade: TradeEval; currentWeek: number; colors: string[] }) {
  // Drawn at the width it's shown, so its text is the same size on a phone and a desktop.
  const ref = useRef<HTMLElement>(null)
  const [W, setW] = useState(260)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  const H = 124
  const pad = { l: 6, r: 36, t: 10, b: 20 }
  const n = trade.weeks.length
  const max = Math.max(1, ...trade.sides.flatMap((s) => s.curve))
  // A player started on his projection who then duds takes the line below zero.
  const min = Math.min(0, ...trade.sides.flatMap((s) => s.curve))
  // Each point sits at the end of its week; the line starts from zero at the trade.
  const x = (i: number) => pad.l + ((W - pad.l - pad.r) * i) / n
  const y = (v: number) => H - pad.b - ((H - pad.t - pad.b) * (v - min)) / (max - min)
  const played = Math.min(n, Math.max(0, currentWeek - trade.week))
  /** Where the "now" line stands, or null when the deal is all played or all to come. */
  const nowAt = played > 0 && played < n ? x(played) : null
  const path = (pts: number[], from: number, to: number) =>
    pts
      .slice(from, to + 1)
      .map((v, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)},${y(v).toFixed(1)}`)
      .join('')

  // Keep the end labels from sitting on top of each other.
  const ends = trade.sides
    .map((s, i) => ({ i, v: s.curve[n - 1], y: y(s.curve[n - 1]) }))
    .sort((a, b) => a.y - b.y)
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 12) ends[k].y = ends[k - 1].y + 12
  // Pushed below the plot: move them all back up.
  const under = Math.max(0, ends[ends.length - 1].y - (H - pad.b))
  for (const e of ends) e.y -= under

  return (
    <figure ref={ref} className="mt-3 rounded-xl bg-panel-2 px-2 pt-2 pb-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Value received by each side, week by week">
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--color-line)" />
        {played > 0 && played < n && (
          <>
            <line x1={x(played)} x2={x(played)} y1={pad.t} y2={y(0)} stroke="var(--color-faint)" strokeDasharray="2 3" />
            <text x={x(played)} y={H - 4} textAnchor="middle" fontSize="10.5" fill="var(--color-muted)">
              now
            </text>
          </>
        )}
        {/* Left out where "now" sits on top of them. */}
        {!(nowAt && nowAt - pad.l < 55) && (
          <text x={pad.l} y={H - 4} fontSize="10.5" fill="var(--color-faint)">
            Wk {trade.week}
          </text>
        )}
        {!(nowAt && W - pad.r - nowAt < 55) && (
          <text x={W - pad.r} y={H - 4} textAnchor="end" fontSize="10.5" fill="var(--color-faint)">
            Wk {trade.weeks[n - 1]}
          </text>
        )}
        {trade.sides.map((s, i) => {
          const pts = [0, ...s.curve]
          const color = colors[i]
          return (
            <g key={s.rosterId} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
              {played > 0 && <path d={path(pts, 0, played)} />}
              {played < n && <path d={path(pts, played, n)} strokeDasharray="1 4" opacity="0.85" />}
              {played > 0 && played < n && <circle cx={x(played)} cy={y(pts[played])} r="2.5" fill={color} stroke="none" />}
            </g>
          )
        })}
        {ends.map((e) => (
          <text key={e.i} x={W - pad.r + 4} y={e.y + 3} fontSize="11" fontWeight="600" fill={colors[e.i]}>
            {Math.round(e.v)}
          </text>
        ))}
      </svg>
      <figcaption className="px-1 pb-1 text-[10.5px] text-faint">
        Players' value received, running total. {played < n && 'Solid: games played. Dotted: still projected.'}
      </figcaption>
    </figure>
  )
}
