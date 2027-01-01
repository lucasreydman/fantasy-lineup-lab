import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useArrived } from '../lib/arrive'
import { firstUnplayed } from '../lib/history'
import { playoffWeeks } from '../lib/season'
import { loadTrends, stretches, type Holder, type PlayerTrend, type Stretch, type TrendPoint, type Trends } from '../lib/trend'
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
  /** Changes when the slow feeds should be fetched again. */
  refresh?: number
}

type Measure = 'value' | 'perGame'
type Owned = 'all' | 'fa' | 'mine'
type Sort = 'now' | 'up' | 'down'

const PAGE = 25
const OWNERS_KEY = 'trends:owners'
/** One color a team, in the order they had him. The accent is only ever you. Neighbours tell apart when color-blind too. */
const OTHERS = ['var(--color-wr)', 'var(--color-idp)', 'var(--color-rb)', 'var(--color-k)', 'var(--color-qb)', 'var(--color-def)']
const SORTS: { value: Sort; label: string; note?: string }[] = [
  { value: 'now', label: 'Most valuable' },
  { value: 'up', label: 'Biggest risers', note: 'Value per game, up most since the first week' },
  { value: 'down', label: 'Biggest fallers', note: 'Value per game, down most since the first week' },
]
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']

const last = (t: PlayerTrend) => t.points[t.points.length - 1]
const moved = (t: PlayerTrend) => last(t).perGame - t.points[0].perGame
const spanOf = (s: Stretch) => (s.from === s.to ? `Week\u00a0${s.from}` : `Weeks\u00a0${s.from}–${s.to}`)

const readOwners = () => {
  try {
    return localStorage.getItem(OWNERS_KEY) === '1'
  } catch {
    return false
  }
}

/** Any player's value through the season as a line, and whose team he was on along the way. */
export function ValueTrends({ league, nflSeason, teams, players, currentWeek: weekNow, meRosterId, pick, onPick, refresh = 0 }: Props) {
  const endWeek = useMemo(() => playoffWeeks(league.settings).end, [league.settings])
  const currentWeek = firstUnplayed(league, nflSeason, weekNow, endWeek)
  const [data, setData] = useState<Trends | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [measure, setMeasure] = useState<Measure>('value')
  const [owners, setOwners] = useState(readOwners)
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState('ALL')
  const [owned, setOwned] = useState<Owned>('all')
  const [sort, setSort] = useState<Sort>('now')
  const [limit, setLimit] = useState(PAGE)
  const top = useRef<HTMLDivElement>(null)
  const typed = useDeferredValue(query.trim().toLowerCase())

  useEffect(() => {
    let live = true
    loadTrends(league, teams, players, currentWeek, endWeek).then(
      (t) => {
        if (!live) return
        setData(t)
        setFailed(false)
      },
      // A refresh that fails leaves the lines on screen alone.
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [league, teams, players, currentWeek, endWeek, attempt, refresh])

  const holders = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of teams) for (const id of [...t.active, ...t.reserve, ...t.taxi]) m.set(id, t.rosterId)
    return m
  }, [teams])
  const byId = useMemo(() => new Map(teams.map((t) => [t.rosterId, t])), [teams])

  const nameOf = (id: string) => {
    const p = players.get(id)
    return p ? `${p.first} ${p.last}` : id
  }
  const rows = useMemo(() => {
    if (!data) return []
    const by = { now: (t: PlayerTrend) => last(t)[measure], up: moved, down: (t: PlayerTrend) => -moved(t) }[sort]
    return [...data.players.values()]
      .filter((t) => {
        return (
          (pos === 'ALL' || t.pos === pos) &&
          (owned === 'all' || (owned === 'fa' ? !holders.has(t.id) : holders.get(t.id) === meRosterId))
        )
      })
      .sort((a, b) => by(b) - by(a) || Math.max(...b.points.map((p) => p.value)) - Math.max(...a.points.map((p) => p.value)) || a.id.localeCompare(b.id))
  }, [data, pos, owned, sort, measure, holders, meRosterId])
  // Anyone in the league's positions can be looked up, the most valuable this season first.
  const found = useMemo(() => {
    if (!data || !typed) return []
    const peak = (id: string) => Math.max(-1, ...(data.players.get(id)?.points.map((x) => x.value) ?? []))
    return [...players.values()]
      .filter((p) => (p.team || data.players.has(p.id)) && `${p.first} ${p.last}`.toLowerCase().includes(typed))
      .sort((a, b) => peak(b.id) - peak(a.id))
      .slice(0, 6)
  }, [data, players, typed])

  const arrived = useArrived(!!data)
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
  const choose = (id: string) => {
    onPick(id)
    // Once the search results above it have closed.
    window.setTimeout(() => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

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
                  { v: 'value', label: 'Rest of season' },
                  { v: 'perGame', label: 'Per game' },
                ]}
              />
            </header>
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
            <TrendChart key={shown.id} trend={shown} data={data} measure={measure} owners={owners} byId={byId} me={meRosterId} name={nameOf(shown.id)} />
          </section>
        )}
      </div>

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
          options={[{ v: 'ALL', label: 'All' }, ...[...new Set(all.map((t) => t.pos))].sort((a, b) => (POSITIONS.indexOf(a) + 1 || 9) - (POSITIONS.indexOf(b) + 1 || 9)).map((p) => ({ v: p, label: p }))]}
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
        <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted">No players match. Try a different filter.</div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-panel">
          <div className="flex justify-between gap-3 border-b border-line px-3 py-2.5 text-[12px] font-semibold text-muted sm:px-4">
            <span>Player</span>
            <span className="text-right">{sort !== 'now' ? 'Change per game' : `${measure === 'value' ? 'Value' : 'Per game'} ${data.live ? 'now' : 'at the end'}`}</span>
          </div>
          {rows.slice(0, limit).map((t) => {
            const p = players.get(t.id)
            const on = t.id === shown?.id
            const change = moved(t)
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                onClick={() => choose(t.id)}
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
                      {last(t).rank ?? ''} {p?.team ?? 'FA'}
                    </span>
                    <Whose holder={holders.get(t.id) ?? null} byId={byId} me={meRosterId} />
                  </Dots>
                </span>
                <Spark points={t.points.map((x) => x[sort === 'now' ? measure : 'perGame'])} color={posColor(t.pos)} />
                <span className={`tabular w-12 shrink-0 text-right text-[14px] font-semibold ${sort === 'now' ? '' : change > 0 ? 'text-up' : change < 0 ? 'text-down' : ''}`}>
                  {sort === 'now' ? fmt1(last(t)[measure]) : signed(change, 1)}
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

function Whose({ holder, byId, me }: { holder: Holder; byId: Map<number, Team>; me: number }) {
  if (holder === undefined) return <span className="text-faint">Not known</span>
  if (holder === null) return <span className="font-semibold text-up">Free agent</span>
  return <span className={`break-words ${holder === me ? 'font-semibold text-brand' : ''}`}>{holder === me ? 'You' : (byId.get(holder)?.name ?? `Team ${holder}`)}</span>
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: string }[] }) {
  return (
    <div className="flex max-w-full overflow-x-auto rounded-full bg-panel-2 p-1 ring-1 ring-line max-sm:flex-auto">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          aria-pressed={value === o.v}
          className={`flex-1 rounded-full px-2 py-1.5 text-[12px] font-semibold whitespace-nowrap transition sm:px-3 ${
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

function TrendChart({ trend, data, measure, owners, byId, me, name }: {
  trend: PlayerTrend
  data: Trends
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
  const runs = useMemo(() => stretches(data.weeks, (w) => data.holder(trend.id, w)), [data, trend.id])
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
  const holder = data.holder(trend.id, here.week)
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
  const say = (p: TrendPoint) => `Week ${p.week}: ${fmt1(p[measure])} ${measure === 'value' ? 'points' : 'points a game'}${p.rank ? `, ${trend.pos}${p.rank}` : ''}`
  // A picture where each run starts, unless it would sit on the one before.
  let edge = -Infinity
  const faces = runs.flatMap((r) => {
    const cx = x(r.from - data.weeks[0])
    const team = typeof r.holder === 'number' ? byId.get(r.holder) : undefined
    if (!team || cx - edge < 24) return []
    edge = cx
    return [{ r, cx, team }]
  })

  return (
    <div ref={ref} className="mt-2">
      <div className="flex min-h-[3.25rem] flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <span className="display tabular text-[30px] leading-none">{fmt1(here[measure])}</span>
          <span className="ml-1.5 text-[12.5px] text-muted">{measure === 'value' ? 'pts over a waiver pickup, rest of season' : 'pts a game over a waiver pickup'}</span>
        </div>
        <Dots className="text-[12.5px] text-muted">
          <span className="font-semibold text-ink">{data.live && i === n - 1 ? `Now, Week\u00a0${here.week}` : `Week\u00a0${here.week}`}</span>
          {here.rank ? (
            <span>
              <PosText pos={trend.pos} />
              {here.rank}
            </span>
          ) : null}
          {here.scored !== null ? `scored\u00a0${fmt1(here.scored)}` : !data.live || i < n - 1 ? "didn't play" : null}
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
          <span key={r.from} aria-hidden className="pointer-events-none absolute top-1 rounded-full" style={{ left: cx - 11, boxShadow: `0 0 0 2px ${styleOf(r.holder).color}` }}>
            <TeamAvatar url={team.avatarUrl} name={team.name} size={22} />
          </span>
        ))}
      </div>

      {owners && (
        <ol className="mt-3 divide-y divide-line/50 border-t border-line/50">
          {runs.map((r) => {
            const { color, dash } = styleOf(r.holder)
            const team = typeof r.holder === 'number' ? byId.get(r.holder) : undefined
            const from = pts[r.from - data.weeks[0]][measure]
            const to = pts[r.to - data.weeks[0]][measure]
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
                <span className="tabular shrink-0 text-[12.5px] text-muted">
                  {fmt1(from)} → <span className="font-semibold text-ink">{fmt1(to)}</span>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
        {measure === 'value'
          ? 'What he was worth going into each week, valued the way Trade history prices a deal made that day. It falls as the season runs out, because there are fewer games left. Per game takes that out.'
          : 'How many points a game he was projected to add over a waiver pickup, going into each week.'}{' '}
        Zero means no better than a pickup, or hurt and never back. Weeks he was out are priced from when he did come back.
        {owners && ' Teams are who had him for that week\'s games; dashed is waivers.'}
      </p>
    </div>
  )
}
