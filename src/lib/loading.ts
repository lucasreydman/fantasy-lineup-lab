export interface LoadStep {
  /** What's happening, in turn while the step runs. Only things the app is really doing. */
  says: string[]
  /** Finished, or how much of it is (0 to 1). */
  done: boolean | number
}

/** How long a wait took: when each step finished, and all of it (ms from its start). */
export interface Timing {
  steps: number[]
  total: number
}

// A bar goes by time, from how long the same wait took before: quick at first, slower towards the end, and never at
// the end before the page is. `u` is time gone out of time expected: 90% of the field at 1.
const K = 2.3
const MOST = 0.985
export const spotAt = (u: number) => Math.min(MOST, 1 - Math.exp(-K * Math.max(0, u)))
export const timeAt = (spot: number) => -Math.log(1 - Math.min(MOST, Math.max(0, spot))) / K

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/**
 * Time gone out of time expected, at `t` ms. Steps finishing sooner or later than they did before stretch or shrink
 * what's left. A step that's overdue holds the rest up: from there it only inches on.
 * `marks`: when each step finished, or null. `part`: a step that's counted, and how much of it is in.
 */
export function pace(before: Timing, marks: (number | null)[], part?: { step: number; since: number; at: number; share: number }): (t: number) => number {
  let stretch = 1
  let latest = 0
  marks.forEach((m, i) => {
    if (m === null || m < latest) return
    latest = m
    // A quick first step says little about a long wait: it counts for as much of it as it was.
    if (before.steps[i] > 0) stretch = 1 + (clamp(m / before.steps[i], 0.25, 8) - 1) * Math.min(1, (1.5 * before.steps[i]) / before.total)
  })
  if (part && part.share >= 0.1 && before.steps[part.step] > 0) stretch = clamp((part.since + (part.at - part.since) / part.share) / before.steps[part.step], 0.25, 20)
  const total = Math.max(50, before.total * stretch)
  const waiting = before.steps.filter((_, i) => marks[i] === null)
  const due = clamp((waiting.length ? Math.min(...waiting) : before.total) * stretch, 30, total)
  return (t) => (t <= due ? t / total : due / total + 0.25 * Math.log(t / due))
}

/** Where the bar is at `t`, carrying on from `here` at `now`: never back, and no jump. */
export function drive(f: (t: number) => number, now: number, here: number): (t: number) => number {
  const u0 = timeAt(here)
  const w0 = f(now)
  // Behind where it should be, it catches up over what's left; ahead, it eases off.
  const rate = w0 < 1 ? Math.max(1 - u0, 0.1) / Math.max(1 - w0, 0.1) : 1
  return (t) => Math.max(here, spotAt(u0 + rate * (f(t) - w0)))
}

/** The first time, before this device has any of its own. */
const FIRST: Record<string, Timing> = {
  open: { steps: [400, 900, 1500, 1800], total: 1800 },
  demo: { steps: [400, 3500, 3800, 4000], total: 4000 },
  leagues: { steps: [900], total: 900 },
  page: { steps: [300], total: 300 },
  team: { steps: [1800, 2200], total: 2200 },
  matchup: { steps: [700, 1500], total: 1500 },
  trade: { steps: [1500], total: 1500 },
  players: { steps: [1200, 2200], total: 2200 },
  power: { steps: [1500, 6000], total: 6000 },
  history: { steps: [800, 4500], total: 4500 },
  'history:dynasty': { steps: [800, 2500, 5000], total: 5000 },
  'history:every': { steps: [100, 300, 15000], total: 15000 },
  brackets: { steps: [1500], total: 1500 },
  season: { steps: [800], total: 800 },
}
const KEY = 'load:times'
const read = (): Record<string, Timing> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Timing>
  } catch {
    return {}
  }
}
/** Waited for already since the app was opened: most of it is still at hand, so it's a different wait. */
const again = new Set<string>()
const keyOf = (id: string) => (again.has(id) ? `${id}+` : id)

/** How long this wait should take. */
export function expected(id: string, steps: number): Timing {
  const known = read()
  const first = FIRST[id] ?? FIRST.page
  const t = known[keyOf(id)] ?? known[id] ?? first
  if (t?.steps?.length === steps && t.total > 0) return t
  const total = t?.total > 0 ? t.total : first.total
  return { steps: Array.from({ length: steps }, (_, i) => (total * (i + 1)) / steps), total }
}

/** Remember how long it took, for next time. Half of the new time and half of what was known, so one bad connection doesn't throw it. */
export function learn(id: string, took: Timing) {
  const key = keyOf(id)
  again.add(id)
  // The phone was put down.
  if (took.total > 60_000) return
  const known = read()
  const old = known[key]
  const mix = (a: number, b: number | undefined) => Math.round(b === undefined ? a : (a + b) / 2)
  const fits = old?.steps?.length === took.steps.length
  known[key] = { steps: took.steps.map((x, i) => mix(x, fits ? old.steps[i] : undefined)), total: mix(took.total, fits ? old.total : undefined) }
  try {
    localStorage.setItem(KEY, JSON.stringify(known))
  } catch {
    /* non-essential */
  }
}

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
  'Settings, the gear at the top, has ten color schemes and a guide to every word in the app.',
]

export const tipAt = (i: number) => TIPS[i % TIPS.length]
/** Somewhere new to start each time. */
export const anyTip = () => Math.floor(Math.random() * TIPS.length)
