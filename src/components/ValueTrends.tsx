import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { posFilters } from '../lib/posFilter'
import { useArrived } from '../lib/arrive'
import { firstUnplayed } from '../lib/history'
import { isChopped, playoffWeeks } from '../lib/season'
import {
  highLow, holderOf, loadTrends, rankBy, readOf, stretches, waiverMoves,
  type Holder, type Measure, type PlayerTrend, type Read, type Stretch, type TrendPoint, type Trends, type WaiverMove,
} from '../lib/trend'
import { page } from '../lib/scroller'
import type { League, Player, Team } from '../lib/types'
import { Loader } from './Loader'
import { Picker } from './Picker'
import { shortName } from './PlayerRow'
import { Dots, fmt1, InjuryTag, PlayerAvatar, posColor, PosText, signed, TeamAvatar } from './ui'

interface Props {
  league: League
  /** The season the NFL is in, which an old league link isn't. */
  nflSeason: string
  /** Every team, the ones out of a chopped league too: they had players once. */
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  /** Whose line to open on; null for your most valuable player. */
  pick: string | null
  onPick: (id: string) => void
  /** On screen: nothing is fetched or worked out while it isn't. */
  active: boolean
  /** Goes up each time a player's card sends you here: the chart is brought into view. */
  arrivals?: number
  /** Changes when the slow feeds should be fetched again. */
  refresh?: number
}

type Owned = 'all' | 'fa' | 'mine'
type Sort = 'now' | 'up' | 'down'

const PAGE = 25
const OWNERS_KEY = 'trends:owners'
/** One color a team, in the order they had him. The accent is only ever you. Neighbours tell apart when color-blind too. */
const OTHERS = ['var(--color-wr)', 'var(--color-idp)', 'var(--color-rb)', 'var(--color-k)', 'var(--color-qb)', 'var(--color-def)']
const SORTS: { value: Sort; label: string; note?: string }[] = [
  { value: 'now', label: 'Most valuable' },
  { value: 'up', label: 'Rising', note: 'Worth more a game than three games ago or longer' },
  { value: 'down', label: 'Falling', note: 'Worth less a game than three games ago or longer. Hurt players are left out.' },
]

const last = (t: PlayerTrend) => t.points[t.points.length - 1]
/** How far a trend has gone, in points a game; 0 for anyone without one. */
const movedBy = (r: Read | null | undefined) => (r?.kind === 'rising' || r?.kind === 'falling' ? r.now - r.from : 0)
const average = (t: PlayerTrend) => t.points.reduce((sum, p) => sum + p.perGame, 0) / t.points.length
/** "amon-ra st brown" finds Amon-Ra St. Brown. */
const plainName = (x: string) => x.toLowerCase().replace(/[.'’]/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
const spanOf = (s: Stretch) => (s.from === s.to ? `Week\u00a0${s.from}` : `Weeks\u00a0${s.from}–${s.to}`)

const readOwners = () => {
  try {
    return localStorage.getItem(OWNERS_KEY) !== '0'
  } catch {
    return true
  }
}

/** Any player's value through the season as a line, and whose team he was on along the way. */
export function ValueTrends({ league, nflSeason, teams, players, currentWeek: weekNow, meRosterId, pick, onPick, active, arrivals = 0, refresh = 0 }: Props) {
  const endWeek = useMemo(() => playoffWeeks(league.settings).end, [league.settings])
  const currentWeek = firstUnplayed(league, nflSeason, weekNow, endWeek)
  const [data, setData] = useState<Trends | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [measure, setMeasure] = useState<Measure>('perGame')
  const [owners, setOwners] = useState(readOwners)
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState('ALL')
  const [owned, setOwned] = useState<Owned>('all')
  const [sort, setSort] = useState<Sort>('now')
  const [limit, setLimit] = useState(PAGE)
  const top = useRef<HTMLDivElement>(null)
  const typed = useDeferredValue(plainName(query))
  /** Where you were in the list when you picked someone from it. */
  const [from, setFrom] = useState<number | null>(null)
  const [jump, setJump] = useState(0)
  const [help, setHelp] = useState(false)
  const loadedOn = useRef<unknown[]>([])
  const roster = useRef(teams)
  useEffect(() => {
    roster.current = teams
  }, [teams])

  // Who has whom now is laid over the lines as they're drawn, so a lineup set somewhere in the league doesn't work them all out again.
  useEffect(() => {
    const on = [league, players, currentWeek, endWeek, attempt, refresh]
    if (!active || on.every((x, i) => x === loadedOn.current[i])) return
    let live = true
    loadTrends(league, roster.current, players, currentWeek, endWeek).then(
      (t) => {
        if (!live) return
        loadedOn.current = on
        setData(t)
        setFailed(false)
      },
      // A refresh that fails leaves the lines on screen alone.
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [league, players, currentWeek, endWeek, attempt, refresh, active])

  const holders = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of teams) for (const id of [...t.active, ...t.reserve, ...t.taxi]) m.set(id, t.rosterId)
    return m
  }, [teams])
  const byId = useMemo(() => new Map(teams.map((t) => [t.rosterId, t])), [teams])
  const holder = useMemo(() => (data ? holderOf(data, holders) : () => undefined), [data, holders])
  const reads = useMemo(() => new Map([...(data?.players.values() ?? [])].map((t) => [t.id, readOf(t, data!.live)])), [data])
  const moves = useMemo(() => (data ? waiverMoves(data, holder, !isChopped(league)) : null), [data, holder, league])

  const nameOf = (id: string) => {
    const p = players.get(id)
    return p ? `${p.first} ${p.last}` : id
  }
  const rows = useMemo(() => {
    if (!data) return []
    const takes = posFilters(league.roster_positions, data.positions).find((f) => f.v === pos)?.takes
    const move = (t: PlayerTrend) => movedBy(reads.get(t.id))
    const now = (t: PlayerTrend) => (data.live ? last(t)[measure] : average(t))
    const by = { now, up: move, down: (t: PlayerTrend) => -move(t) }[sort]
    return [...data.players.values()]
      .filter((t) => {
        return (
          (sort === 'now' || by(t) > 0) &&
          (!takes || takes.includes(t.pos)) &&
          (owned === 'all' || (owned === 'fa' ? !holders.has(t.id) : holders.get(t.id) === meRosterId))
        )
      })
      .sort((a, b) => by(b) - by(a) || Math.max(...b.points.map((p) => p.value)) - Math.max(...a.points.map((p) => p.value)) || a.id.localeCompare(b.id))
  }, [data, reads, pos, owned, sort, measure, holders, meRosterId, league.roster_positions])
  // Anyone in the league's positions can be looked up, the most valuable this season first.
  const found = useMemo(() => {
    if (!data || !typed) return []
    const peak = (id: string) => Math.max(-1, ...(data.players.get(id)?.points.map((x) => x.value) ?? []))
    return [...players.values()]
      .filter((p) => data.positions.has(p.pos) && (p.team || data.players.has(p.id)) && plainName(`${p.first} ${p.last}`).includes(typed))
      .sort((a, b) => peak(b.id) - peak(a.id))
      .slice(0, 6)
  }, [data, players, typed])

  const arrived = useArrived(!!data)
  // Picked from the search or the list: once the results above the chart have closed.
  const jumped = useRef(0)
  useEffect(() => {
    if (jump === jumped.current || typed) return
    jumped.current = jump
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [jump, typed])
  // Sent here by a player's card: closing it goes back a step in the browser, which puts the old scroll position back a moment later.
  useEffect(() => {
    if (!arrivals || !arrived) return
    const go = () => top.current?.scrollIntoView({ block: 'start' })
    go()
    const again = () => requestAnimationFrame(() => requestAnimationFrame(go))
    window.addEventListener('popstate', again)
    const stop = () => window.removeEventListener('popstate', again)
    const t = window.setTimeout(stop, 800)
    return () => {
      window.clearTimeout(t)
      stop()
    }
  }, [arrivals, arrived])
  if (failed && !data)
    return (
      <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        <p className="text-[13px] text-down">Couldn't load the season's values. Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false)
            setAttempt((a) => a + 1)
          }}
          className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line"
        >
          Try again
        </button>
      </div>
    )
  if (!data || !arrived)
    return (
      <Loader
        id="trends"
        done={!!data}
        bones={6}
        steps={[{ says: ['Going back through every week…', "Working out what everyone was worth…", 'Checking who had him…'], done: false }]}
      />
    )

  const best = (list: PlayerTrend[]) => list.reduce<PlayerTrend | undefined>((a, b) => (!a || last(b).value > last(a).value ? b : a), undefined)
  const all = [...data.players.values()]
  const shown = pick ? data.players.get(pick) : (best(all.filter((t) => holders.get(t.id) === meRosterId)) ?? best(all))
  const filtered = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setLimit(PAGE)
  }
  const choose = (id: string, back: number | null = null) => {
    onPick(id)
    setFrom(back)
    setJump((n) => n + 1)
  }
  // Two short lists to start from: who's moving, hurt players aside.
  const movers = (way: 1 | -1) =>
    all
      .filter((t) => way * movedBy(reads.get(t.id)) > 0)
      .sort((x, y) => way * (movedBy(reads.get(y.id)) - movedBy(reads.get(x.id))))
      .slice(0, 3)
  const strips = [
    { title: 'Rising', sort: 'up' as const, list: movers(1) },
    { title: 'Falling', sort: 'down' as const, list: movers(-1) },
  ].filter((x) => x.list.length)
  const read = shown && (reads.get(shown.id) ?? null)

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="relative sm:max-w-sm">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find any player"
            aria-label="Find a player"
            className="h-11 w-full rounded-full bg-panel-2 pr-10 pl-4 text-[14px] ring-1 ring-line outline-none placeholder:text-faint focus:ring-brand"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-full text-muted transition hover:text-ink">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M3 3l10 10M13 3L3 13" />
              </svg>
            </button>
          )}
        </div>
        {typed && (
          <div className="overflow-hidden rounded-2xl bg-panel sm:max-w-sm">
            {found.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setQuery('')
                  choose(p.id)
                }}
                className="flex w-full items-center gap-3 border-b border-line/60 px-3 py-2.5 text-left transition last:border-b-0 hover:bg-panel-2"
              >
                <PlayerAvatar id={p.id} pos={p.pos} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold break-words">{nameOf(p.id)}</span>
                  <Dots className="text-[11.5px] text-muted">
                    <span>
                      <PosText pos={p.pos} /> {p.team ?? 'FA'}
                    </span>
                    <Whose holder={holders.get(p.id) ?? null} byId={byId} me={meRosterId} />
                  </Dots>
                </span>
              </button>
            ))}
            {found.length === 0 && <p className="px-4 py-3 text-[13px] text-muted">No players match. Check the spelling.</p>}
          </div>
        )}
      </div>

      {strips.length > 0 && (
        <section className="grid grid-cols-2 gap-2 sm:gap-3">
          {strips.map((x) => (
            <div key={x.title} className="min-w-0 rounded-2xl bg-panel py-2">
              <h3 className="px-3 pb-1 text-[15px] sm:px-4">{data.live ? x.title : `${x.title} at the end`}</h3>
              {x.list.map((t) => (
                <button key={t.id} type="button" onClick={() => choose(t.id)} className="flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left transition hover:bg-panel-2 sm:px-4">
                  <PlayerAvatar id={t.id} pos={t.pos} size={28} />
                  <span className="min-w-0 flex-1 text-[13px] leading-tight font-semibold break-words">{shortName(players.get(t.id), t.id)}</span>
                  <span className={`tabular shrink-0 text-[13px] font-semibold ${x.sort === 'up' ? 'text-up' : 'text-down'}`}>{signed(movedBy(reads.get(t.id)), 1)}</span>
                </button>
              ))}
            </div>
          ))}
          <p className="col-span-2 px-1 text-[11.5px] text-faint">Change in value a game since the trend began. It says what has happened, not what comes next.</p>
        </section>
      )}

      <div ref={top} className="scroll-mt-20 in-data-frame:scroll-mt-3">
        {pick && !data.players.has(pick) && (
          <div className="flex items-center gap-3 rounded-2xl bg-panel px-4 py-4">
            <PlayerAvatar id={pick} pos={players.get(pick)?.pos ?? '?'} size={44} />
            <p className="min-w-0 flex-1 text-[13px] text-muted">
              <span className="font-semibold text-ink">{nameOf(pick)}</span> hasn't been worth more than a waiver pickup in this league in any week this season, so there's no line to draw.
            </p>
          </div>
        )}
        {shown && (
          <section className="rounded-2xl bg-panel p-4">
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <div className="flex min-w-0 items-center gap-3">
                <PlayerAvatar id={shown.id} pos={shown.pos} size={48} />
                <div className="min-w-0">
                  <h3 className="text-[19px] leading-tight break-words">
                    {nameOf(shown.id)}
                    <InjuryTag player={players.get(shown.id)} />
                  </h3>
                  <Dots className="text-[12px] text-muted">
                    <span>
                      <PosText pos={shown.pos} /> {players.get(shown.id)?.team ?? 'FA'}
                    </span>
                    <Whose holder={holders.get(shown.id) ?? null} byId={byId} me={meRosterId} />
                  </Dots>
                </div>
              </div>
              <Seg
                value={measure}
                onChange={setMeasure}
                options={[
                  { v: 'perGame', label: 'Per game' },
                  { v: 'value', label: 'Rest of season' },
                ]}
              />
            </header>
            {read && <p className="mt-3 text-[14px] leading-snug">{sayRead(read, data.live)}</p>}
            <button
              type="button"
              role="switch"
              aria-checked={owners}
              onClick={() => {
                setOwners(!owners)
                try {
                  localStorage.setItem(OWNERS_KEY, owners ? '0' : '1')
                } catch {
                  // Kept for this visit only.
                }
              }}
              className="mt-2 flex min-h-10 w-full items-center gap-2 text-left text-[12.5px] font-semibold"
            >
              <span className="flex-1">Show whose team he was on</span>
              <span aria-hidden className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition ${owners ? 'bg-brand' : 'bg-line'}`}>
                <span className={`size-5 rounded-full bg-white shadow transition ${owners ? 'translate-x-4' : ''}`} />
              </span>
            </button>
            <TrendChart key={shown.id} trend={shown} data={data} holder={holder} measure={measure} owners={owners} byId={byId} me={meRosterId} name={nameOf(shown.id)} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {from !== null && (
                <button type="button" onClick={() => page().scrollTo({ top: from, behavior: 'smooth' })} className="min-h-9 rounded-full bg-panel-3 px-3.5 py-1.5 text-[12.5px] font-semibold hover:bg-line">
                  Back to the list
                </button>
              )}
              <button type="button" aria-expanded={help} onClick={() => setHelp(!help)} className="min-h-9 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-muted ring-1 ring-line hover:text-ink">
                How this works
              </button>
            </div>
            {help && <Help />}
          </section>
        )}
      </div>

      {moves && moves.pickups.length + moves.drops.length > 0 && (
        <section className="grid gap-3 sm:grid-cols-2">
          <Moves title="Best pickups" note="Points over a waiver pickup, in games they started him" list={moves.pickups} {...{ players, byId, choose }} me={meRosterId} />
          <Moves title="Costliest drops" note="Points over a waiver pickup, in games others started him" list={moves.drops} {...{ players, byId, choose }} me={meRosterId} />
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Picker
          label="Sort players by"
          value={sort}
          onChange={filtered(setSort)}
          choices={SORTS}
          className="flex min-h-9 max-w-full items-center justify-between gap-2 rounded-full bg-brand px-3.5 py-2 text-[12.5px] font-semibold text-bg transition hover:brightness-110 max-sm:w-full"
        />
        <Seg
          value={pos}
          onChange={filtered(setPos)}
          options={posFilters(league.roster_positions, data.positions)}
        />
        <Seg
          value={owned}
          onChange={filtered(setOwned)}
          options={[
            { v: 'all', label: 'Everyone' },
            { v: 'fa', label: 'Free agents' },
            { v: 'mine', label: 'Mine' },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted">{sort === 'now' ? 'No players match. Try a different filter.' : 'Nobody here has moved enough to call it a trend.'}</div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-panel">
          <div className="flex justify-between gap-3 border-b border-line px-3 py-2.5 text-[12px] font-semibold text-muted sm:px-4">
            <span>Player</span>
            <span className="text-right">{sort !== 'now' ? 'Change a game' : !data.live ? 'Average a game' : measure === 'value' ? 'Rest of season' : 'Per game now'}</span>
          </div>
          {rows.slice(0, limit).map((t) => {
            const p = players.get(t.id)
            const on = t.id === shown?.id
            const change = movedBy(reads.get(t.id))
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                onClick={() => choose(t.id, page().scrollTop)}
                className={`flex w-full items-center gap-3 border-b border-line/60 px-3 py-2.5 text-left transition last:border-b-0 hover:bg-panel-2 sm:px-4 ${on ? 'bg-panel-2' : ''}`}
              >
                <PlayerAvatar id={t.id} pos={t.pos} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold break-words">
                    {shortName(p, t.id)}
                    <InjuryTag player={p} />
                  </span>
                  <Dots className="text-[11.5px] text-muted">
                    <span>
                      <PosText pos={t.pos} />
                      {data.live ? (rankBy(last(t), measure) ?? '') : ''} {p?.team ?? 'FA'}
                    </span>
                    <Whose holder={holders.get(t.id) ?? null} byId={byId} me={meRosterId} />
                  </Dots>
                </span>
                <Spark points={t.points.map((x) => x[sort === 'now' && data.live ? measure : 'perGame'])} color={posColor(t.pos)} />
                <span className={`tabular w-12 shrink-0 text-right text-[14px] font-semibold ${sort === 'now' ? '' : change > 0 ? 'text-up' : change < 0 ? 'text-down' : ''}`}>
                  {sort === 'now' ? fmt1(data.live ? last(t)[measure] : average(t)) : signed(change, 1)}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {rows.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full rounded-full bg-panel-3 px-4 py-2.5 text-[13px] font-semibold hover:bg-line">
          Show {Math.min(PAGE, rows.length - limit)} more of {rows.length - limit}
        </button>
      )}
    </div>
  )
}

/** Where a player stands, in a sentence. What has happened, never what to do about it. */
function sayRead(r: Read, live: boolean) {
  const n = (x: number) => <span className="tabular font-semibold">{fmt1(x)}</span>
  const games = (g: number) => `${g} game${g === 1 ? '' : 's'}`
  const was = live ? 'is' : 'finished'
  switch (r.kind) {
    case 'rising':
    case 'falling':
      return (
        <>
          <span className={`font-semibold ${r.kind === 'rising' ? 'text-up' : 'text-down'}`}>{r.kind === 'rising' ? 'Rising' : 'Falling'}{live ? '' : ' at the end'}:</span> {n(r.now)} a game, {r.kind === 'rising' ? 'up' : 'down'} from {n(r.from)} in Week{'\u00a0'}{r.week}.
        </>
      )
    case 'steady':
      return <><span className="font-semibold">Steady:</span> {was === 'is' ? 'worth' : 'finished worth'} {n(r.now)} a game.</>
    case 'out':
      return live ? (
        <><span className="font-semibold text-down">Out this week.</span> {r.games > 0 && `Missed ${games(r.games)} already. `}He was worth {n(r.before)} a game before.</>
      ) : (
        <><span className="font-semibold text-down">Missed the last {games(r.games)}.</span> He was worth {n(r.before)} a game before.</>
      )
    case 'back':
      return <><span className="font-semibold">Back in Week{'\u00a0'}{r.week}</span> after missing {games(r.games)}: {n(r.now)} a game, {n(r.before)} before.</>
    case 'waivers':
      return live ? 'No better than a waiver pickup right now.' : 'No better than a waiver pickup by the end.'
    case 'never':
      return 'Never worth much more than a waiver pickup this season.'
  }
}

function Help() {
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-panel-2 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted">
      <p>Value is how many points he was projected to add over a waiver pickup, going into each week. It's how Trade history prices a deal made that day. Zero means no better than a pickup.</p>
      <p>Rest of season adds up every game he has left, so it falls for nearly everyone as the season runs out. Per game doesn't.</p>
      <p>Weeks he missed are shaded, and priced from when he came back, or at zero if he never did. Nobody knew that at the time.</p>
      <p>Player rankings can show a different value: it goes by the weeks still to play and counts only the part of an edge that usually holds up.</p>
      <p>Teams are who had him when Sleeper closed the week. Dashed is waivers.</p>
    </div>
  )
}

function Moves({ title, note, list, players, byId, me, choose }: {
  title: string
  note: string
  list: WaiverMove[]
  players: Map<string, Player>
  byId: Map<number, Team>
  me: number
  choose: (id: string) => void
}) {
  if (!list.length) return null
  return (
    <div className="min-w-0 rounded-2xl bg-panel py-3">
      <h3 className="px-4 text-[16px]">{title}</h3>
      <p className="px-4 pb-1.5 text-[11.5px] text-faint">{note}</p>
      {list.map((m) => (
        <button key={m.id} type="button" onClick={() => choose(m.id)} className="flex w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-panel-2">
          <PlayerAvatar id={m.id} pos={players.get(m.id)?.pos ?? '?'} size={32} />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold break-words">{shortName(players.get(m.id), m.id)}</span>
            <Dots className="text-[11.5px] text-muted">
              <Whose holder={m.rosterId} byId={byId} me={me} />
              <span>{`Week\u00a0${m.week}`}</span>
              <span>{`${fmt1(m.points)}\u00a0pts in ${m.starts}\u00a0start${m.starts === 1 ? '' : 's'}`}</span>
            </Dots>
          </span>
          <span className="tabular shrink-0 text-[14px] font-semibold">{signed(m.above, 1)}</span>
        </button>
      ))}
    </div>
  )
}

function Whose({ holder, byId, me }: { holder: Holder; byId: Map<number, Team>; me: number }) {
  if (holder === undefined) return <span className="text-faint">Not known</span>
  if (holder === null) return <span className="font-semibold text-up">Free agent</span>
  return <span className={`break-words ${holder === me ? 'font-semibold text-brand' : ''}`}>{holder === me ? 'You' : (byId.get(holder)?.name ?? `Team ${holder}`)}</span>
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

/** His season at a glance, on his own scale. */
function Spark({ points, color }: { points: number[]; color: string }) {
  const W = 72
  const H = 26
  const max = Math.max(1, ...points)
  const at = (v: number, i: number) => `${(3 + ((W - 6) * i) / Math.max(1, points.length - 1)).toFixed(1)},${(H - 3 - ((H - 6) * v) / max).toFixed(1)}`
  return (
    <svg width={W} height={H} aria-hidden className="shrink-0">
      {points.length > 1 && <polyline points={points.map(at).join(' ')} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />}
      <circle cx={at(points[points.length - 1], points.length - 1).split(',')[0]} cy={at(points[points.length - 1], points.length - 1).split(',')[1]} r="2.5" fill={color} />
    </svg>
  )
}

/** A round step that splits `max` into three to five. */
function stepFor(max: number) {
  const size = 10 ** Math.floor(Math.log10(max / 4))
  return [1, 2, 5, 10].map((k) => k * size).find((s) => max / s <= 5)!
}

const WAIVERS = '6 6'

function TrendChart({ trend, data, holder: holderAt, measure, owners, byId, me, name }: {
  trend: PlayerTrend
  data: Trends
  holder: (id: string, week: number) => Holder
  measure: Measure
  owners: boolean
  byId: Map<number, Team>
  me: number
  name: string
}) {
  // Drawn at the width it's shown, so its text is the same size on a phone and a desktop.
  const ref = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(320)
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(220, Math.round(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])

  const pts = trend.points
  const n = pts.length
  const runs = useMemo(() => stretches(data.weeks, (w) => holderAt(trend.id, w)), [data.weeks, holderAt, trend.id])
  const [allRuns, setAllRuns] = useState(false)
  const ends = useMemo(() => highLow(trend), [trend])
  const colors = useMemo(() => {
    const m = new Map<number, string>([[me, 'var(--color-brand)']])
    let k = 0
    for (const r of runs) if (typeof r.holder === 'number' && !m.has(r.holder)) m.set(r.holder, OTHERS[k++ % OTHERS.length])
    return m
  }, [runs, me])
  const styleOf = (h: Holder) => ({ color: typeof h === 'number' ? colors.get(h)! : h === null ? 'var(--color-muted)' : 'var(--color-faint)', dash: h === null ? WAIVERS : undefined })

  const H = W < 520 ? 210 : 270
  const pad = { l: 30, r: 14, t: owners ? 34 : 12, b: 24 }
  const peak = Math.max(measure === 'value' ? 10 : 2, ...pts.map((p) => p[measure]))
  const step = stepFor(peak)
  const max = Math.ceil(peak / step) * step
  const x = (i: number) => (n === 1 ? (pad.l + W - pad.r) / 2 : pad.l + ((W - pad.l - pad.r) * i) / (n - 1))
  const y = (v: number) => H - pad.b - ((H - pad.t - pad.b) * v) / max
  const path = (from: number, to: number) =>
    pts
      .slice(from, to + 1)
      .map((p, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)},${y(p[measure]).toFixed(1)}`)
      .join('')
  const every = Math.ceil(n / Math.max(2, Math.floor((W - pad.l - pad.r) / 30)))
  const i = at ?? n - 1
  const here = pts[i]
  const holder = holderAt(trend.id, here.week)
  const plain = posColor(trend.pos)
  const dot = owners ? styleOf(holder).color : plain

  const point = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) * W) / box.width
    setAt(n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1)))))
  }
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: n - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setAt(Math.max(0, Math.min(n - 1, to)))
  }
  const say = (p: TrendPoint) => `Week ${p.week}: ${fmt1(p[measure])} ${measure === 'value' ? 'points' : 'points a game'}${rankBy(p, measure) ? `, ${trend.pos}${rankBy(p, measure)}` : ''}${p.missed ? ', out' : p.bye ? ', bye' : ''}`
  // A picture where each run starts: smaller on a phone, so a one-week stay still gets its own.
  const gap = n > 1 ? x(1) - x(0) : 99
  const face = Math.max(13, Math.min(22, Math.floor(gap) - 2))
  const faces = runs.flatMap((r) => {
    const team = typeof r.holder === 'number' ? byId.get(r.holder) : undefined
    return team ? [{ r, cx: x(r.from - data.weeks[0]), team }] : []
  })
  // Weeks missed in a row, as bands.
  const missed = stretches(data.weeks, (w) => (pts[w - data.weeks[0]].missed ? 1 : null)).filter((r) => r.holder === 1)
  const listed = allRuns || runs.length <= 4 ? runs : runs.slice(-3)

  return (
    <div ref={ref} className="mt-2">
      <div className="flex min-h-[3.25rem] flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <span className="display tabular text-[30px] leading-none">{fmt1(here[measure])}</span>
          <span className="ml-1.5 text-[12.5px] text-muted">{measure === 'value' ? 'pts over a waiver pickup, rest of season' : 'pts a game over a waiver pickup'}</span>
        </div>
        <Dots className="text-[12.5px] text-muted">
          <span className="font-semibold text-ink">{data.live && i === n - 1 ? `Now, Week\u00a0${here.week}` : `Week\u00a0${here.week}`}</span>
          {rankBy(here, measure) ? (
            <span>
              <PosText pos={trend.pos} />
              {rankBy(here, measure)}
            </span>
          ) : null}
          {here.scored !== null ? `scored\u00a0${fmt1(here.scored)}` : here.bye ? 'bye' : here.missed ? <span className="text-down">out</span> : null}
          {owners && <Whose holder={holder} byId={byId} me={me} />}
        </Dots>
      </div>
      <div className="relative mt-2">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block w-full touch-pan-y rounded-lg"
          role="slider"
          tabIndex={0}
          aria-label={`${name}'s value by week`}
          aria-valuemin={pts[0].week}
          aria-valuemax={pts[n - 1].week}
          aria-valuenow={here.week}
          aria-valuetext={say(here)}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(null)}
          onKeyDown={onKey}
        >
          {Array.from({ length: Math.round(max / step) + 1 }, (_, k) => k * step).map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" opacity={v ? 0.45 : 1} />
              <text x={pad.l - 6} y={y(v) + 3.5} textAnchor="end" fontSize="10.5" fill="var(--color-faint)">
                {step < 1 ? v.toFixed(1) : v}
              </text>
            </g>
          ))}
          {pts.map((p, k) => (k % every === 0 && (k === n - 1 || n - 1 - k >= every)) || k === n - 1 ? (
            <text key={p.week} x={x(k)} y={H - 6} textAnchor="middle" fontSize="10.5" fill="var(--color-faint)">
              {k === 0 ? `Wk ${p.week}` : p.week}
            </text>
          ) : null)}
          {missed.map((r) => {
            const a = Math.max(pad.l, x(r.from - data.weeks[0]) - gap / 2)
            const b = Math.min(W - pad.r, x(r.to - data.weeks[0]) + gap / 2)
            return (
              <g key={r.from}>
                <rect x={a} y={pad.t} width={b - a} height={H - pad.b - pad.t} fill="var(--color-down)" opacity="0.1" />
                {b - a >= 22 && (
                  <text x={(a + b) / 2} y={pad.t + 13} textAnchor="middle" fontSize="10.5" fill="var(--color-muted)">
                    Out
                  </text>
                )}
              </g>
            )
          })}
          {at !== null && <line x1={x(i)} x2={x(i)} y1={pad.t} y2={H - pad.b} stroke="var(--color-faint)" />}
          <g fill="none" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round">
            {owners ? (
              runs.map((r) => {
                const from = r.from - data.weeks[0]
                const { color, dash } = styleOf(r.holder)
                return <path key={r.from} d={path(from, Math.min(n - 1, r.to - data.weeks[0] + 1))} stroke={color} strokeDasharray={dash} />
              })
            ) : (
              <path d={path(0, n - 1)} stroke={plain} />
            )}
          </g>
          {owners && runs.slice(1).map((r) => {
            const k = r.from - data.weeks[0]
            return <circle key={r.from} cx={x(k)} cy={y(pts[k][measure])} r="3.5" fill={styleOf(r.holder).color} stroke="var(--color-panel)" strokeWidth="2" />
          })}
          <circle cx={x(i)} cy={y(here[measure])} r="5" fill={dot} stroke="var(--color-panel)" strokeWidth="2" />
        </svg>
        {owners && faces.map(({ r, cx, team }) => (
          <span key={r.from} aria-hidden className="pointer-events-none absolute top-1 rounded-full" style={{ left: cx - face / 2, boxShadow: `0 0 0 ${face < 20 ? 1 : 2}px ${styleOf(r.holder).color}` }}>
            <TeamAvatar url={team.avatarUrl} name={team.name} size={face} />
          </span>
        ))}
      </div>

      {measure === 'perGame' && ends && (
        <Dots className="mt-2 text-[12.5px] text-muted">
          <span>{data.live ? 'High so far' : 'High'} <span className="tabular font-semibold text-ink">{fmt1(ends.high.perGame)}</span> in Week{'\u00a0'}{ends.high.week}</span>
          <span>{data.live ? 'low' : 'Low'} <span className="tabular font-semibold text-ink">{fmt1(ends.low.perGame)}</span> in Week{'\u00a0'}{ends.low.week}</span>
        </Dots>
      )}

      {owners && (
        <>
          <ol className="mt-3 divide-y divide-line/50 border-t border-line/50">
            {listed.map((r) => {
              const { color, dash } = styleOf(r.holder)
              const team = typeof r.holder === 'number' ? byId.get(r.holder) : undefined
              const mine = pts.slice(r.from - data.weeks[0], r.to - data.weeks[0] + 1)
              const scores = mine.flatMap((p) => (p.scored === null ? [] : [p.scored]))
              const total = scores.reduce((a, b) => a + b, 0)
              const from = mine[0].perGame
              const to = mine[mine.length - 1].perGame
              return (
                <li key={r.from} className="flex items-center gap-2.5 py-2 text-[13px]">
                  <svg width="30" height="6" aria-hidden className="shrink-0">
                    <line x1="3" x2="27" y1="3" y2="3" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={dash} />
                  </svg>
                  {team && <TeamAvatar url={team.avatarUrl} name={team.name} size={22} />}
                  <span className="min-w-0 flex-1">
                    <Whose holder={r.holder} byId={byId} me={me} />
                    <span className="block text-[11.5px] text-muted">{spanOf(r)}</span>
                  </span>
                  <span className="tabular shrink-0 text-right text-[12.5px]">
                    {scores.length ? (
                      <>
                        <span className="font-semibold">{fmt1(total)}</span> <span className="text-muted">pts in {scores.length} game{scores.length === 1 ? '' : 's'}</span>
                      </>
                    ) : (
                      <span className="text-muted">{mine[mine.length - 1].missed || mine[mine.length - 1].bye ? 'No games' : 'Yet to play'}</span>
                    )}
                    {/* Under three weeks, or under two points, it's a matchup or two. */}
                    {mine.length >= 3 && Math.abs(to - from) >= 2 && (
                      <span className="block text-[11.5px] text-muted">
                        value a game {fmt1(from)} → {fmt1(to)}
                      </span>
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
          {runs.length > 4 && (
            <button type="button" aria-expanded={allRuns} onClick={() => setAllRuns(!allRuns)} className="min-h-9 py-1.5 text-[12.5px] font-semibold text-brand hover:underline">
              {allRuns ? 'Show the last 3' : `Show all ${runs.length} stretches`}
            </button>
          )}
        </>
      )}
    </div>
  )
}
