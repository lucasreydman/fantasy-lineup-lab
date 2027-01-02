import { Fragment, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { tagOf } from '../lib/flags'
import { starterSlots } from '../lib/lineup'
import { posFilters } from '../lib/posFilter'
import {
  chanceToPlay, edgeReliability, liveReliability, rankPlayers, returnOdds, type PlayerRank, type PlayerRankings, type PositionMath, type ReturnOdds,
} from '../lib/playerRanks'
import { gameLabel, type LiveWeek } from '../lib/live'
import { weekNumbers, type ProjectionMode } from '../lib/scoring'
import { playoffWeeks, tradesOpen } from '../lib/season'
import type { League, Player, Team } from '../lib/types'
import { useLeagueBoard, type LeagueBoard } from '../lib/useProjections'
import type { SharedPickups } from '../lib/trade'
import { weatherAt } from '../lib/lazer'
import { BoardSheet, opponentOf } from './BoardSheet'
import { WeatherMark } from './Weather'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { shortName } from './PlayerRow'
import { useLongTerm } from '../lib/useLongTerm'
import { LongTermPlayers } from './LongTerm'
import { useCompare } from '../lib/compare'
import { CompareSwitch, VsSleeper } from './Compare'
import { ValueTrends } from './ValueTrends'
import { HeadToHead } from './HeadToHead'
import { NoNumbers } from './NoNumbers'
import { ProjectionNote } from './ProjectionNote'
import { LostForGood, Who } from './bits'
import { plainError } from '../lib/links'
import { Dots, fmt1, gainOf, GradeChip, InjuryTag, PlayerAvatar, posColor, PosText, PracticeNote, signed, solid, TeamAvatar } from './ui'

export type PlayersTab = 'ranks' | 'trends' | 'compare'

interface Props {
  /** What the tab shows. The app keeps it, so an address or a button elsewhere can open the comparison. */
  tab: PlayersTab
  onTab: (tab: PlayersTab) => void
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, lines) should be fetched again. */
  refresh?: number
  /** Your pickups as My team worked them out (null while it's still working). */
  pickups?: SharedPickups | null
  /** No rosters yet: rank the players, suggest no pickups. */
  undrafted?: boolean
  /** The season the NFL is in. */
  nflSeason: string
  /** The tab on screen. */
  active: boolean
  /** Every team, the ones already out of a chopped league too. */
  everyone: Team[]
}

type Window = 'ros' | 'game' | 'week' | 'years'
type Owned = 'all' | 'fa' | 'mine'
type Layout = 'list' | 'board'

const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)

const TIER_COLORS = [
  'var(--color-warn)', 'var(--color-up)', 'var(--color-wr)', 'var(--color-k)',
  'var(--color-te)', 'var(--color-qb)', 'var(--color-rb)', 'var(--color-def)',
]
const tierColor = (tier: number) => TIER_COLORS[tier - 1] ?? 'var(--color-faint)'

/** "RB1 1–10 · RB2 11–20 · RB3 21–25": the team-sized bands down to the last starter. */
function gradeBands(m: PositionMath, teams: number) {
  const out: { label: string; from: number; to: number }[] = []
  for (let g = 1; (g - 1) * teams < m.starters; g++)
    out.push({ label: `${m.pos}${g}`, from: (g - 1) * teams + 1, to: Math.min(g * teams, m.starters) })
  return out
}

const pct = (x: number) => (x >= 1 ? '100%' : x >= 0.995 ? '>99%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)

const Ranking = ({ loaded = false, done = false }: { loaded?: boolean; done?: boolean }) => (
  <Loader
    id="players"
    done={done}
    bones={8}
    steps={[
      { says: ["Loading everyone's projections…", 'Every week left, every player…'], done: loaded },
      { says: ["Scoring them by your league's rules…", 'Comparing each player with his replacement…', 'Sorting everyone into tiers…'], done: false },
    ]}
  />
)

/** The tab answers the tap first, then builds the board in the background: together they'd freeze a phone. */
export function Players(props: Props) {
  const open = useDeferredValue(true, false)
  if (!open) return <Ranking />
  return <PlayerTabs {...props} />
}

function PlayerTabs({ tab: asked, onTab: show, ...props }: Props) {
  const tab = props.undrafted ? 'ranks' : asked
  /** Opened on the first look, then kept. */
  const [seen, setSeen] = useState<Set<PlayersTab>>(() => new Set([tab]))
  if (!seen.has(tab)) setSeen(new Set(seen).add(tab))
  const [pick, setPick] = useState<string | null>(null)
  const [arrivals, setArrivals] = useState(0)
  const ranked = useRanked(props)
  const onTrend = (id: string) => {
    setPick(id)
    show('trends')
    setArrivals((n) => n + 1)
  }
  if (props.undrafted) return <PlayerBoard {...props} ranked={ranked} />
  return (
    <div className="space-y-4">
      <div className="flex max-w-full rounded-full bg-panel-2 p-1 ring-1 ring-line sm:inline-flex" role="tablist">
        {([['ranks', 'Rankings'], ['trends', 'Value trends'], ['compare', 'Compare']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => show(id)}
            className={`flex-1 rounded-full px-2 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition sm:flex-none sm:px-4 ${
              tab === id ? 'bg-panel-3 text-ink ring-1 ring-faint/60' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {seen.has('ranks') && (
        <div hidden={tab !== 'ranks'}>
          <PlayerBoard {...props} ranked={ranked} onTrend={onTrend} />
        </div>
      )}
      {seen.has('compare') && (
        <div hidden={tab !== 'compare'}>
          <CompareTab {...props} ranked={ranked} onTrend={onTrend} />
        </div>
      )}
      {seen.has('trends') && (
        <div hidden={tab !== 'trends'}>
          <ValueTrends
            league={props.league}
            nflSeason={props.nflSeason}
            teams={props.everyone}
            players={props.players}
            currentWeek={props.currentWeek}
            meRosterId={props.meRosterId}
            pick={pick}
            onPick={setPick}
            active={props.active && tab === 'trends'}
            arrivals={arrivals}
            refresh={props.refresh}
          />
        </div>
      )}
    </div>
  )
}

type Ranked = ReturnType<typeof useRanked>

/** Everyone's numbers and the rest-of-season rankings, which the rankings and the comparison both read. */
function useRanked({ league, teams, players, currentWeek, mode, live, refresh }: Omit<Props, 'tab' | 'onTab'>) {
  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const rosWeeks = useMemo(() => range(currentWeek, lastWeek), [currentWeek, lastWeek])
  const { board, error, gap, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode, live, refresh)
  // Ranked in the background, a step behind the feeds, for the same reason.
  const scored = useScored(board, rosWeeks)
  const ownerOf = useMemo(() => {
    const m = new Map<string, Team>()
    for (const t of teams) for (const id of [...t.active, ...t.reserve, ...t.taxi]) m.set(id, t)
    return m
  }, [teams])
  /** What every ranking here has in common: anyone on an NFL team, plus anyone a manager is holding. */
  const field = useMemo(
    () => scored && {
      teams: teams.length,
      slots: starterSlots(league.roster_positions),
      ids: [...scored.projections.keys()].filter((id) => players.get(id)?.team || ownerOf.has(id)),
      posOf: (id: string) => players.get(id)?.pos ?? '?',
    },
    [scored, teams.length, league.roster_positions, players, ownerOf],
  )
  // Rankings rate everyone on the same games (see rankPlayers' `left`): a rate per game from what's
  // still to be played, over every game from this week on.
  const season = useMemo(
    () => scored && field && { ...field, weeks: rosWeeks, points: scored.scorer.proj, reliability: edgeReliability(currentWeek), left: scored.scorer.left, plays: chanceToPlay(scored.scorer, currentWeek) },
    [scored, field, rosWeeks, currentWeek],
  )
  const ros = useMemo(() => season && rankPlayers(season), [season])
  return { board, error, gap, retry, scored, rosWeeks, ownerOf, field, season, ros }
}

/** The trade lab with him coming to you: another team's player, while trades are open. */
const tradeFor = (id: string, { league, currentWeek, meRosterId, teams }: Pick<Props, 'league' | 'currentWeek' | 'meRosterId' | 'teams'>, ownerOf: Map<string, Team>) => {
  const owner = ownerOf.get(id)
  if (!owner || !teams.some((t) => t.rosterId === meRosterId) || owner.rosterId === meRosterId || !tradesOpen(league, currentWeek)) return undefined
  return `?${new URLSearchParams({ league: league.league_id, view: 'trade', me: String(meRosterId), vs: String(owner.rosterId), recv: id })}`
}

const Broken = ({ error, retry }: { error: string; retry: () => unknown }) => (
  <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
    <p className="text-[13px] text-down">Couldn't load the numbers. {plainError(error)}</p>
    <button type="button" onClick={retry} className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
      Try again
    </button>
  </div>
)

function CompareTab({ ranked, onTrend, pickups, ...props }: Omit<Props, 'tab' | 'onTab'> & { ranked: Ranked; onTrend: (id: string) => void }) {
  const { board, error, gap, retry, ros, rosWeeks, ownerOf } = ranked
  const arrived = useArrived(!!board && !!ros)
  if (gap) return <NoNumbers gap={gap} without="Comparing players needs projections." retry={retry} />
  if (error) return <Broken error={error} retry={retry} />
  if (!board || !ros || !arrived) return <Ranking loaded={!!board} done={!!board && !!ros} />
  return (
    <HeadToHead
      league={props.league}
      teams={props.teams}
      everyone={props.everyone}
      players={props.players}
      currentWeek={props.currentWeek}
      rosWeeks={rosWeeks}
      meRosterId={props.meRosterId}
      mode={props.mode}
      live={props.live}
      board={board}
      rankings={ros}
      shared={pickups?.rosterId === props.meRosterId ? pickups : null}
      tradeLink={(id) => tradeFor(id, props, ownerOf)}
      onTrend={onTrend}
    />
  )
}

/** The board once every projection in it has been scored, a slice at a time: the scorer keeps them, so ranking is quick. */
function useScored(board: LeagueBoard | null, weeks: number[]) {
  const [done, setDone] = useState<Pick<LeagueBoard, 'scorer' | 'projections'> | null>(null)
  const { scorer, projections } = board ?? {}
  useEffect(() => {
    if (!scorer || !projections) return
    const ids = [...projections.keys()]
    let i = 0
    let timer = 0
    const slice = () => {
      const stop = performance.now() + 30
      while (i < ids.length && performance.now() < stop) {
        for (const w of weeks) scorer.proj(ids[i], w)
        i++
      }
      if (i < ids.length) timer = window.setTimeout(slice)
      else startTransition(() => setDone({ scorer, projections }))
    }
    slice()
    return () => window.clearTimeout(timer)
  }, [scorer, projections, weeks])
  return done
}

function PlayerBoard({ league, teams, players, currentWeek, meRosterId, mode, undrafted = false, pickups: shared = null, ranked, onTrend }: Omit<Props, 'tab' | 'onTab'> & { ranked: Ranked; onTrend?: (id: string) => void }) {
  const { data: future } = useLongTerm()
  const [win, setWin] = useState<Window>('ros')
  const [pos, setPos] = useState('ALL')
  const [owned, setOwned] = useState<Owned>('all')
  const [layout, setLayout] = useState<Layout>('list')
  const [query, setQuery] = useState('')
  const [help, setHelp] = useState(false)
  const [allPickups, setAllPickups] = useState(false)
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])

  const { board, error, gap, retry, scored, rosWeeks, ownerOf, field, season, ros } = ranked
  const { scorer } = scored ?? {}
  const rankWeeks = rosWeeks
  const rankings: PlayerRankings | null = useMemo(() => {
    if (win !== 'week') return win === 'game' ? season && rankPlayers({ ...season, basis: 'game' }) : ros
    if (!scorer || !field) return null
    // "This week" is a live board: scores so far, on pace, then final.
    return rankPlayers({
      ...field,
      weeks: [currentWeek],
      points: scorer.points,
      reliability: liveReliability(currentWeek, scorer.left),
      // Someone projected to score who came away with nothing stays on the board.
      scored: (id) => {
        const lv = scorer.live(id)
        return !!lv && lv.state !== 'pre' && lv.proj > 0
      },
    })
  }, [win, scorer, field, season, ros, currentWeek])

  const myTeam = undrafted ? undefined : teams.find((t) => t.rosterId === meRosterId)
  const pickups = shared?.rosterId === meRosterId ? shared.list : null

  const arrived = useArrived(!!board && !!rankings)
  if (gap) return <NoNumbers gap={gap} without="Rankings, values and pickups need projections." retry={retry} />
  if (error) return <Broken error={error} retry={retry} />
  if (!board || !rankings || !arrived) return <Ranking loaded={!!board} done={!!board && !!rankings} />

  const filters = posFilters(league.roster_positions, rankings.positions.map((m) => m.pos))
  const takes = filters.find((f) => f.v === pos)?.takes ?? null
  /** More than one position on the list: FLEX is ranked and tiered across them, as All is. */
  const mixed = takes?.length !== 1
  const inPos = (p: string | undefined) => !takes || (!!p && takes.includes(p))
  const q = query.trim().toLowerCase()
  const nameOf = (id: string) => {
    const p = players.get(id)
    return p ? `${p.first} ${p.last}` : id
  }
  const passes = (r: PlayerRank) =>
    inPos(r.pos) &&
    (owned === 'all' || (owned === 'fa' ? !ownerOf.has(r.id) : ownerOf.get(r.id)?.rosterId === meRosterId)) &&
    // A search reaches past the ranked pool; otherwise the list stops where the tiers do.
    // Anyone a manager is holding shows too, however deep: your RB6 belongs in your RB room.
    (q ? nameOf(r.id).toLowerCase().includes(q) : (mixed ? r.tier : r.posTier) !== null || ownerOf.has(r.id))
  const rows = rankings.players.filter(passes)
  const place = new Map(rankings.players.filter((r) => inPos(r.pos)).map((r, i) => [r.id, i + 1]))
  const top = Math.max(1, ...rows.map((r) => r.value))
  const unit =
    win === 'game'
      ? 'a game'
      : win === 'week'
        ? 'this week'
        : rankWeeks.length > 1
          ? `over Weeks\u00a0${rankWeeks[0]}–${rankWeeks[rankWeeks.length - 1]}`
          : `in Week\u00a0${rankWeeks[0]}`
  /** A warning for each of `drops` that would lose someone for good for one game that isn't for the title. */
  const lost = (drops: string[]) =>
    shared?.forGood &&
    drops.filter((id) => shared.forGood!.ids.includes(id)).map((id) => (
      <LostForGood key={id} game={shared.forGood!.game}>
        {drops.length > 1 ? <Who id={id} players={players} tone="text-warn" /> : undefined}
      </LostForGood>
    ))
  const math = new Map(rankings.positions.map((m) => [m.pos, m]))
  /** On a free agent's card: what adding him does for you, and who makes way. */
  const standing = (id: string) => {
    if (!myTeam || !pickups || shared?.weeks.length === 0 || ownerOf.has(id)) return undefined
    const pick = pickups?.find((x) => x.id === id)
    if (!pick) return 'Free agent, and not among the pickups that help you most.'
    const list = (ids: string[]) => ids.map((x) => <Who key={x} id={x} players={players} />)
    return (
      <>
        Free agent · <span className="font-semibold text-up">{gainOf(pick.net)} pts</span> for you
        {pick.drops.length > 0 ? <> if you drop {list(pick.drops)}</> : pick.toIr.length > 0 ? <> if you move {list(pick.toIr)} to IR</> : ', in an open roster spot'}
        {lost(pick.drops)}
        {pick.wait.length > 0 && <span className="block text-warn">{pick.late ? "You'd have to drop him before there's news on" : 'Hold the drop for news on'} {list(pick.wait)}</span>}
      </>
    )
  }
  const tradeLink = (id: string) => tradeFor(id, { league, currentWeek, meRosterId, teams: undrafted ? [] : teams }, ownerOf)
  // A player ruled out this week: the week he's likely to be back, or his odds of making the last one.
  const backOf = (id: string) => {
    const tag = tagOf(players.get(id))
    if (!tag || !['Out', 'Doubtful', 'IR', 'PUP', 'Sus', 'NA', 'DNR'].includes(tag)) return null
    if (board.scorer.proj(id, currentWeek) > 0 || opponentOf(board.projections.get(id), currentWeek) === 'BYE') return null
    return returnOdds(board.scorer, id, rosWeeks, tag !== 'Sus')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <h2 className="text-xl font-bold">Player rankings</h2>
          <button
            type="button"
            onClick={() => setHelp(!help)}
            aria-expanded={help}
            className="rounded-full px-3 py-1 text-[12px] font-semibold text-muted ring-1 ring-line hover:text-ink"
          >
            What's Value?
          </button>
        </div>
        <ProjectionNote mode={mode} replay={league.replay} />
      </div>

      {help && <Help rankings={rankings} unit={unit} />}

      {myTeam && (
        <section className="overflow-hidden rounded-2xl bg-panel">
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line px-4 py-2.5">
            <h3 className="text-[16px]">Suggested pickups</h3>
            {pickups && pickups.length > 2 && (
              <button
                type="button"
                onClick={() => setAllPickups(!allPickups)}
                aria-expanded={allPickups}
                className="-my-1.5 py-1.5 text-[12px] font-semibold text-brand sm:hidden"
              >
                {allPickups ? 'Show 2' : `Show all ${pickups.length}`}
              </button>
            )}
            {shared && shared.weeks.length > 0 && (
              <span className="text-[11.5px] text-faint">
                Points each adds to your lineup {shared.weeks.length > 1 ? `over Weeks ${shared.weeks[0]}–${shared.weeks[shared.weeks.length - 1]}` : `in Week ${shared.weeks[0]}`}
                {shared.weeks.some((w) => (shared.weights[w] ?? 0) < 1) && `, counted at your chance of still playing then (${shared.weeks.map((w) => `W${w} ${pct(shared.weights[w] ?? 0)}`).join(', ')})`}
              </span>
            )}
          </header>
          {shared?.note && <p className="border-b border-line/60 px-4 py-2 text-[11.5px] text-warn">{shared.note}</p>}
          {shared?.anyway && shared.anyway.activations.length + shared.anyway.toIr.length + shared.anyway.drops.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/60 px-4 py-2 text-[11.5px] text-muted">
              <span className="font-semibold text-ink">First, with or without a pickup:</span>
              {[
                ...shared.anyway.activations.map((id) => ({ id, does: 'Activate', tone: 'text-ink' })),
                ...shared.anyway.toIr.map((id) => ({ id, does: 'Move to IR', tone: 'text-ink' })),
                ...shared.anyway.drops.map((id) => ({ id, does: 'Drop', tone: 'text-down' })),
              ].map((m) => (
                <span key={m.id} className="flex items-center gap-1">
                  {m.does} <PlayerAvatar id={m.id} pos={players.get(m.id)?.pos ?? '?'} size={16} />
                  <span className={`font-semibold ${m.tone}`}>{shortName(players.get(m.id), m.id)}</span>
                </span>
              ))}
              {lost(shared.anyway.drops)}
            </p>
          )}
          {pickups === null ? (
            <p className="px-4 py-4 text-[12.5px] text-muted">Working out your pickups…</p>
          ) : shared && shared.weeks.length === 0 ? (
            <p className="px-4 py-4 text-[12.5px] text-muted">No games left that count, so no pickup can help now.</p>
          ) : pickups.length === 0 ? (
            <p className="px-4 py-4 text-[12.5px] text-muted">No free agent would improve your team right now. My team has the details.</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-5">
              {pickups.map((pick, i) => {
                const p = players.get(pick.id)
                const r = rankings.byId.get(pick.id)
                const others = pick.drops.length ? pick.drops : pick.toIr.slice(0, 1)
                return (
                  <button
                    key={pick.id}
                    type="button"
                    onClick={() => setCard(pick.id)}
                    className={`${i > 1 && !allPickups ? 'hidden sm:flex' : 'flex'} min-w-0 items-center gap-2.5 border-b border-line/60 px-4 py-2 text-left transition hover:bg-panel-2 lg:border-r lg:border-b-0 lg:last:border-r-0`}
                  >
                    <PlayerAvatar id={pick.id} pos={p?.pos ?? '?'} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-1.5">
                        <span className="text-[13px] font-semibold">{shortName(p, pick.id)}</span>
                        {r && <GradeChip pos={r.pos} grade={r.grade} shade={r.shade} compact />}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted">
                        <span className={`font-semibold ${pick.net > 0 ? 'text-up' : ''}`}>+{pick.net.toFixed(1)}{'\u00a0'}pts</span>
                        {others.length
                          ? others.map((id) => (
                              <span key={id} className="flex items-center gap-1">
                                {pick.drops.length ? 'drop' : 'move'}
                                <PlayerAvatar id={id} pos={players.get(id)?.pos ?? '?'} size={16} />
                                <span className={`font-semibold ${pick.drops.length ? 'text-down' : 'text-ink'}`}>{shortName(players.get(id), id)}</span>
                                {!pick.drops.length && 'to IR'}
                              </span>
                            ))
                          : 'open roster spot'}
                      </span>
                      {lost(pick.drops)}
                      {pick.wait.length > 0 && (
                        <span className="flex flex-wrap items-center gap-x-1 text-[11.5px] text-warn">
                          {pick.late ? "You'd have to drop him before there's news on" : 'Hold the drop for news on'}
                          {pick.wait.map((id) => (
                            <Who key={id} id={id} players={players} tone="text-warn" />
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      )}

      <div data-tour="players" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Seg
          value={win}
          onChange={setWin}
          options={[
            { v: 'ros', label: 'Rest of season' },
            { v: 'game', label: 'Per game' },
            { v: 'week', label: `Week ${currentWeek}` },
            ...(future ? [{ v: 'years' as const, label: 'Long-term' }] : []),
          ]}
        />
        <Seg
          value={pos}
          onChange={setPos}
          options={filters}
        />
        <Seg
          value={owned}
          onChange={setOwned}
          options={[
            { v: 'all', label: 'Everyone' },
            { v: 'fa', label: 'Free agents' },
            { v: 'mine', label: 'Mine' },
          ]}
        />
        {win !== 'years' && <Seg
          value={layout}
          onChange={setLayout}
          options={[
            { v: 'list', label: 'List' },
            { v: 'board', label: 'Tier board' },
          ]}
        />}
        <div className="relative min-w-40 flex-1 sm:max-w-56">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a player"
            aria-label="Find a player"
            className="h-9 w-full rounded-full bg-panel-2 pr-10 pl-4 text-[13px] ring-1 ring-line outline-none placeholder:text-faint focus:ring-brand"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-full text-muted transition hover:text-ink">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M3 3l10 10M13 3L3 13" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {win === 'years' && future ? (
        <LongTermPlayers
          data={future}
          players={players}
          ownerOf={ownerOf}
          meRosterId={meRosterId}
          passes={(id) =>
            inPos(players.get(id)?.pos) &&
            (owned === 'all' || (owned === 'fa' ? !ownerOf.has(id) : ownerOf.get(id)?.rosterId === meRosterId)) &&
            (!q || nameOf(id).toLowerCase().includes(q))
          }
          onOpen={setCard}
        />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted ring-1 ring-transparent">
          No players match. {q ? 'Check the spelling, or clear the filters.' : 'Try a different filter.'}
        </div>
      ) : layout === 'board' ? (
        <TierBoard
          rows={rows}
          positions={rankings.positions.filter((m) => inPos(m.pos))}
          teams={teams.length}
          players={players}
          ownerOf={ownerOf}
          meRosterId={meRosterId}
          perGame={win === 'game'}
          backOf={backOf}
          onOpen={setCard}
        />
      ) : (
        <RankList
          rows={rows}
          mixed={mixed}
          place={place}
          top={top}
          win={win}
          math={math}
          board={board}
          players={players}
          ownerOf={ownerOf}
          meRosterId={meRosterId}
          weeks={win === 'week' ? [currentWeek] : rankWeeks}
          currentWeek={currentWeek}
          backOf={backOf}
          onOpen={setCard}
        />
      )}
      </div>

      {card && (
        <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={rosWeeks} tradeLink={tradeLink(card)} note={standing(card)} onTrend={onTrend} onClose={closeCard} />
      )}
    </div>
  )
}

/** What's behind "What's Value?": the idea, each position's starters and replacement, and what the numbers mean. */
function Help({ rankings, unit }: { rankings: PlayerRankings; unit: string }) {
  const { teams, positions } = rankings
  return (
    <section className="space-y-3 rounded-2xl bg-panel p-4 text-[12.5px] leading-relaxed text-muted ring-1 ring-transparent">
      <p>
        Value is projected points above replacement {unit}, with your league's lineup slots and scoring. That's what makes a top
        back worth more than a quarterback who outscores him. Replacement is the best player at the position who doesn't start
        for any of the {teams} teams. A bye costs nothing extra.
      </p>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {positions.map((m) => (
          <div key={m.pos} className="tabular rounded-xl bg-panel-2 px-3 py-2.5 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[14px]"><PosText pos={m.pos} /></span>
              <span><span className="font-bold text-ink">{m.starters}</span> start</span>
            </div>
            {gradeBands(m, teams).map((b) => (
              <div key={b.label} className="flex justify-between">
                <span className="font-semibold text-ink/85">{b.label}</span>
                <span>{b.from === b.to ? b.from : `${b.from}–${b.to}`}</span>
              </div>
            ))}
            <div className="pt-1">Replacement <span className="whitespace-nowrap"><span className="font-semibold text-ink/85">{fmt1(m.replacement)}</span> pts</span></div>
          </div>
        ))}
      </div>
      <p>
        Each edge is cut by how much of it has held up in two seasons of results. This week that's nearly all of it, except at
        kicker. In later weeks a tight end keeps 96%, a receiver 79%, a running back 70%, a quarterback 48%, a kicker 23% and a
        defense 14%. Points already scored count in full.
      </p>
      <p>
        A hurt player's later weeks count at his chance of playing them. Points per game are for the games he plays.
      </p>
      <p>
        Grades are bands of {teams}, one per team: a WR1 is a top-{teams} receiver, a WR2 is in the next {teams}. High-end, mid
        and low-end are the thirds of a band. Players in one tier are close to interchangeable.
      </p>
    </section>
  )
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: string }[] }) {
  // Nine positions fit a 360 px phone when they sit closer together.
  const tight = options.length > 7
  return (
    <div className="flex max-w-full overflow-x-auto rounded-full bg-panel-2 p-1 ring-1 ring-line max-sm:flex-auto">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          aria-pressed={value === o.v}
          className={`flex-1 rounded-full ${tight ? 'px-1.5' : 'px-2'} py-1.5 text-[12px] font-semibold whitespace-nowrap transition sm:px-3 ${
            value === o.v ? 'bg-panel-3 text-ink ring-1 ring-faint/60' : 'text-muted hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Owner({ team, me }: { team: Team | undefined; me: boolean }) {
  if (!team) return <span className="font-semibold text-up">Free agent</span>
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${me ? 'font-semibold text-brand' : ''}`}>
      <TeamAvatar url={team.avatarUrl} name={team.name} size={16} />
      <span className="min-w-0 break-words">{me ? 'You' : team.name}</span>
    </span>
  )
}

/** On its own so a long list's averages are worked out a row at a time. */
function Season({ board, id }: { board: LeagueBoard; id: string }) {
  const season = board.actual(id)
  return season ? fmt1(season.avg) : '–'
}

const GRID =
  'grid items-center gap-x-3 grid-cols-[1.75rem_minmax(0,1fr)_4rem] lg:grid-cols-[2rem_minmax(0,1.5fr)_6.75rem_4.5rem_minmax(0,1fr)_3.5rem_3.5rem_3.5rem_8.5rem]'

function RankList({
  rows, mixed, place, top, win, math, board, players, ownerOf, meRosterId, currentWeek, weeks, backOf, onOpen,
}: {
  rows: PlayerRank[]
  /** More than one position: tiers across all of them, and no starter line. */
  mixed: boolean
  /** His number on the list, which a search or a filter on managers doesn't change. */
  place: Map<string, number>
  top: number
  win: Window
  math: Map<string, PositionMath>
  board: LeagueBoard
  players: Map<string, Player>
  ownerOf: Map<string, Team>
  meRosterId: number
  currentWeek: number
  /** The weeks the numbers cover. */
  weeks: number[]
  backOf: (id: string) => ReturnOdds | null
  onOpen: (id: string) => void
}) {
  // The first screenful shows at once; the rest is drawn in the background, so opening the tab doesn't freeze a phone.
  const whole = useDeferredValue(true, false)
  const tierOf = (r: PlayerRank) => (mixed ? r.tier : r.posTier)
  const counts = new Map<number | null, number>()
  for (const r of rows) counts.set(tierOf(r), (counts.get(tierOf(r)) ?? 0) + 1)
  const comparing = useCompare()
  /** Sleeper's projection, per game over the weeks shown. */
  const sleeperOf = (id: string) => {
    if (!comparing || !board.lab) return undefined
    const games = weeks.map((w) => board.scorer.detail(id, w)?.sleeper ?? 0).filter((x) => x > 0)
    return games.length ? games.reduce((a, b) => a + b, 0) / games.length : win === 'week' && opponentOf(board.projections.get(id), currentWeek) === 'BYE' ? undefined : 0
  }
  // In a position view, the first row past the league's starter count gets the starter line above it.
  const lineAt = mixed ? -1 : rows.findIndex((r) => r.posRank > (math.get(r.pos)?.starters ?? Infinity))

  return (
    <div className="overflow-hidden rounded-2xl bg-panel">
      <CompareSwitch lab={board.lab} className="border-b border-line px-3 sm:px-4" />
      <div className={`${GRID} border-b border-line px-3 py-2.5 text-[12px] font-semibold whitespace-nowrap text-muted sm:px-4`}>
        <span>#</span>
        <span>Player</span>
        <span className="hidden lg:block" title="The band he's in at his position, in bands the size of the league, and which third of it">Grade</span>
        <span className="hidden lg:block" title="Exact rank at his position">Pos rank</span>
        <span className="hidden lg:block">Manager</span>
        <span className="hidden text-right lg:block" title="Projected points per game played">Per game</span>
        <span className="hidden text-right lg:block" title="Projected points over the window, and the games he's expected to play">{win === 'week' ? 'Proj' : 'Total'}</span>
        <span className="hidden text-right lg:block" title="Points per game so far this season">Season</span>
        <span className="text-right" title="Projected points over replacement">Value</span>
      </div>
      {(whole ? rows : rows.slice(0, 20)).map((r, i) => {
        const p = players.get(r.id)
        const team = ownerOf.get(r.id)
        const me = team?.rosterId === meRosterId
        const tier = tierOf(r)
        const header: ReactNode[] = []
        if (i === 0 || tier !== tierOf(rows[i - 1])) {
          header.push(
            <div key={`t${tier}`} className="flex items-center gap-2.5 border-b border-line bg-panel-2/70 px-3 py-1.5 sm:px-4">
              <span className="h-2 w-2 rounded-full" style={{ background: tier ? tierColor(tier) : 'var(--color-faint)' }} />
              <span className="text-[11.5px] font-bold tracking-wide" style={{ color: tier ? tierColor(tier) : 'var(--color-muted)' }}>
                {tier ? `Tier ${tier}` : 'Deep bench'}
              </span>
              <span className="text-[11px] text-faint">
                {counts.get(tier)} player{counts.get(tier) === 1 ? '' : 's'}
              </span>
            </div>,
          )
        }
        const m = math.get(r.pos)
        if (m && i === lineAt) {
          header.unshift(
            <div key="line" className="border-y border-dashed border-warn/40 bg-warn/[0.06] px-3 py-1.5 text-[11.5px] text-warn sm:px-4">
              Starter line: {m.starters} {r.pos}s start across the league in a typical week. Below here is bench and waiver value.
            </div>,
          )
        }
        const opp = opponentOf(board.projections.get(r.id), currentWeek)
        const back = backOf(r.id)
        const lv = board.scorer.live(r.id)
        return (
          <Fragment key={r.id}>
            {header}
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              className={`${GRID} ${whole ? 'lazy-row' : ''} w-full border-b border-line/60 px-3 py-2 text-left transition last:border-b-0 hover:bg-panel-2 sm:px-4 ${me ? 'bg-brand/[0.06]' : ''}`}
              style={{ boxShadow: tier ? `inset 3px 0 0 ${tierColor(tier)}` : undefined }}
            >
              <span className="tabular text-[13px] font-semibold text-muted">{place.get(r.id)}</span>
              <span className="flex min-w-0 items-center gap-2.5">
                <PlayerAvatar id={r.id} pos={r.pos} size={30} />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-1.5 text-[13.5px] font-semibold">
                    <span className="min-w-0">
                      {shortName(p, r.id)}
                      <InjuryTag player={p} />
                    </span>
                    <span className="flex lg:hidden"><GradeChip pos={r.pos} grade={r.grade} shade={r.shade} compact /></span>
                  </span>
                  <Dots className="text-[11px] text-muted">
                    <span>
                      <span className="lg:hidden"><PosText pos={r.pos} /><span className="tabular">{r.posRank}</span> </span>
                      {p?.team ?? 'FA'}
                    </span>
                    {opp && (
                      <span className="text-faint">
                        {opp === 'BYE' ? 'bye' : opp}
                        {opp !== 'BYE' && (!lv || lv.state === 'pre') && <WeatherMark weather={weatherAt(board.lazer, p, currentWeek)} pos={r.pos} />}
                      </span>
                    )}
                    {lv && lv.state !== 'pre' && (
                      <span className={lv.state === 'live' ? 'font-semibold text-up' : 'text-faint'}>
                        {gameLabel(lv.game)}, {solid(`${fmt1(lv.actual)} pts`)}{lv.state === 'live' && solid(' so far')}
                      </span>
                    )}
                    {(!lv || lv.state === 'pre') && <PracticeNote player={p} plays={lv?.plays} />}
                    {back && (
                      <span className={`font-semibold ${back.likely ? 'text-warn' : 'text-down'}`}>
                        out, {back.likely ? `projected back Wk\u00a0${back.week}` : `${pct(back.plays)} to be back by Wk\u00a0${back.week}`}
                      </span>
                    )}
                    <span className="lg:hidden">{team ? (me ? <span className="text-brand">You</span> : team.name) : <span className="text-up">Free agent</span>}</span>
                  </Dots>
                </span>
              </span>
              <span className="hidden lg:flex"><GradeChip pos={r.pos} grade={r.grade} shade={r.shade} /></span>
              <span className="tabular hidden text-[13px] font-semibold lg:block">
                <PosText pos={r.pos} />
                {r.posRank}
              </span>
              <span className="hidden min-w-0 text-[12px] text-muted lg:block"><Owner team={team} me={me} /></span>
              <span className="tabular hidden text-right text-[13px] lg:block">{fmt1(r.ppg)}</span>
              <span className="tabular hidden text-right text-[13px] text-muted lg:block">
                {fmt1(r.total)}
                {win !== 'week' && <span className="block text-[10.5px] whitespace-nowrap text-faint">{r.games} {r.games === 1 ? 'game' : 'games'}</span>}
              </span>
              <span className="tabular hidden text-right text-[13px] text-muted lg:block"><Season board={board} id={r.id} /></span>
              <span className="flex items-center justify-end gap-2">
                <span className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3 lg:block">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${Math.max(0, (100 * r.value) / top)}%`, background: posColor(r.pos) }}
                  />
                </span>
                <span className={`tabular w-16 text-right lg:w-11 text-[13.5px] font-semibold ${r.value < 0 ? 'text-muted' : ''}`}>
                  {signed(r.value, 1)}
                  <span className="block text-[10.5px] font-normal whitespace-nowrap text-muted lg:hidden">
                    {win === 'week' ? (lv?.state === 'final' ? weekNumbers('final', lv).note : `${lv?.state === 'live' ? 'pace' : 'proj'} ${fmt1(r.total)}`) : `${fmt1(r.ppg)} a game`}
                  </span>
                  <VsSleeper ours={win !== 'week' ? r.ppg : lv?.state === 'live' ? null : lv?.state === 'final' ? (lv.late ? null : lv.before) : r.total} sleeper={sleeperOf(r.id)} />
                </span>
              </span>
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}

function TierBoard({
  rows, positions, teams, players, ownerOf, meRosterId, perGame, backOf, onOpen,
}: {
  rows: PlayerRank[]
  positions: PositionMath[]
  teams: number
  players: Map<string, Player>
  ownerOf: Map<string, Team>
  meRosterId: number
  perGame: boolean
  backOf: (id: string) => ReturnOdds | null
  onOpen: (id: string) => void
}) {
  const likelyBack = (id: string) => {
    const back = backOf(id)
    return back?.likely ? back.week : null
  }
  const backs = rows.flatMap((r) => likelyBack(r.id) ?? [])
  return (
    <div className="space-y-2.5">
      <div className={`grid items-start gap-3 ${positions.length > 1 ? 'sm:grid-cols-2 xl:grid-cols-4' : 'max-w-md'}`}>
        {positions.map((m) => {
          // The board stops a league's worth past the starter line: the players worth arguing about.
          const list = rows.filter((r) => r.pos === m.pos && r.posTier !== null && r.posRank <= m.starters + teams)
          const tiers = [...new Set(list.map((r) => r.posTier!))]
          return (
            <section key={m.pos} className="overflow-hidden rounded-2xl bg-panel">
              <header className="flex items-baseline justify-between gap-2 border-b border-line px-3.5 py-2.5" style={{ boxShadow: `inset 0 3px 0 ${posColor(m.pos)}` }}>
                <span className="text-[14px]"><PosText pos={m.pos} /></span>
                <Dots end className="tabular text-[11px] text-muted">{`${m.starters} start · replacement\u00a0${fmt1(m.replacement)}`}</Dots>
              </header>
              {list.length === 0 && <p className="px-3.5 py-4 text-[12px] text-faint">Nobody here matches.</p>}
              {tiers.map((t) => (
                <div key={t} className="border-b border-line/60 last:border-b-0" style={{ boxShadow: `inset 3px 0 0 ${tierColor(t)}` }}>
                  <div className="px-3.5 pt-2 text-[10.5px] font-bold tracking-wide" style={{ color: tierColor(t) }}>
                    Tier {t}
                  </div>
                  <ul className="pb-1.5">
                    {list
                      .filter((r) => r.posTier === t)
                      .map((r) => {
                        const p = players.get(r.id)
                        const team = ownerOf.get(r.id)
                        const me = team?.rosterId === meRosterId
                        return (
                          <li key={r.id}>
                            <button
                              type="button"
                              onClick={() => onOpen(r.id)}
                              className="flex w-full items-center gap-2 px-3.5 py-1 text-left text-[12.5px] transition hover:bg-panel-2"
                              title={team ? team.name : 'Free agent'}
                            >
                              <span className="tabular w-5 shrink-0 text-right text-[11px] text-faint">{r.posRank}</span>
                              <PlayerAvatar id={r.id} pos={r.pos} size={22} />
                              <span className={`min-w-0 flex-1 break-words ${me ? 'font-semibold text-brand' : ''}`}>
                                {shortName(p, r.id)}
                                <InjuryTag player={p} />
                              </span>
                              {likelyBack(r.id) && (
                                <span className="shrink-0 rounded bg-warn/15 px-1 text-[9.5px] font-bold text-warn" title={`Out now; projected back Week ${likelyBack(r.id)}`}>
                                  WK {likelyBack(r.id)}
                                </span>
                              )}
                              {!team && <span className="shrink-0 rounded bg-up/15 px-1 text-[9.5px] font-bold text-up">FA</span>}
                              <span className="tabular w-10 shrink-0 text-right text-[11.5px] text-muted">{signed(r.value, 1)}</span>
                            </button>
                          </li>
                        )
                      })}
                  </ul>
                </div>
              ))}
            </section>
          )
        })}
      </div>
      <p className="text-[11.5px] text-faint">
        <span className="font-semibold text-brand">This color</span> is yours, <span className="font-semibold text-up">FA</span> is a free agent
        {backs.length > 0 && <>, <span className="font-semibold text-warn">WK {backs[0]}</span> means out now and likely back that week</>}.
        Numbers are points over replacement{perGame ? ' a game' : ''}.
      </p>
    </div>
  )
}
