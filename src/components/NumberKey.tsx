import { useState, type ReactNode } from 'react'
import { Sheet } from './Sheet'

/** Opens the key to a player's numbers: what each one is, by where his game stands, and where it comes from. */
export function NumberKeyButton({ lab }: { /** Lineup Lab's projections are in use, not Sleeper's alone. */ lab: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap text-muted ring-1 ring-line transition after:absolute after:-inset-2.5 after:content-[''] hover:text-ink"
      >
        What's proj?
      </button>
      {open && <NumberKey lab={lab} onClose={() => setOpen(false)} />}
    </>
  )
}

function NumberKey({ lab, onClose }: { lab: boolean; onClose: () => void }) {
  return (
    <Sheet title="What the numbers mean" onClose={onClose}>
      <div className="space-y-6 px-5 py-5">
        <ul className="overflow-hidden rounded-2xl bg-panel-2">
          <Example when="Before his game" main="16.0" note="proj" soft>
            What he's projected to score.
          </Example>
          <Example when="During his game" clock="Q3 8:57" main="10.0" note="pace 16.4">
            Points so far, then his pace: where he'd finish. Here 40% of the game is left, so 40% of his 16.0 projection (6.4) is added to his 10.0.
          </Example>
          <Example when="After his game" main="18.2" note="proj 16.0">
            What he scored, then what he was projected for before kickoff.
          </Example>
        </ul>
        <div>
          <h3 className="text-[16px]">Where they come from</h3>
          <dl className="mt-3 space-y-3 text-[13px] leading-relaxed">
            <Source word="Points">Sleeper's live stats, in your league's scoring.</Source>
            <Source word="Projections">
              {lab
                ? "Lineup Lab's: Sleeper's and ESPN's averaged, then adjusted for sportsbook prices, the weather and his chance of playing. They move through the week as news comes in. Tap a player to see how his was worked out."
                : "Sleeper's, in your league's scoring."}{' '}
              You can change which to use in Settings.
            </Source>
            <Source word="Team totals">Its starters added up the same way. "On pace for" is points so far plus what's still to come.</Source>
            <Source word="Hurt mid-game">Once the news says he's out, his pace stops at the points he has. If he's questionable to return, half of what's left counts.</Source>
            <Source word="WR2 and WR24">The badge by his name is his grade: WR1s are the best group at the position, then WR2s, and so on. The number after his position is his exact rank. Both are for the rest of the season.</Source>
            <Source word="Colors">
              On a projection, <b className="font-semibold text-up">green</b> is strong for his position, <b className="font-semibold text-ink">white</b> is solid and{' '}
              <b className="font-semibold text-warn">yellow</b> is weak.
            </Source>
          </dl>
        </div>
      </div>
    </Sheet>
  )
}

function Example({ when, clock, main, note, soft, children }: { when: string; clock?: string; main: string; note: string; soft?: boolean; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <span>
        <span className="block text-[14px] font-semibold">
          {when}
          {clock && <span className="ml-2 text-[12px] text-up">{clock}</span>}
        </span>
        <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">{children}</span>
      </span>
      <span className="tabular text-right leading-tight">
        <span className={`block text-[18px] font-bold ${soft ? 'text-muted' : ''}`}>{main}</span>
        <span className="block text-[12px] text-muted">{note}</span>
      </span>
    </li>
  )
}

const Source = ({ word, children }: { word: string; children: ReactNode }) => (
  <div>
    <dt className="font-semibold">{word}</dt>
    <dd className="text-muted">{children}</dd>
  </div>
)
