import { expect, it } from 'vitest'
import type { MarketSnapshot } from '../../shared/market'
import { buildOddsCtx, impliedOf } from './odds'
import type { Player } from './types'

it("matches a book's line to the player it's about, however the name is spelled", () => {
  const p = (id: string, first: string, last: string, team: string) => ({ id, first, last, pos: 'WR', team, rank: 1 }) as unknown as Player
  const players = new Map([p('1', 'CeeDee', 'Lamb Jr.', 'DAL'), p('2', 'Ceedee', 'Lamb', 'NYG')].map((x) => [x.id, x]))
  const market = {
    season: '2026', week: 5, espn: [], games: [{ home: 'DAL', away: 'TB', kickoff: 7 }],
    props: [{ name: 'Ceedee Lamb', home: 'DAL', away: 'TB', market: 'rec_yds', line: 90.5, overProb: 0.5, books: 2, sources: [] }],
  } as unknown as MarketSnapshot
  const ctx = buildOddsCtx(market, players)
  expect([...ctx.propsById.keys()]).toEqual(['1'])
  expect(ctx.kickoffs.get('TB')).toBe(7)
})

it("gives implied points that add up to the over/under, and the book's own only without one", () => {
  expect(impliedOf({ spread: -3, total: 50, homeTT: 28.5, awayTT: 24.5 })).toEqual({ home: 26.5, away: 23.5 })
  expect(impliedOf({ spread: null, total: null, homeTT: 20, awayTT: 17 })).toEqual({ home: 20, away: 17 })
})
