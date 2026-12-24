import type { TraderLine } from '../lib/history'
import type { Team } from '../lib/types'
import { Fold } from './Fold'
import { Dots, solid, TeamAvatar } from './ui'
import { useUnit } from './unit'

/**
 * Who's won the trade market: one row per manager, sorted by result, with the result
 * split into the three things it's made of. Every bar is on the same scale and grows
 * from its own zero line (right = points gained, left = lost), so a bar's length means
 * the same thing in every column and Deal + Read + Luck is the Result.
 */

const COLUMNS = [
  { key: 'thenNet', label: 'Deal', sign: '=', hint: 'won at the table, on the day' },
  { key: 'read', label: 'Read', sign: '+', hint: 'how the players have done since' },
  { key: 'injury', label: 'Luck', sign: '+', hint: 'injuries after the deal' },
] as const

const GRID = 'grid grid-cols-3 gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,12.5rem)_repeat(4,minmax(0,1fr))] sm:gap-x-5'

function Bar({
  value, max, luck, strong, label, title,
}: {
  value: number
  max: number
  /** Luck isn't anyone's doing: one neutral colour both ways, not green and red. */
  luck?: boolean
  strong?: boolean
  /** Column name, shown inside the cell where there's no header row (phones). */
  label?: string
  title: string
}) {
  const u = useUnit()
  const width = Math.min(50, (50 * Math.abs(value)) / max)
  const flat = Math.abs(value) < 0.5
  const color = luck ? 'var(--color-warn)' : value > 0 ? 'var(--color-up)' : 'var(--color-down)'
  return (
    <span className="min-w-0" title={title}>
      {label && <span className="mb-0.5 block text-[9.5px] font-semibold text-faint sm:hidden">{label}</span>}
      <span className="flex items-center gap-2">
        {/* On a phone the three parts are too narrow for a bar to mean anything: a marker and the number. */}
        {!strong && <span className="h-2 w-2 shrink-0 rounded-[2px] sm:hidden" style={{ background: flat ? 'var(--color-panel-3)' : color }} />}
        <span className={`relative flex-1 ${strong ? 'h-3.5' : 'hidden h-2.5 sm:block'}`}>
          <span className="absolute inset-y-[-3px] left-1/2 w-px bg-faint/70" />
          {!flat && (
            <span
              className={`absolute inset-y-0 ${width < 3 ? '' : value > 0 ? 'rounded-r-[4px]' : 'rounded-l-[4px]'}`}
              style={{ background: color, width: `${width}%`, minWidth: 3, ...(value > 0 ? { left: '50%' } : { right: '50%' }) }}
            />
          )}
        </span>
        <span className={`tabular shrink-0 ${u.market ? 'sm:w-14' : 'sm:w-9'} sm:text-right ${strong ? `${u.market ? 'w-14' : 'w-9'} text-right text-[14px] font-bold` : 'text-[12.5px] font-medium'} ${flat ? 'text-faint' : 'text-ink'}`}>
          {u.s(value, true)}
        </span>
      </span>
    </span>
  )
}

export function TradeMarket({
  board, teams, meRosterId, active, onPick,
}: {
  board: TraderLine[]
  teams: Map<number, Team>
  meRosterId: number | null
  /** The manager the trade list is filtered to, if any. */
  active: number | null
  onPick: (rosterId: number | null) => void
}) {
  const u = useUnit()
  // Injuries are part of a dynasty player's price already.
  const columns = u.market ? COLUMNS.filter((c) => c.key !== 'injury') : COLUMNS
  const grid = u.market ? GRID.replace('grid-cols-3', 'grid-cols-2').replace('repeat(4', 'repeat(3') : GRID
  // One scale for every bar on the chart.
  const max = Math.max(10, ...board.flatMap((b) => [b.nowNet, b.thenNet, b.read, b.injury].map(Math.abs)))
  const nameOf = (id: number) => teams.get(id)?.name ?? `Team ${id}`

  const mine = board.findIndex((b) => b.rosterId === meRosterId)

  return (
    <Fold
      title="Who has gained the most from trades?"
      note={u.market ? "All of a manager's deals added up" : "All of a manager's deals added up, good and bad luck included"}
      answer={board.length > 0 && <Dots><span>1.{'\u00a0'}{nameOf(board[0].rosterId)}</span>{mine > 0 && <span className="text-brand">You're {solid(`${mine + 1} of ${board.length}`)}</span>}</Dots>}
    >
      <p className="text-[12px] leading-relaxed text-muted">
        <span className="hidden sm:inline">Bars to the right are {u.market ? 'value' : 'points'} gained, to the left {u.market ? 'value' : 'points'} lost, all on one scale. </span>
        <span className="font-semibold text-ink">Result = Deal + Read{u.market ? '' : ' + Luck'}.</span> Tap a manager to see only their trades.
      </p>

      <div className={`${grid} mt-4 hidden border-b border-line pb-2 sm:grid`}>
        <span className="self-end text-[12px] font-semibold text-faint">Manager</span>
        <span>
          <span className="block text-[12px] font-bold">Result</span>
          <span className="block text-[10.5px] leading-tight text-faint">where their deals stand now</span>
        </span>
        {columns.map((c) => (
          <span key={c.key} className="relative">
            <span className="absolute top-0 -left-3.5 text-[12px] font-bold text-faint">{c.sign}</span>
            <span className="block text-[12px] font-bold" style={c.key === 'injury' ? { color: 'var(--color-warn)' } : undefined}>
              {c.label}
            </span>
            <span className="block text-[10.5px] leading-tight text-faint">{c.hint}</span>
          </span>
        ))}
      </div>

      <ul className="mt-1.5 sm:mt-0">
        {board.map((b, i) => {
          const team = teams.get(b.rosterId)
          const on = active === b.rosterId
          const name = nameOf(b.rosterId)
          return (
            <li key={b.rosterId} className="border-b border-line/50 last:border-b-0">
              <button
                type="button"
                onClick={() => onPick(on ? null : b.rosterId)}
                aria-pressed={on}
                className={`${grid} w-full items-center rounded-lg px-1.5 py-2.5 text-left transition hover:bg-panel-2 sm:py-2 ${on ? 'bg-panel-2 ring-1 ring-brand' : ''}`}
              >
                <span className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
                  <span className="tabular w-4 shrink-0 text-[11.5px] font-semibold text-faint">{i + 1}</span>
                  <TeamAvatar url={team?.avatarUrl ?? null} name={name} size={24} />
                  <span className="min-w-0">
                    <span className={`block break-words text-[13px] font-semibold ${b.rosterId === meRosterId ? 'text-brand' : ''}`}>{name}</span>
                    <Dots className="text-[10.5px] text-faint">{`${b.trades}\u00a0${b.trades === 1 ? 'deal' : 'deals'} · ahead in\u00a0${b.won}`}</Dots>
                  </span>
                </span>
                <Bar value={b.nowNet} max={max} strong label="Result" title={`${name}: ${u.s(b.nowNet)} across ${b.trades} deals, as things stand`} />
                <Bar value={b.thenNet} max={max} label="Deal" title={`Deal: ${u.s(b.thenNet)} on the day the trades were made`} />
                <Bar value={b.read} max={max} label="Read" title={`Read: ${u.s(b.read)} from how the players have done since, injuries aside`} />
                {!u.market && <Bar value={b.injury} max={max} luck label="Luck" title={`Luck: ${u.s(b.injury)} from injuries after the deal`} />}
              </button>
            </li>
          )
        })}
      </ul>

      <dl className="mt-3 grid gap-x-6 gap-y-1.5 border-t border-line pt-3 text-[11.5px] leading-relaxed text-muted sm:grid-cols-3">
        <div>
          <dt className="inline font-semibold text-ink">Deal. </dt>
          <dd className="inline">What the trades were worth the day they were made{u.market ? '' : ', on the projections at the time'}. Winning or losing at the table.</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Read. </dt>
          <dd className="inline">
            {u.market ? 'How far the players and picks have moved since, against what they were dealt for.' : 'How the players have done since, and are projected to do, injuries aside, against what they were dealt for.'} Buying cheap before a
            breakout shows here. One good read can be fortune; several in a row isn't.
          </dd>
        </div>
        {!u.market && (
        <div>
          <dt className="inline font-semibold" style={{ color: 'var(--color-warn)' }}>Luck. </dt>
          <dd className="inline">
            Injuries: games a traded player has missed since the deal, and the odds he misses more, at what he was dealt for. Minus for your own players, plus for
            the ones you sent away.
          </dd>
        </div>
        )}
      </dl>
    </Fold>
  )
}
