import { describe, expect, it } from 'vitest'
import { opening, tradesClosed, tradeVerdict } from './labWords'

describe('tradeVerdict', () => {
  it.each([
    [3, 3, 'Win-win on projections', 'up'],
    [3, 0, 'Helps you, no change for them', 'up'],
    [3, -3, 'Helps you, hurts them', 'up'],
    [0, 3, 'Helps them, no change for you', 'level'],
    [0, 0, 'Roughly neutral', 'level'],
    [0, -3, 'Hurts them, no change for you', 'level'],
    [-3, 3, 'Hurts you, helps them', 'down'],
    [-3, 0, 'Hurts you, no change for them', 'down'],
    [-3, -3, 'Hurts both lineups', 'down'],
  ])('you %d, them %d', (me, partner, text, tone) => {
    expect(tradeVerdict(me, partner)).toEqual({ text, tone })
  })

  it('calls a change level only when it shows as 0.0', () => {
    expect(tradeVerdict(0.04, -0.04).text).toBe('Roughly neutral')
    expect(tradeVerdict(0.05, -0.05).text).toBe('Helps you, hurts them')
  })
})

describe('tradesClosed', () => {
  const league = (settings: Record<string, unknown>, status = 'in_season') => ({ status, settings })
  it('says why, and nothing while trades are open', () => {
    expect(tradesClosed(league({ trade_deadline: 12 }), 12)).toBeNull()
    expect(tradesClosed(league({ trade_deadline: 99 }), 16)).toBeNull()
    expect(tradesClosed(league({ trade_deadline: 12 }), 13)).toBe('The trade deadline has passed (Week 12).')
    expect(tradesClosed(league({ trade_deadline: 12, disable_trades: 1 }), 13)).toBe('Trades are switched off in this league.')
    expect(tradesClosed(league({ trade_deadline: 99 }, 'complete'), 17)).toBe("This league's season is over, so trades are closed.")
  })
})

describe('opening', () => {
  const two = 'Tate (knee) was limited on Thursday. T. St. Vale would start if he sits.'

  it('leaves a short blurb alone', () => {
    expect(opening(two)).toBe(two)
  })

  it('stops at the end of the last sentence that fits', () => {
    expect(opening(two, 50)).toBe('Tate (knee) was limited on Thursday.')
  })

  it('never cuts a sentence: the first one shows even when it is long, and so does a blurb with no break', () => {
    expect(opening(two, 10)).toBe('Tate (knee) was limited on Thursday.')
    expect(opening('No full stop anywhere in this one', 10)).toBe('No full stop anywhere in this one')
  })
})
