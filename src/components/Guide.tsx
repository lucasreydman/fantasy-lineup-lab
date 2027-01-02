import type { ReactNode } from 'react'
import { HOW_MADE } from '../lib/lazer'
import { Sheet } from './Sheet'
import { GradeChip, posColor } from './ui'

const PAGES: { name: string; body: ReactNode }[] = [
  {
    name: 'My team',
    body: "Start here. \"Do this in Sleeper, in order\" lists every move worth making: work down from the top. Each one shows when it locks and, if it adds points, how many. Below it are your best lineup, your bench, where you're strong or thin next to the rest of the league, and the best free agents for your team.",
  },
  {
    name: 'Matchup',
    body: "This week's score and your chance of winning, updated during the games. Your league's other games are along the top: tap one to see it. In a chopped league, where the lowest score each week is out, it shows each team's chance of being lowest.",
  },
  {
    name: 'Trade lab',
    body: "Test a trade before you offer it. Pick a team and add players to each side, and you'll see each team's best lineup and points before and after, for this week or the rest of the season. If the trade leaves a roster too full or too short, the app picks who to drop or add and marks it AUTO. You can change its pick.",
  },
  { name: 'Player rankings', body: "Every player ranked for your league's scoring and lineup. Show only free agents, only your players, or one position. Value trends shows who's rising and falling, what any player was worth week by week and for whom, and the league's best pickups. Compare puts up to four players side by side and shows what separates them, step by step. Open it there, from any player's card, or with Why? on My team." },
  {
    name: 'Power rankings',
    body: "Every team, from strongest to weakest. The rest of the season is played out thousands of times to give each team's chance of making the playoffs and winning the title. A chopped league has no playoffs, so there it only ranks the teams.",
  },
  { name: 'Trade history', body: 'Who trades best in your league, with a report card for every manager, then every trade this season, judged twice: on the day it was made, and as it stands now. In a dynasty league that covers draft picks too, back to the first season.' },
]

type Term = { word: ReactNode; body: ReactNode }

const MOVES: Term[] = [
  { word: '+3.7 pts', body: "What a move adds to your lineup, not what the player scores. If he's projected for 12 and the player he replaces for 9, that's +3. For a lineup swap that's this week. For a pickup it's every week left, added up." },
  { word: 'exp. pts', body: "Expected points: a pickup's points, with each week counted only as much as your chance of still being in the running by then." },
  { word: 'Locks', body: 'When the first player in the move starts his game. After that, Sleeper won\'t let you move him, so do the moves that lock first, first.' },
  { word: 'Claim', body: "A request in Sleeper for a player on waivers. He isn't on your team until it goes through, and another team can get him instead. \"Claim by\" is the last time to put it in. Sleeper doesn't show Lineup Lab your pending claims, so the claim stays on your list until it goes through." },
  { word: 'Toss-up', body: 'The two are so close that either is fine.' },
  { word: '+2.1 if you check', body: "The player might not play. That's what you gain by checking the news before kickoff and using the backup if he's out." },
]

const DYNASTY: Term[] = [
  { word: 'Long-term value', body: "What a player or draft pick is worth for the years ahead, from expert rankings. The best player is worth about 10,000. It's in the Trade lab, Player rankings and Power rankings, and on each player's card." },
  { word: 'Trading picks', body: 'In the Trade lab, tap Add player or pick. You see what the deal does for this season, and what it does long-term.' },
  { word: 'Who to drop', body: "Drops count the years ahead, so you won't be told to cut a good young player for a few points this week." },
  { word: 'Old trades', body: 'A pick that has been used counts as the player it became.' },
]

const NUMBERS: Term[] = [
  {
    word: 'Proj and pace',
    body: "Before a game, the number is what a player is projected to score in your league's scoring (proj). During it, the big number is the points he has and the small one his pace: those points plus what's projected for the time left. After it, the big number is what he scored and the small one what he'd been projected for.",
  },
  {
    word: 'LAZER or Sleeper projections',
    body: `Sleeper's are the ones you see in Sleeper. LAZER is Lineup Lab's own projection engine. ${HOW_MADE} Weather and injury news count too, so this week's numbers move until kickoff. Pick which to use in Settings. Tap a player to see each step and when it was last checked.`,
  },
  {
    word: 'Weather',
    body: "The small picture beside a player's opponent: a roof, clear, cloudy, windy, rain, snow or cold. Red is bad weather that players at his position have scored less in. Tap him for the forecast and how much less. In bad weather, LAZER's projections for quarterbacks, receivers, tight ends and kickers are lowered a little. Forecasts by Open-Meteo.com.",
  },
  {
    word: 'Q, D, O and IR',
    body: 'Questionable, doubtful, out and injured reserve. "80% to play" is his chance of playing that week. This week\'s LAZER projection already allows for it; Sleeper\'s may not. For later weeks, My team shows what he\'d score if he plays, with the chance underneath.',
  },
  {
    word: 'Value',
    body: "How much better a player is than one you could easily replace him with: the best at his position left over once every team's starting spots are filled. Leads that rarely last, like a kicker's, count for less. It's how a running back can be worth more than a quarterback who outscores him.",
  },
  { word: <span style={{ color: posColor('RB') }}>RB12</span>, body: 'His rank at his position for the rest of the season: RB12 is the 12th-best running back.' },
  {
    word: <GradeChip pos="WR" grade={1} shade="Low-end" />,
    body: 'His grade. In a 10-team league the top 10 receivers are WR1s, the next 10 are WR2s, and so on. High-end, mid and low-end are the top, middle and bottom third of that group.',
  },
  { word: 'Tier', body: "Players close enough in value to be nearly interchangeable. A new tier starts where there's a real drop." },
  {
    word: 'Favorite, Contender, Bubble, Longshot',
    body: "Before the playoffs, how strong a team is, best to worst. In the playoffs, its chance of winning the title. Eliminated or Missed playoffs means it can't win it.",
  },
]

const TRADES: Term[] = [
  { word: 'Trade points', body: 'How much more a side\'s players give than ones it could easily replace them with. "On the day" is what was expected then. "Now" is how it has turned out so far.' },
  { word: 'Grade', body: 'What a manager gains per trade, A to F. Making more trades does not raise it, and injuries do not lower it.' },
  { word: 'Win-win, Lose-lose', body: "Both sides' players have beaten what was expected of them, or both have fallen short." },
  { word: 'Fleece', body: 'Lopsided on the day, and it still is, even ignoring injuries.' },
  { word: 'Still ahead', body: 'The side that won on the day is still winning.' },
  { word: 'Turned around', body: 'The other side leads now.' },
  { word: 'Broke one way', body: 'Fair on the day, one-sided since.' },
  { word: 'Evened out', body: 'One-sided on the day, about even now.' },
  { word: 'Fair deal', body: 'About even both times.' },
]

/** Everything in the app, in plain words. */
export function Guide({ onTour, onClose }: { /** Missing when there's no league open to look around. */ onTour?: () => void; onClose: () => void }) {
  return (
    <Sheet title="How it works" onClose={onClose}>
      <div className="space-y-7 px-5 py-5">
        <section>
          <p className="text-[14px] leading-relaxed">
            Lineup Lab reads your Sleeper league, works out your best moves and tells you what to do.{' '}
            <b className="font-semibold">It can't change anything in Sleeper.</b> Make each move there. It usually shows up here within five minutes, sometimes ten, or right away with Refresh in Settings.
          </p>
          {onTour && (
            <button type="button" onClick={onTour} className="mt-4 w-full rounded-xl bg-brand px-4 py-3 text-[14px] font-semibold text-bg transition hover:brightness-110">
              Take the one-minute tour
            </button>
          )}
        </section>
        <section>
          <h3 className="text-[16px]">What's on each page</h3>
          <Terms items={PAGES.map((p) => ({ word: p.name, body: p.body }))} />
        </section>
        <section>
          <h3 className="text-[16px]">Words on your moves</h3>
          <Terms items={MOVES} />
        </section>
        <section>
          <h3 className="text-[16px]">Player and team numbers</h3>
          <Terms items={NUMBERS} />
        </section>
        <section>
          <h3 className="text-[16px]">Words in Trade history</h3>
          <Terms items={TRADES} />
        </section>
        <section>
          <h3 className="text-[16px]">In a dynasty league</h3>
          <Terms items={DYNASTY} />
        </section>
        <section>
          <h3 className="text-[16px]">Good to know</h3>
          <Terms
            items={[
              { word: 'Tap a player', body: "On most pages this opens his card: his injury, his latest news and this week's projection. With LAZER projections on, it also shows how the number was worked out." },
              { word: 'Switch leagues', body: "Tap your league's name at the top." },
              { word: 'Share a trade', body: "In your browser, set it up in the Trade lab and copy the page's address. Whoever you send it to sees the same trade." },
              { word: 'Signing in', body: "It's only your Sleeper username. There's no password, because Sleeper lets anyone read a league." },
            ]}
          />
        </section>
      </div>
    </Sheet>
  )
}

const Terms = ({ items }: { items: Term[] }) => (
  <dl className="mt-3 space-y-3.5">
    {items.map((x, i) => (
      <div key={i}>
        <dt className="text-[14px] font-semibold">{x.word}</dt>
        <dd className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{x.body}</dd>
      </div>
    ))}
  </dl>
)
