/** The tabs, by the names the address uses. */
export type TourView = 'team' | 'matchup' | 'trade' | 'players' | 'power' | 'history'

export interface TourLeague {
  name: string
  /** The lowest score is out each week, instead of head-to-head games. */
  chopped: boolean
  /** Sleeper sets the lineup by itself. */
  bestBall: boolean
}

export interface TourStep {
  title: string
  body: string
  view?: TourView
  /** The data-tour name of the part to light up. */
  target?: string
}

export function tourSteps({ name, chopped, bestBall }: TourLeague): TourStep[] {
  return [
    { title: 'Welcome to Lineup Lab', body: `Here's a one-minute look around, using ${name}. You can see it again any time from Settings, the gear at the top.` },
    { view: 'team', target: 'league', title: 'Your league', body: 'You\'re looking at this league. Tap its name to switch to another one.' },
    {
      view: 'team',
      target: 'moves',
      title: bestBall ? 'What to do this week' : 'Your moves, in order',
      body: `${bestBall ? 'Your lineup sets itself, so this is about who to pick up and drop.' : 'Start at the top and work down. Each move shows when it locks and, if it adds points, how many.'} Make the moves in Sleeper: Lineup Lab can't change your team.`,
    },
    {
      view: 'team',
      target: 'lineup',
      title: 'Your best lineup',
      body: 'The lineup projected to score the most. Tap a player for his injury, his latest news and his projection. The arrows show other weeks.',
    },
    {
      view: 'matchup',
      target: 'matchup',
      title: chopped ? 'Your chance of surviving' : 'Your chance of winning',
      body: chopped
        ? 'The lowest score each week is out. This shows how likely each team is to finish last, updated during the games.'
        : "Your score against your opponent's, updated during the games. The bar is your chance of winning, from the points so far and who's still to play.",
    },
    { view: 'trade', target: 'trade', title: 'Test a trade first', body: 'Pick a team, then add players to each side. You\'ll see what the trade does to both lineups before you offer it.' },
    {
      view: 'players',
      target: 'players',
      title: 'Every player, ranked',
      body: "Ranked for your league's scoring. Tap Free agents to see who you can pick up. Value is how much better he is than a player you could easily replace him with.",
    },
    {
      view: 'power',
      target: 'power',
      title: 'Where every team stands',
      body: `The rest of the season, played out thousands of times. ${chopped ? 'It shows who has the strongest team left.' : 'It shows who has the best team, and everyone\'s chance of winning the title.'}`,
    },
    { view: 'history', target: 'history', title: 'Who trades best', body: 'A grade for every manager, then every trade in your league, judged on the day it was made and again on how it looks now. In a dynasty league, draft picks count too.' },
    { title: "You're all set", view: 'team', target: 'settings', body: 'The gear opens Settings: colors, your account, and How it works, which explains every word and number.' },
  ]
}

const SEEN = 'tour:seen'

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(SEEN) === '1'
  } catch {
    // It couldn't be remembered as seen either, and would come back every time.
    return true
  }
}

export function markTourSeen() {
  try {
    localStorage.setItem(SEEN, '1')
  } catch {
    /* non-essential */
  }
}
