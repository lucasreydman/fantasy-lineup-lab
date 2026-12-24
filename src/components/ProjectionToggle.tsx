import { useState } from 'react'
import type { ProjectionMode } from '../lib/scoring'
import type { BlendState } from '../lib/useProjections'
import { LabProjectionsIntro } from './LabProjectionsIntro'
import { Spinner } from './ui'

const OPTIONS: { m: ProjectionMode; label: string }[] = [
  { m: 'lab', label: 'Lineup Lab' },
  { m: 'sleeper', label: 'Sleeper' },
]

/** Which projections the page runs on. Lineup Lab's are the default; Sleeper's are the plain alternative. */
export function ProjectionToggle({
  mode, onChange, blend,
}: {
  mode: ProjectionMode
  onChange: (m: ProjectionMode) => void
  blend: BlendState
}) {
  const [intro, setIntro] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Projections</span>
      <div className="flex rounded-full bg-panel-2 p-1 ring-1 ring-line">
        {OPTIONS.map((o) => (
          <button
            key={o.m}
            type="button"
            onClick={() => onChange(o.m)}
            aria-pressed={mode === o.m}
            className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition ${
              mode === o.m ? (o.m === 'lab' ? 'bg-wr text-bg' : 'bg-teal text-bg') : 'text-muted hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setIntro(true)}
        aria-label="What are Lineup Lab projections?"
        className="flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-semibold text-muted ring-1 ring-line hover:text-ink"
      >
        ?
      </button>
      {mode === 'lab' && !blend.ctx && !blend.error && <Spinner />}
      {mode === 'lab' && blend.error && (
        <span className="flex items-center gap-2 text-[11.5px] text-down" title={`Couldn't load /api/market: ${blend.error}`}>
          Couldn't reach market data, showing Sleeper's numbers
          <button
            type="button"
            onClick={blend.retry}
            className="rounded-full bg-down/15 px-2.5 py-1 font-semibold transition hover:bg-down/25 active:scale-95"
          >
            Retry
          </button>
        </span>
      )}
      {mode === 'lab' && blend.ctx?.missing && (
        <span className="text-[11.5px] text-warn">
          {blend.ctx.missing === 'all'
            ? "No sportsbook prices right now: these numbers are mostly Sleeper's and ESPN's."
            : 'Most player prices are missing right now.'}
        </span>
      )}
      {intro && <LabProjectionsIntro ctx={blend.ctx} onClose={() => setIntro(false)} />}
    </div>
  )
}
