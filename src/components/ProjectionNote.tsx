import { lazerNotes, useAge, useLazer } from '../lib/lazer'
import { useModeSwitch } from '../lib/modeSwitch'
import type { ProjectionMode } from '../lib/scoring'

/** Nothing, as long as Lineup Lab's numbers are whole and up to date. Which projections a page uses is picked in Settings. */
export function ProjectionNote({ mode, replay, onNew }: { mode: ProjectionMode; /** The demo, playing this week again. */ replay?: number; /** A tap on "Try again" is done: for a page that doesn't follow the numbers by itself. */ onNew?: () => void }) {
  if (replay) return <p className="text-[12px] text-muted">Week {replay} again, with Sleeper's projections from then.</p>
  return mode === 'sleeper' ? <SleeperNote /> : <LazerNote onNew={onNew} />
}

function SleeperNote() {
  const setMode = useModeSwitch()
  return (
    <p className="text-[12px] text-muted">
      Using Sleeper's projections.{' '}
      <button type="button" onClick={() => setMode('lab')} className="relative font-semibold text-brand after:absolute after:-inset-2 after:content-[''] hover:underline">
        Use Lineup Lab's
      </button>
    </p>
  )
}

function LazerNote({ onNew }: { onNew?: () => void }) {
  const lazer = useLazer()
  const notes = lazerNotes(useAge(lazer))
  if (!notes.length) return null
  return (
    <div className="basis-full text-[12px] leading-relaxed text-pretty text-warn" role="status">
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
      {lazer.problem && (
        <button type="button" onClick={() => void lazer.retry().then(onNew)} className="relative mt-1 rounded-full bg-warn/15 px-2.5 py-1 font-semibold transition after:absolute after:-inset-2 after:content-[''] hover:bg-warn/25 active:scale-95">
          Try again
        </button>
      )}
    </div>
  )
}
