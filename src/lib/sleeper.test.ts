import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Sleeper, faked: `reply` decides what each URL answers. A fresh copy of the module per test, so nothing is remembered between them. */
let asked: string[] = []
let reply: (url: string) => unknown = () => []

beforeEach(() => {
  asked = []
  vi.resetModules()
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return new Response(JSON.stringify(reply(url)))
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('defenders', () => {
  const row = (player_id: string, stats: Record<string, number>) => ({ player_id, stats, opponent: 'BUF', team: 'NYJ' })
  const league = (...roster_positions: string[]) => ({ roster_positions })

  beforeEach(() => {
    reply = (url) => (url.includes('position[]=LB') ? [row('backer', { idp_tkl: 7 })] : [row('back', { rush_yd: 80 })])
  })

  it('are only wanted by a league that starts them', async () => {
    const { startsDefenders } = await import('./sleeper')
    expect(startsDefenders(league('QB', 'FLEX', 'K', 'DEF', 'BN'))).toBe(false)
    expect(startsDefenders(league('QB', 'FLEX', 'IDP_FLEX', 'BN'))).toBe(true)
    expect(startsDefenders(league('QB', 'DB', 'BN'))).toBe(true)
  })

  it('come with the projections and the live stat lines when asked for, and cost no request when not', async () => {
    const { getWeekProjections, fetchWeekStats } = await import('./sleeper')
    expect([...(await getWeekProjections('2026', [16])).keys()]).toEqual(['back'])
    expect(asked).toHaveLength(1)
    const both = await getWeekProjections('2026', [16], true)
    expect(both.get('backer')?.[16]?.stats).toEqual({ idp_tkl: 7 })
    expect(both.get('back')?.[16]?.stats).toEqual({ rush_yd: 80 })
    // The offense's copy is reused.
    expect(asked).toHaveLength(2)
    expect((await fetchWeekStats('2026', 16, true)).map((r) => r.player_id)).toEqual(['back', 'backer'])
  })
})
