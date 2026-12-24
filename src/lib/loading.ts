export interface LoadStep {
  /** What's happening, in turn while the step runs. Only things the app is really doing. */
  says: string[]
  /** Finished, or how much of it is (0 to 1). */
  done: boolean | number
}

/** How far a bar may drift on its own past `reached`: most of the next step, never all of it. */
export const creep = (reached: number, step: number) => Math.min(0.97, reached + step * 0.8)

/** Worth knowing while you wait. Each one true of every league. */
const TIPS = [
  'Tap a player to see his injury, his latest news and how his projection was worked out.',
  'Work down your moves from the top: they\'re in the order they need doing.',
  'Lineup Lab only reads your league. Make each move in Sleeper.',
  'Sportsbook prices are part of this week\'s projections: people bet real money on them.',
  'Tap your league\'s name at the top to switch to another one.',
  'A toss-up means the two players are so close that either is fine.',
  'Value is how much better a player is than one you could easily pick up.',
  'Test a trade in the Trade tab before you offer it: you\'ll see both lineups, before and after.',
  'Your chance of winning moves during the games, with every score.',
  'Check again shortly before kickoff: teams name their inactive players about 90 minutes ahead.',
  'The ? at the top explains every word and number in the app.',
]

export const tipAt = (i: number) => TIPS[i % TIPS.length]
/** Somewhere new to start each time. */
export const anyTip = () => Math.floor(Math.random() * TIPS.length)
