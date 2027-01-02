import type { ReactNode } from 'react'
import { useWay } from '../lib/lazer'
import { HowMade } from './HowMade'
import { Overlay } from './Overlay'

type Step = { title: string; body: ReactNode }

/** From Sleeper's and ESPN's numbers (LAZER v0). */
const BLEND: Step[] = [
  {
    title: 'Sleeper and ESPN',
    body: 'Their two projections averaged, so neither site alone decides it. Where the books have no price (most bench and waiver players, kickers, defenses, fumbles and bonuses), that’s most of the number.',
  },
  {
    title: 'The betting line',
    body: 'Player props from Pinnacle (the sharpest book) and Underdog: passing, rushing and receiving yards, receptions, attempts, anytime TD. Real money moves these lines, so wherever a book has a price, it carries 70–85% of the weight on that stat.',
  },
  {
    title: 'Game script',
    body: "Each team's implied point total and the spread, applied to the stats the books didn't price. A team expected to score 30 gets more touchdowns than one expected to score 17; big favorites run more, big underdogs throw more.",
  },
  {
    title: 'Weather',
    body: 'Bad weather takes a little off passing, catching and kicking. His card shows how much.',
  },
]

/** From LAZER's own model first (v2). */
const OWN: Step[] = [
  {
    title: 'LAZER’s own number',
    body: 'Worked out from his past games, his part in the offense, who else is out, his opponent and the odds on the game. No other projection goes into it. Individual defenders start from Sleeper’s number instead.',
  },
  {
    title: 'Sleeper and ESPN',
    body: 'Their projections are mixed in, each counting for about as much as LAZER’s own. His card shows what each one changed.',
  },
  {
    title: 'The betting line',
    body: 'Player props from the sportsbooks: yards, catches, touchdowns and more. Where there’s a line on him, his number moves about halfway to it.',
  },
  {
    title: 'His team’s total',
    body: 'What a team’s receivers catch has to match what its quarterback throws, so their numbers are made to fit. And when only LAZER likes a player, his number is held down: players like that have usually scored less than it says.',
  },
  {
    title: 'Weather',
    body: 'Bad weather takes a little off passing and catching. His card shows how much.',
  },
]

const ALWAYS: Step[] = [
  {
    title: 'Health',
    body: 'Out and IR players go to zero. A Questionable player counts at his chance of playing, from the latest practice report (ESPN and NFL.com): about 98% after a full practice, 80% limited, 11% if he missed the week’s last one. Quarterbacks and concussions run lower.',
  },
  {
    title: 'During games',
    body: 'A projection is fixed at kickoff. A game in progress counts the points scored so far plus the projection for the time left; a finished game counts what was actually scored. Lineups are the best projected one for each week, but a player whose game has kicked off stays where his manager had him.',
  },
]

export function LabProjectionsIntro({ onClose }: { onClose: () => void }) {
  const way = useWay()
  const steps = [...(way === 'own' ? OWN : way === 'blend' ? BLEND : []), ...ALWAYS]
  return (
    <Overlay onClose={onClose} aria-labelledby="lab-intro-title" className="flex max-h-[92dvh] max-w-lg flex-col">
        {/* The button sits outside the scroll area: on a phone the explanation scrolls, and the
          live counts loading in must never shift it under a thumb. */}
        <div tabIndex={0} className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain pb-4 focus-visible:-outline-offset-2">
        <div className="px-6 pt-6 pb-2">
          <div className="text-[12px] font-semibold text-brand">Projections</div>
          <h2 id="lab-intro-title" className="mt-1 text-[22px] font-bold">
            What are LAZER projections?
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            LAZER is the projection engine behind Lineup Lab: it works out what every player should score each week. <HowMade /> Every number is scored with your league's exact settings.
          </p>
        </div>
        <ol className="space-y-3 px-6 py-3">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[12px] font-bold text-brand">
                {i + 1}
              </span>
              <div>
                <div className="text-[14px] font-semibold">{s.title}</div>
                <div className="text-[13px] leading-relaxed text-muted">{s.body}</div>
              </div>
            </li>
          ))}
        </ol>
        <div className="mx-6 rounded-xl bg-panel-2 px-4 py-3 text-[12.5px] leading-relaxed text-muted">
          The numbers are worked out again all week as lines, reports and forecasts change. {way === 'blend' && "Later weeks are Sleeper's projection with the chance a hurt player is back. "}
          {way === 'own' && 'Later weeks mix LAZER’s own number with Sleeper’s, and count the chance a hurt player is back. '}
          Tap a player to see each step, and when it was last checked.
        </div>
        </div>
        <div className="shrink-0 border-t border-line px-6 pt-4 pb-5">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl bg-brand px-4 py-3 text-[14px] font-semibold text-bg transition hover:brightness-110 active:scale-[0.98]"
          >
            Got it
          </button>
        </div>
    </Overlay>
  )
}
