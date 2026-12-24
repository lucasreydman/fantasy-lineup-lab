import { tradesOpen } from './season'

/** Which way a lineup total moved: anything that shows as 0.0 is level. */
const move = (delta: number) => (Math.abs(delta) < 0.05 ? 'level' : delta > 0 ? 'up' : 'down')

/** The trade in a few words, for every mix of up, level and down on the two sides. */
export function tradeVerdict(me: number, partner: number): { text: string; tone: 'up' | 'level' | 'down' } {
  const words = {
    up: { up: 'Win-win on projections', level: 'Helps you, no change for them', down: 'Helps you, hurts them' },
    level: { up: 'Helps them, no change for you', level: 'Roughly neutral', down: 'Hurts them, no change for you' },
    down: { up: 'Hurts you, helps them', level: 'Hurts you, no change for them', down: 'Hurts both lineups' },
  }
  const tone = move(me)
  return { text: words[tone][move(partner)], tone }
}

/** Why this league can't trade in `week`, or null when it can. */
export function tradesClosed(league: Parameters<typeof tradesOpen>[0], week: number): string | null {
  if (tradesOpen(league, week)) return null
  if (league.settings.disable_trades === 1) return 'Trades are switched off in this league.'
  if (league.status === 'complete') return "This league's season is over, so trades are closed."
  return `The trade deadline has passed (Week ${league.settings.trade_deadline}).`
}
