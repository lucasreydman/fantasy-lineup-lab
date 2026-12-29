import { edge, setCompare, useCompare } from '../lib/compare'
import { SleeperIcon } from './SleeperIcon'
import { fmt1 } from './ui'

/** Shows or hides Sleeper's projection beside each player's. Only where Lineup Lab's numbers are in use: otherwise they're the same. */
export function CompareSwitch({ lab, className = '' }: { lab: boolean; className?: string }) {
  const on = useCompare()
  if (!lab) return null
  return (
    <div className={className}>
      <button type="button" role="switch" aria-checked={on} onClick={() => setCompare(!on)} className="flex min-h-10 w-full items-center gap-2 text-left text-[12.5px] font-semibold">
        <SleeperIcon size={16} />
        <span className="flex-1">Compare to Sleeper</span>
        <span aria-hidden className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition ${on ? 'bg-brand' : 'bg-line'}`}>
          <span className={`size-5 rounded-full bg-white shadow transition ${on ? 'translate-x-4' : ''}`} />
        </span>
      </button>
      {on && (
        <p className="pb-2 text-[11.5px] text-muted">
          <span className="whitespace-nowrap"><span className="font-semibold text-up">▲</span> undervalued on Sleeper</span>, <span className="whitespace-nowrap"><span className="font-semibold text-down">▼</span> overvalued</span>
        </p>
      )}
    </div>
  )
}

/** Under a player's number: Sleeper's, and how far Lineup Lab is above or below it. `ours` is left out mid-game, when the number on show isn't a projection. */
export function VsSleeper({ ours, sleeper, right = true }: { ours: number | null; sleeper: number | undefined; right?: boolean }) {
  const on = useCompare()
  if (!on || sleeper === undefined) return null
  const gap = ours === null ? null : edge(ours, sleeper)
  const said = gap === null ? '' : gap > 0 ? `, undervalued by ${fmt1(gap)}` : gap < 0 ? `, overvalued by ${fmt1(-gap)}` : ', the same'
  return (
    <span className={`tabular mt-0.5 flex flex-col text-[10.5px] leading-tight font-normal whitespace-nowrap ${right ? 'items-end' : 'items-start'}`}>
      <span className="sr-only">{`Sleeper has ${fmt1(sleeper)}${said}`}</span>
      <span aria-hidden className="flex items-center gap-1 text-muted">
        <SleeperIcon size={11} />
        {fmt1(sleeper)}
      </span>
      {gap !== null && (
        <span aria-hidden className={`font-semibold ${gap > 0 ? 'text-up' : gap < 0 ? 'text-down' : 'text-faint'}`}>
          {gap > 0 ? `▲ ${fmt1(gap)}` : gap < 0 ? `▼ ${fmt1(-gap)}` : 'same'}
        </span>
      )}
    </span>
  )
}
