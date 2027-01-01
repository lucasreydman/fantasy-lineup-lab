import { Picker } from './Picker'
import { teamChoice } from './teamChoice'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  fallbackFaabRate, faabRate, firstUnplayed, firstWeek, gradeTrade, seasonStartFrom, splitReversed,
  stillToCome, traderRankings,
  type HistoryCtx, type TradeEval,
} from '../lib/history'
import { gradeDynasty, isDynasty, startsTwoQbs } from '../lib/dynasty'
import { gameFor, getKickoffs, type LiveWeek } from '../lib/live'
import { makeScorer, scoreStats, withLive } from '../lib/scoring'
import { playoffWeeks } from '../lib/season'
import {
  getCommissionerMoves, getProjectionsFor, getRosterDrops, getRosterWeeks, getTrades, getWaiverClaims, getWeekProjections, getWeekStats,
  getWeekTeams, startsDefenders,
} from '../lib/sleeper'
import { seasonReplacement } from '../lib/trend'
import type { League, Player, Team } from '../lib/types'
import { availabilityOn, getAbsences } from '../lib/useProjections'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { ManagerGrades } from './ManagerGrades'
import { Sheet } from './Sheet'
import { TradeCard } from './TradeCard'
import { MARKET, POINTS, UnitContext, useUnit } from './unit'
import { fmt1 } from './ui'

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

type Sort = 'new' | 'wins'

/** Trades shown at a time. */
const PAGE = 10
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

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
  const [sort, setSort] = useState<Sort>('new')
  const [focus, setFocus] = useState<string | null>(null)
  /** The trade last gone to from a report card: its details are open. */
  const [jumped, setJumped] = useState<{ id: string; n: number } | null>(null)
  const [help, setHelp] = useState(false)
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
      // The weeks after this one at the odds a hurt player is back, as everywhere else in the app.
      const now = liveRef.current
      const odds =
        currentWeek <= endWeek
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
        replacement: seasonReplacement(field, league, teams.length, season, posOf),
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
  const unit = data?.marketDay ? MARKET : POINTS
  const ranks = useMemo(() => traderRankings(trades ?? [], unit.per), [trades, unit])
  const byId = useMemo(() => new Map(teams.map((t) => [t.rosterId, t])), [teams])
  const nameOf = (rosterId: number) => byId.get(rosterId)?.name ?? `Team ${rosterId}`
  useEffect(() => {
    if (!focus) return
    document.getElementById(`trade-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
        {over && !every ? `No trades in this league in ${league.season}.` : `No trades in this league yet${every ? '' : ' this season'}.`}
        {seasons && <div className="flex justify-center">{seasons}</div>}
      </div>
    )

  const few = trades.length <= 3
  const graded = trades.filter((t) => !t.ungraded).length
  const isMine = (t: TradeEval) => t.sides.some((s) => s.rosterId === meRosterId)
  const list = trades
    .filter((t) => filter === 'all' || t.sides.some((s) => s.rosterId === filter))
    .sort((a, b) => (sort === 'new' ? b.when - a.when : b.marginNow - a.marginNow || b.when - a.when))
  // The plain list opens on your own trades; the most one-sided keep their order.
  const yoursFirst = (all: TradeEval[]) => [...all.filter(isMine), ...all.filter((t) => !isMine(t))]
  const split = sort === 'new' && filter === 'all' && trades.some(isMine) && !trades.every(isMine)
  const shown = split ? yoursFirst(list) : list
  const yours = split ? shown.filter(isMine).length : 0
  const showTeam = (id: number | 'all') => {
    setFilter(id)
    setLimit(PAGE)
  }
  const showTrades = (id: number) => {
    showTeam(id)
    window.setTimeout(() => document.getElementById('trade-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }
  const jump = (id: string) => {
    setFilter('all')
    setSort('new')
    // Far enough down the list to have its card on the page.
    setLimit(Math.max(PAGE, yoursFirst([...trades].sort((a, b) => b.when - a.when)).findIndex((t) => t.id === id) + 1))
    setJumped((was) => ({ id, n: (was?.n ?? 0) + 1 }))
    setFocus(id)
  }
  const button = 'flex min-h-10 min-w-0 items-center justify-between gap-2 rounded-full bg-panel-2 px-3.5 py-2 text-[12.5px] font-semibold ring-1 ring-line transition hover:ring-faint max-sm:flex-1'

  return (
    <UnitContext value={unit}>
      <div data-tour="history" className="space-y-7">
        <div>
          <h2 className="text-xl font-bold">Trade history</h2>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
            {trades.length} {trades.length === 1 ? 'trade' : 'trades'} {every ? 'since the league began' : over ? `in ${league.season}` : 'this season'}, judged on the day and{' '}
            {over && !unit.market ? 'on how it finished' : 'as things stand now'}.{' '}
            <button type="button" onClick={() => setHelp(true)} className="relative font-semibold text-brand after:absolute after:-inset-x-2 after:-inset-y-3 after:content-[''] hover:underline">
              How&nbsp;grades&nbsp;work
            </button>
          </p>
          {seasons}
        </div>

        {/* With one trade to go on, its own card says everything a ranking would. */}
        {graded > 1 && (
          <ManagerGrades key={String(every)} ranks={ranks} trades={trades} teams={byId} players={players} meRosterId={meRosterId} onTrades={showTrades} onJump={jump} />
        )}

        <section id="trade-list" className="scroll-mt-20 in-data-frame:scroll-mt-3">
          {trades.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h3 className="text-[18px]">
                {filter === 'all' ? 'Every trade' : filter === meRosterId ? 'Your trades' : `${nameOf(filter)}'s trades`}
                {filter !== 'all' && <span className="tabular ml-2 font-sans text-[13px] font-semibold text-faint">{list.length}</span>}
              </h3>
              {(!few || filter !== 'all') && (
                <div className="flex gap-2 max-sm:w-full">
                  <Picker<number | 'all'>
                    label="Whose trades"
                    value={filter}
                    onChange={showTeam}
                    choices={[{ value: 'all', label: 'All teams' }, ...teams.map((t) => teamChoice(t, t.rosterId === meRosterId))]}
                    className={button}
                  />
                  <Picker<Sort>
                    label="Order"
                    value={sort}
                    onChange={(s) => {
                      setSort(s)
                      setLimit(PAGE)
                    }}
                    choices={[
                      { value: 'new', label: 'Newest first' },
                      { value: 'wins', label: 'Biggest wins', note: 'The side furthest ahead now comes first' },
                    ]}
                    className={button}
                  />
                </div>
              )}
            </div>
          )}

          {shown.length === 0 && (
            <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted">No trades{filter === 'all' ? '' : filter === meRosterId ? ' by you' : ` by ${nameOf(filter)}`} yet.</div>
          )}

          <div className={`grid grid-cols-1 items-start gap-4 ${shown.length > 1 ? 'lg:grid-cols-2' : 'max-w-2xl'}`}>
            {shown.slice(0, limit).map((t, i) => (
              <Fragment key={t.id}>
                {split && (i === 0 || i === yours) && (
                  <h4 className={`font-sans text-[13px] font-semibold text-muted lg:col-span-2 ${i ? 'mt-2' : ''}`}>{i === 0 ? 'Yours' : 'Everyone else'}</h4>
                )}
                <TradeCard
                  // Gone to again, it opens again, even if it was closed by hand.
                  key={jumped?.id === t.id ? jumped.n : 0}
                  trade={t}
                  meRosterId={meRosterId}
                  players={players}
                  nameOf={nameOf}
                  currentWeek={currentWeek}
                  byId={byId}
                  focused={focus === t.id}
                  startOpen={trades.length === 1 || jumped?.id === t.id}
                />
              </Fragment>
            ))}
          </div>
          {shown.length > limit && (
            <button type="button" onClick={() => setLimit(limit + PAGE)} className="mt-4 w-full rounded-full bg-panel-3 px-4 py-2.5 text-[13px] font-semibold transition hover:bg-line">
              Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
            </button>
          )}
        </section>

        {help && (
          <Sheet title="How grades work" onClose={() => setHelp(false)}>
            <HowGradesWork data={data} league={league} over={over} endWeek={endWeek} currentWeek={currentWeek} />
          </Sheet>
        )}
      </div>
    </UnitContext>
  )
}

/** The method, in the order the page uses it: the two numbers on a trade, then the letter on a manager. */
function HowGradesWork({ data, league, over, endWeek, currentWeek }: { data: Loaded; league: League; over: boolean; endWeek: number; currentWeek: number }) {
  const u = useUnit()
  const { faab, reversed } = data
  const ungraded = data.trades.filter((t) => t.ungraded).length
  const b = (s: string) => <span className="font-semibold text-ink">{s}</span>
  const at = (points: number) => u.n(points * u.per)
  return (
    <div className="space-y-5 px-5 py-5 text-[13.5px] leading-relaxed text-muted [&_h3]:mb-1 [&_h3]:text-[16px] [&_h3]:text-ink [&_p+p]:mt-2">
      <section>
        <h3>A trade</h3>
        {u.market ? (
          <>
            <p>
              This is a dynasty league, so a trade is graded on what everything in it is worth for the years ahead, draft picks included. The best player is
              worth about 10,000. Value drops off fast, so two good players don't add up to a great one.
            </p>
            <p>
              {b('On the day')} is what each side got that week. {b('Now')} is what it's worth today. A pick that's been used counts as the player it became. A
              next-year pick is priced early, middle or late from how that team is doing. A player or pick traded on counts for what he was worth the day he
              left, and one who was dropped counts for nothing.
            </p>
            <p>
              Values are for {startsTwoQbs(league.roster_positions) ? 'leagues that can start two quarterbacks' : 'leagues that start one quarterback'}. They don't adjust for tight end bonuses. FAAB isn't counted.
              They come from{' '}
              <a href="https://github.com/dynastyprocess/data" target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                DynastyProcess
              </a>
              , worked out from expert rankings, and were last updated {dateFmt.format(Date.parse(`${data.marketDay}T12:00:00Z`))}.
            </p>
          </>
        ) : (
          <>
            <p>
              A player is worth the points he scores over the waiver-wire starter you'd play instead. {b('On the day')} is what he was projected to be worth
              for the rest of the season. {b(over ? 'Final' : 'Now')} is what he has {over ? 'really given' : 'given so far, plus what is still projected'}. A side's own number is what it got minus what it gave.
            </p>
            <p>
              Only weeks he was projected to beat that starter count (the weeks you'd have played him), good games and bad. A player dropped or traded on
              counts only while he was held, plus what he was worth the day he was traded on.
            </p>
            <p>
              {faab.rate > 0
                ? `FAAB counts too: ${
                    faab.estimated
                      ? `this league hasn't spent enough to price it from its own claims, so a dollar is valued at what it buys in leagues that have (${faab.rate.toFixed(3)} points per week of season left for this budget)`
                      : `across ${faab.claims} paid claims ($${faab.spent}) a dollar here has bought ${faab.rate.toFixed(2)} points per week of season left`
                  }, so $10 ${over ? '' : `is worth ${fmt1(10 * faab.rate * (endWeek - currentWeek + 1))} today and `}was worth ${fmt1(10 * faab.rate * endWeek)} in Week 1.`
                : 'This league has no FAAB budget to price, so FAAB in a trade is listed but not counted.'}
            </p>
          </>
        )}
      </section>
      <section>
        <h3>A manager</h3>
        <p>
          The grade is what a manager gains per trade, so making more trades doesn't rank anyone higher. It adds what the trades were worth {b('on the day')} to how
          the players have done {b('since then')}, against what they were traded for.
          {!u.market && " Injuries are taken out, so bad luck doesn't count against anyone."}
        </p>
        <p className="tabular">
          A is +{at(15)} or better, B is +{at(5)} or better, C is within {at(5)} of even, D is down to −{at(15)}, and F is below that.
        </p>
        <p>
          A trade is won or lost by {u.market ? 'a gap of at least 8% of the bigger side' : 'at least a point for every week it covers (never under 5)'}. Less than that is even. A {b('fleece')} was lopsided the day it
          was made and still is{u.market ? '' : ', even with injuries taken out'}.
        </p>
      </section>
      {(ungraded > 0 || reversed > 0) && (
        <section>
          <h3>Left out</h3>
          {ungraded > 0 && (
            <p>
              {ungraded} {ungraded === 1 ? "trade isn't" : "trades aren't"} graded, because something in {ungraded === 1 ? 'it' : 'them'} has no price{u.market ? '' : ', like a draft pick'}. {ungraded === 1 ? "It doesn't" : "They don't"} count for any manager.
            </p>
          )}
          {reversed > 0 && (
            <p>
              {reversed} more {reversed === 1 ? 'was' : 'were'} reversed by the commissioner and {reversed === 1 ? "isn't" : "aren't"} shown.
            </p>
          )}
        </section>
      )}
    </div>
  )
}
