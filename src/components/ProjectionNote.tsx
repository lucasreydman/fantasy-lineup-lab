import type { ProjectionMode } from '../lib/scoring'
import type { BlendState } from '../lib/useProjections'

/** Nothing, as long as the page runs on Lineup Lab's full numbers. Which projections it uses is picked in Settings. */
export function ProjectionNote({ mode, blend }: { mode: ProjectionMode; blend: BlendState }) {
  if (mode === 'sleeper') return <p className="text-[12px] text-muted">Using Sleeper's projections. You can change that in Settings.</p>
  if (blend.error)
    return (
      <p className="flex flex-wrap items-center gap-2 text-[12px] text-down" title={`Couldn't load /api/market: ${blend.error}`}>
        Couldn't reach market data, showing Sleeper's numbers
        <button type="button" onClick={blend.retry} className="rounded-full bg-down/15 px-2.5 py-1 font-semibold transition hover:bg-down/25 active:scale-95">
          Retry
        </button>
      </p>
    )
  if (blend.ctx?.missing)
    return (
      <p className="text-[12px] text-warn">
        {blend.ctx.missing === 'all' ? "No sportsbook prices right now: these numbers are mostly Sleeper's and ESPN's." : 'Sportsbook numbers are missing for most players right now.'}
      </p>
    )
  return null
}
