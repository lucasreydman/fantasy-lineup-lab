import { useState } from 'react'
import { flushSync } from 'react-dom'
import type { TradeEval, TraderGrade, TraderRank } from '../lib/history'
import { page } from '../lib/scroller'
import type { Player, Team } from '../lib/types'
import { useMedia } from '../lib/useMedia'
import { Haul } from './TradeCard'
import { Dots, solid, TeamAvatar } from './ui'
import { useUnit, type Unit } from './unit'

const GRADE_COLOR: Record<TraderGrade, string> = {
  A: 'var(--color-up)',
  B: 'color-mix(in srgb, var(--color-up) 45%, var(--color-ink))',
  C: 'var(--color-ink)',
  D: 'var(--color-warn)',
  F: 'var(--color-down)',
}

/** Managers listed before "Show all": a long league doesn't push the trades off the screen. */
const TOP = 5

/** One line on how a manager's trading has gone: the deals on the day, and what the players have done since. */
function verdict(r: TraderRank, u: Unit): string {
  const deal = r.thenNet / u.per
  const read = r.read / u.per
  if (deal >= 10 && read >= 10) return 'Wins trades on the day, and the players have delivered since.'
  if (deal >= 10 && read <= -10)
    return deal + read >= 0 ? 'Wins trades on the day, though some of that has slipped since.' : "Wins trades on paper, but the players haven't backed it up."
  if (deal <= -10 && read >= 10)
    return deal + read >= 0 ? 'Overpays on the day, bailed out by how the players turned out.' : 'Overpays on the day, and has won only some of it back since.'
  if (deal <= -10 && read <= -10) return 'Loses trades on the day, and they have got worse since.'
  if (deal >= 10) return 'Wins trades on the day, and the players have done about as expected.'
  if (deal <= -10) return 'Loses trades on the day, and nothing since has changed that.'
  if (read >= 10) return "Fair trades on the day that have gone this manager's way."
  if (read <= -10) return 'Fair trades on the day that have gone the wrong way.'
  return 'Fair trades that have stayed about level.'
}

/** All of a manager's trades, the ungraded ones too. */
const involving = (trades: TradeEval[], id: number) => trades.filter((t) => t.sides.some((s) => s.rosterId === id)).length

const tone = (x: number) => (x > 0 ? 'text-up' : x < 0 ? 'text-down' : 'text-ink')

function GradeBadge({ grade, large }: { grade: TraderGrade; large?: boolean }) {
  const color = GRADE_COLOR[grade]
  return (
    <span
      className={`display flex shrink-0 items-center justify-center ${large ? 'size-12 rounded-xl text-[28px]' : 'size-8 rounded-lg text-[18px]'}`}
      style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}
    >
      <span className="sr-only">Grade </span>
      {grade}
    </span>
  )
}

/**
 * Every manager ranked on what he gains per trade, and the report card of the one picked:
 * in the list on a phone, beside it on anything wide. It opens on yours.
 */
export function ManagerGrades({
  ranks, trades, teams, players, meRosterId, onTrades, onJump,
}: {
  ranks: TraderRank[]
  trades: TradeEval[]
  teams: Map<number, Team>
  players: Map<string, Player>
  meRosterId: number | null
  /** List one manager's trades. */
  onTrades: (rosterId: number) => void
  /** Go to one trade's card. */
  onJump: (tradeId: string) => void
}) {
  const u = useUnit()
  const wide = useMedia('(min-width: 1024px)')
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useState<number | null>(() => (ranks.find((r) => r.rosterId === meRosterId) ?? ranks[0]).rosterId)
  // On a wide screen the card's place is always filled.
  const open = ranks.find((r) => r.rosterId === picked) ?? (wide ? ranks[0] : undefined)
  const nameOf = (id: number) => teams.get(id)?.name ?? `Team ${id}`
  const short = ranks.length > TOP + 2
  const shown = all || !short ? ranks : ranks.filter((r) => r.rank <= TOP || r.rosterId === meRosterId || r === open)
  /** The row tapped stays under the finger when a card above it closes. */
  const pick = (row: HTMLElement, id: number | null) => {
    const top = row.getBoundingClientRect().top
    flushSync(() => setPicked(id))
    page().scrollTop += row.getBoundingClientRect().top - top
  }
  const card = (r: TraderRank) => (
    <ReportCard rank={r} of={ranks.length} trades={trades} players={players} team={teams.get(r.rosterId)} name={nameOf(r.rosterId)} me={r.rosterId === meRosterId} headed={wide} onTrades={onTrades} onJump={onJump} />
  )
  return (
    <section>
      <h3 className="text-[18px]">Who trades best</h3>
      <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
        {u.market ? 'Ranked on value gained per trade.' : "Ranked on points gained per trade. Injuries don't affect the grade."}
      </p>
      <div className="mt-3 grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-2xl bg-panel">
          <ol>
            {shown.map((r) => {
              const on = open === r
              const name = nameOf(r.rosterId)
              return (
                <li key={r.rosterId} className="border-b border-line/50 last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={wide ? undefined : on}
                    aria-pressed={wide ? on : undefined}
                    onClick={(e) => pick(e.currentTarget, on && !wide ? null : r.rosterId)}
                    className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-panel-2 ${on && wide ? 'bg-panel-2' : ''}`}
                  >
                    <span className="tabular w-5 shrink-0 text-[13px] font-semibold text-muted">{r.rank}</span>
                    <GradeBadge grade={r.grade} />
                    <TeamAvatar url={teams.get(r.rosterId)?.avatarUrl ?? null} name={name} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[14px] leading-snug font-semibold break-words ${r.rosterId === meRosterId ? 'text-brand' : ''}`}>{name}</span>
                      <Dots className="text-[11.5px] text-faint">{`${r.trades} ${r.trades === 1 ? 'trade' : 'trades'}${involving(trades, r.rosterId) > r.trades ? ' graded' : ''} · ${r.now.won} won`}</Dots>
                    </span>
                    <span className="shrink-0 text-right leading-tight">
                      <span className="tabular block text-[15px] font-bold">{u.s(r.perDeal)}</span>
                      <span className="block text-[10.5px] text-faint">per trade</span>
                    </span>
                    <span aria-hidden className={`shrink-0 text-[18px] leading-none text-muted transition-transform lg:hidden ${on ? 'rotate-90' : ''}`}>
                      ›
                    </span>
                  </button>
                  {on && !wide && <div className="px-3.5 pb-4">{card(r)}</div>}
                </li>
              )
            })}
          </ol>
          {short && (
            <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="w-full border-t border-line/50 px-4 py-3 text-[13px] font-semibold text-muted transition hover:bg-panel-2 hover:text-ink">
              {all ? 'Show fewer' : `Show all ${ranks.length} managers`}
            </button>
          )}
        </div>
        {wide && open && <div className="min-w-0 rounded-2xl bg-panel p-5">{card(open)}</div>}
      </div>
    </section>
  )
}

function ReportCard({
  rank: r, of, trades, players, team, name, me, headed, onTrades, onJump,
}: {
  rank: TraderRank
  of: number
  trades: TradeEval[]
  players: Map<string, Player>
  team: Team | undefined
  name: string
  me: boolean
  /** With the manager's name on top. Off inside the list, where his row already has it. */
  headed: boolean
  onTrades: (rosterId: number) => void
  onJump: (tradeId: string) => void
}) {
  const u = useUnit()
  // Rounded as they're shown, so the two parts always add up to the grade's number.
  const shown = (x: number) => (u.market ? Math.round(x) : Math.round(x * 10) / 10)
  const count = involving(trades, r.rosterId)
  const day = shown(r.thenNet / r.trades)
  const since = shown(shown(r.perDeal) - day)
  const only = r.trades === 1 ? trades.find((t) => !t.ungraded && t.sides.some((s) => s.rosterId === r.rosterId)) : undefined
  const deals = only
    ? [{ label: me ? 'Your trade' : 'The trade', tradeId: only.id, value: r.sharp }]
    : [r.best && { label: 'Best trade', ...r.best }, r.worst && { label: 'Worst trade', ...r.worst }].filter((x) => !!x)
  const hurt = !u.market && Math.abs(r.injury) >= 1
  const facts: [string, string][] = [
    ...(only ? [] : [['Record', `${r.now.won} won, ${r.now.lost} lost${r.now.even ? `, ${r.now.even} even` : ''}`] as [string, string]]),
    ...(!only && (r.fleeces || r.fleeced) ? [['Fleeces', `${r.fleeces} won, ${r.fleeced} lost`] as [string, string]] : []),
    ...(hurt
      ? [['Injuries', `${r.injury < 0 ? 'cost' : 'gave back'} ${u.n(Math.abs(r.injury))} in all, not counted here`] as [string, string]]
      : []),
    ...(only ? [] : [['Total gained', u.s(r.sharp)] as [string, string]]),
  ]
  return (
    <div>
      {headed && (
        <div className="mb-3 flex items-center gap-3">
          <GradeBadge grade={r.grade} large />
          <TeamAvatar url={team?.avatarUrl ?? null} name={name} size={40} />
          <div className="min-w-0">
            <h4 className={`font-sans text-[17px] leading-snug font-bold break-words ${me ? 'text-brand' : ''}`}>{name}</h4>
            <p className="text-[12.5px] text-muted">
              {me ? "You're " : ''}
              {solid(`${r.rank} of ${of}`)}
            </p>
          </div>
        </div>
      )}
      {!only && <p className="text-[13.5px] leading-relaxed">{verdict(r, u)}</p>}

      <p className="mt-3 text-[11.5px] text-muted">{u.market ? 'Value' : 'Points'} gained per trade</p>
      <dl className="mt-1.5 grid grid-cols-3 gap-2">
        {[
          { label: 'On the day', value: day, sign: '' },
          { label: 'Since then', value: since, sign: '+' },
          { label: 'Overall', value: shown(r.perDeal), sign: '=' },
        ].map((x) => (
          <div key={x.label} className="relative min-w-0 rounded-xl bg-panel-2 px-2 py-2 text-center">
            {x.sign && (
              <span aria-hidden className="absolute top-1/2 -left-1 z-10 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-panel text-[13px] leading-none font-bold text-muted">
                {x.sign}
              </span>
            )}
            <dt className="text-[11.5px] text-muted">{x.label}</dt>
            <dd className={`tabular text-[17px] font-bold ${tone(x.value)}`}>{u.s(x.value)}</dd>
          </div>
        ))}
      </dl>

      <dl className="mt-3 space-y-1.5 text-[13px]">
        {facts.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="shrink-0 text-muted">{k}</dt>
            <dd className="tabular text-right font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <ul className="mt-3 space-y-2">
        {deals.map((d) => {
          const t = trades.find((x) => x.id === d.tradeId)
          // Its own card counts the injuries, so say when this number doesn't.
          const aside = t && !u.market && Math.abs(t.sides.find((s) => s.rosterId === r.rosterId)?.injury ?? 0) >= 1
          return (
            t && (
              <li key={d.label}>
                <button type="button" onClick={() => onJump(t.id)} className="flex w-full items-start gap-3 rounded-xl bg-panel-2 px-3 py-2.5 text-left transition hover:bg-panel-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11.5px] text-muted">{d.label}{aside && ', injuries aside'}</span>
                    <span className="mt-0.5 block text-[13px] leading-relaxed">
                      <Haul trade={t} rosterId={r.rosterId} players={players} />
                    </span>
                  </span>
                  <span className={`tabular shrink-0 text-[14px] font-bold ${tone(d.value)}`}>{u.s(d.value)}</span>
                </button>
              </li>
            )
          )
        })}
      </ul>

      {count > 1 && (
        <button type="button" onClick={() => onTrades(r.rosterId)} className="mt-3 w-full rounded-full bg-panel-3 px-4 py-2.5 text-[13px] font-semibold transition hover:bg-line">
          {me ? 'See your' : 'See all'} {count} trades
        </button>
      )}
    </div>
  )
}
