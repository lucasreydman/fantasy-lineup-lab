import { useEffect, useRef, useState } from 'react'
import { pickName } from '../lib/dynasty'
import { KIND_LABEL, type TradeEval, type TradeKind, type TradeSide } from '../lib/history'
import type { Player, Team } from '../lib/types'
import { Who } from './bits'
import { shortName } from './PlayerRow'
import { PickBadge, pickLabel, pickOf, useUnit, type Unit } from './unit'
import { Dots, fmt1, glue, PlayerAvatar, PosText, signed, solid, TeamAvatar } from './ui'

const KIND_COLOR: Record<TradeKind, string> = {
  robbery: 'var(--color-down)',
  held: 'var(--color-wr)',
  flipped: 'var(--color-warn)',
  aged: 'var(--color-k)',
  fizzled: 'var(--color-muted)',
  even: 'var(--color-muted)',
  ungraded: 'var(--color-muted)',
}

const OTHERS = ['var(--color-wr)', 'var(--color-te)', 'var(--color-k)', 'var(--color-qb)']
/** One color a side. The accent is only ever you. */
const sideColors = (trade: TradeEval, me: number | null) => {
  let k = 0
  return trade.sides.map((s) => (s.rosterId === me ? 'var(--color-brand)' : OTHERS[k++ % OTHERS.length]))
}
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const yearFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

/** With a real minus sign, like the signed numbers beside it. */
const minus = (s: string) => s.replace('-', '−')
const money = (side: TradeSide) => `${side.faab > 0 ? '+' : '−'}$${Math.abs(side.faab)} FAAB`

/** What one side got, in a line, and in a two-team deal what it gave. */
export function Haul({ trade, rosterId, players }: { trade: TradeEval; rosterId: number; players: Map<string, Player> }) {
  const mine = trade.sides.find((s) => s.rosterId === rosterId)
  const other = trade.sides.length === 2 ? trade.sides.find((s) => s.rosterId !== rosterId) : undefined
  const list = (s: TradeSide) => {
    const parts = [
      ...s.gets.map((g) => {
        const pick = pickOf(g.id)
        return pick ? <span key={g.id} className="font-semibold">{solid(pickName(pick))}</span> : <Who key={g.id} id={g.id} players={players} />
      }),
      ...(s.faab > 0 ? [<span key="faab" className="font-semibold">{solid(`$${s.faab} FAAB`)}</span>] : []),
    ]
    return parts.length ? parts.flatMap((p, i) => (i ? [i === parts.length - 1 ? ' and ' : ', ', p] : [p])) : 'nothing'
  }
  if (!mine) return null
  return (
    <>
      Got {list(mine)}
      {other && <> for {list(other)}</>}
    </>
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
    return ` Injuries have ${side.injury > 0 ? 'handed' : 'cost'} ${nameOf(side.rosterId)} ${u.n(Math.abs(side.injury))}${who ? `: ${who}` : ''}. ${rest}.`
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
        }. ${others(now!)} lost this one at the table.${grew || shrank ? why : ''}`,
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
        headline: trade.ungraded === 'faab' ? "Not graded: FAAB can't be priced here" : u.market ? 'Not graded: part of it has no price' : 'Not graded: draft picks changed hands',
        detail:
          u.market
            ? trade.ungraded === 'faab'
              ? "One side was paid in FAAB, which has no price in dynasty value, so there's no telling who won. The deal isn't on anyone's trading record."
              : "Something in this deal has no price: picks from the league's first draft, or a trade from before the values began. It isn't on anyone's trading record."
            : trade.ungraded === 'picks'
            ? "Draft picks changed hands, and a pick isn't valued here, so calling a winner from the players alone would be wrong. The deal isn't on anyone's trading record."
            : "FAAB changed hands, and this league has spent too little of it to say what a dollar buys, so calling a winner from the players alone would be wrong. The deal isn't on anyone's trading record.",
      }
    default:
      return { headline: 'Fair deal', detail: 'Nothing in it on the day, nothing in it now.' }
  }
  }
}

/** The two columns of numbers every row of a card lines up on: what it was worth on the day, and now. */
const ROW = 'grid grid-cols-[minmax(0,1fr)_3.75rem_3.75rem] items-center gap-x-2'

/**
 * One trade: who got whom, and what it was worth on the day and is now. Why, how each player has
 * done and the week-by-week chart are behind "Show details".
 */
export function TradeCard({
  trade, meRosterId, players, nameOf, currentWeek, byId, focused, startOpen,
}: {
  trade: TradeEval
  meRosterId: number | null
  players: Map<string, Player>
  nameOf: (id: number) => string
  currentWeek: number
  byId: Map<number, Team>
  focused: boolean
  /** Its details show until they're closed. */
  startOpen: boolean
}) {
  const u = useUnit()
  const [tapped, setTapped] = useState<boolean | null>(null)
  const open = tapped ?? startOpen
  const over = currentWeek > trade.weeks[trade.weeks.length - 1]
  const colors = sideColors(trade, meRosterId)
  // Set apart, so a right-to-left name doesn't pull the numbers after it to its other side.
  const apart = (id: number) => `\u2068${nameOf(id)}\u2069`
  const { headline, detail } = story(trade, apart, playerMark, over, u)
  /** Something in it has a number. A swap of picks alone outside a dynasty league doesn't. */
  const priced = trade.sides.some((s) => s.gets.length > 0) || !trade.ungraded
  const charted = trade.weeks.length > 1 && priced
  return (
    <article
      id={`trade-${trade.id}`}
      className={`min-w-0 scroll-mt-20 rounded-2xl bg-panel p-4 pb-2 in-data-frame:scroll-mt-3 ring-1 transition-shadow duration-500 ${focused ? 'ring-2 ring-brand' : 'ring-transparent'}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <Dots className="text-[12px] font-semibold text-muted">
          <span>{solid((u.market ? yearFmt : dateFmt).format(trade.when))}</span>
          {!u.market && `Week ${trade.week}`}
        </Dots>
        <span className="flex flex-wrap gap-1.5 whitespace-nowrap">
          {trade.kind !== 'even' && !trade.ungraded && (
            <span
              className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
              style={{ color: KIND_COLOR[trade.kind], background: `color-mix(in srgb, ${KIND_COLOR[trade.kind]} 15%, transparent)` }}
            >
              {KIND_LABEL[trade.kind]}
            </span>
          )}
        </span>
      </header>

      <h4 className="mt-2 font-sans text-[16px] leading-snug font-bold">{headline}</h4>

      {priced && (
        <div className={`${ROW} mt-2 px-3 text-right text-[11px] text-faint`}>
          <span />
          <span>On the day</span>
          <span>{over && !u.market ? 'Final' : 'Now'}</span>
        </div>
      )}
      <div className={`${priced ? 'mt-1' : 'mt-3'} space-y-2`}>
        {trade.sides.map((s, i) => (
          <SideBlock
            key={s.rosterId}
            side={s}
            ungraded={!!trade.ungraded}
            open={open}
            color={open && charted ? colors[i] : null}
            players={players}
            team={byId.get(s.rosterId)}
            name={nameOf(s.rosterId)}
            nameOf={nameOf}
          />
        ))}
      </div>

      {open && (
        <>
          <p className="mt-3 text-[13px] leading-relaxed text-muted">
            {detail.split(MARK).map((part, i) => (i % 2 ? pickOf(part) ? <span key={i} className="font-semibold text-ink">a {pickName(pickOf(part)!)}</span> : <Who key={i} id={part} players={players} /> : glue(part)))}
          </p>
          {trade.mood && (
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              <span className={`font-semibold ${trade.mood === 'win-win' ? 'text-up' : 'text-down'}`}>{trade.mood === 'win-win' ? 'Win-win: ' : 'Lose-lose: '}</span>
              {trade.mood === 'win-win'
                ? "both sides' players have beaten what they were dealt for"
                : "neither side's players have lived up to what they were dealt for"}{' '}
              ({trade.sides.map((s) => `${apart(s.rosterId)} ${u.s(s.haulMove)}`).join(', ')}).
            </p>
          )}
          {charted && <ValueChart trade={trade} currentWeek={currentWeek} colors={colors} />}
        </>
      )}

      <button type="button" aria-expanded={open} onClick={() => setTapped(!open)} className="mt-1 min-h-10 w-full rounded-full px-4 text-[12.5px] font-semibold text-muted transition hover:bg-panel-2 hover:text-ink">
        {open ? 'Hide details' : 'Show details'}
      </button>
    </article>
  )
}

const RESULT_COLOR = { won: 'var(--color-up)', lost: 'var(--color-down)', even: 'var(--color-muted)' }

function SideBlock({
  side, ungraded, open, color, players, team, name, nameOf,
}: {
  side: TradeSide
  /** Part of the deal has no number, so there's no net to show for this side. */
  ungraded: boolean
  /** With how each player has done since. */
  open: boolean
  /** This side's line on the chart, when there's one to match. */
  color: string | null
  players: Map<string, Player>
  team: Team | undefined
  name: string
  nameOf: (id: number) => string
}) {
  const u = useUnit()
  const extras = [
    ...(side.faab ? [side.faabValue ? `${money(side)} (worth ${signed(side.faabValue, 1)})` : `${money(side)} (not valued)`] : []),
    ...side.picks.map((p) => `+ ${p} pick (not valued)`),
  ]
  const { result } = side
  const tint = RESULT_COLOR[result]
  return (
    <div
      className="rounded-xl px-3 py-2.5"
      style={{
        background: `color-mix(in srgb, ${tint} ${result === 'even' ? 0 : result === 'lost' ? 3 : 7}%, var(--color-panel-2))`,
        boxShadow: `inset 3px 0 0 ${tint}`,
      }}
    >
      <div className={ROW}>
        <span className="flex min-w-0 items-center gap-2">
          <TeamAvatar url={team?.avatarUrl ?? null} name={name} size={24} />
          <span className="min-w-0 text-[13.5px] leading-snug font-semibold break-words">
            {color && <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full align-middle" style={{ background: color }} />}
            {name} <span className="font-normal text-muted">got</span>
          </span>
        </span>
        {!ungraded && (
          <>
            <span className="tabular text-right text-[13px] text-muted">{u.s(side.thenNet)}</span>
            <span className="tabular text-right text-[15px] font-bold" style={{ color: result === 'even' ? 'var(--color-ink)' : tint }}>
              {u.s(side.nowNet)}
            </span>
          </>
        )}
      </div>
      <ul className="mt-2 space-y-1.5">
        {side.gets.map((g) => {
          const p = players.get(g.id)
          const move = g.nowValue - g.thenValue
          const unused = pickOf(g.id)
          const left = (at?: number) => (at ? solid(yearFmt.format(at)) : '')
          const held = g.flip || g.dropped ? 'while held' : 'since'
          const played = g.games ? `${fmt1(g.scored)} pts in ${g.games} ${held}` : u.market ? '' : `no games ${held}`
          const went = u.market
            ? [g.flip ? `traded on ${left(g.flip.at)}` : g.dropped ? `dropped ${left(g.dropped)}` : '']
            : [
                g.flip ? `traded on Wk ${g.flip.week}` : '',
                g.dropped ? `dropped Wk ${g.dropped}` : '',
                g.missed > 0 ? `missed ${g.missed} game${g.missed === 1 ? '' : 's'}` : '',
                open && g.injuryLoss >= 1 ? `${fmt1(g.injuryLoss)} lost to injury` : '',
              ]
          const note = went.filter(Boolean).join(' · ')
          return (
            <li key={g.id} className={`${ROW} text-[13px]`}>
              <span className="flex min-w-0 items-center gap-2">
                {unused ? <PickBadge round={unused.round} size={24} /> : <PlayerAvatar id={g.id} pos={p?.pos ?? '?'} size={24} />}
                <span className="min-w-0">
                  <span className="block leading-snug break-words">
                    {unused ? (
                      pickName(unused)
                    ) : (
                      <>
                        {shortName(p, g.id)} <span className="text-[10.5px]"><PosText pos={p?.pos ?? '?'} /></span>
                      </>
                    )}
                  </span>
                  {g.pick && <span className="block text-[11px] leading-snug text-faint">{unused ? `${nameOf(g.pick.from)}'s own pick` : `was ${pickLabel(g.pick, nameOf)}`}</span>}
                  {open && (played || !u.market) && (
                    <Dots className="tabular text-[11px] text-faint">
                      {!u.market && <span>{solid(`${fmt1(g.thenRate)} a week expected`)}</span>}
                      {played}
                    </Dots>
                  )}
                  {note && <Dots className="tabular text-[11px] text-warn">{note}</Dots>}
                </span>
              </span>
              <span className="tabular text-right text-[12.5px] text-muted">{minus(u.n(g.thenValue))}</span>
              <span className={`tabular text-right text-[12.5px] font-semibold ${move >= 10 * u.per ? 'text-up' : move <= -10 * u.per ? 'text-down' : 'text-ink'}`}>{minus(u.n(g.nowValue))}</span>
            </li>
          )
        })}
        {side.gets.length === 0 && !side.faab && !side.picks.length && <li className="text-[12px] text-faint">No players</li>}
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
