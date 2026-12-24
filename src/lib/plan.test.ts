import { describe, expect, it } from 'vitest'
import { lineupAt, slotAccepts } from './lineup'
import { inOrder } from './moves'
import { kickoffPlans } from './plan'

/** Ids carry the position: rb1, wr2, qb3. */
const pos = (id: string) => id.replace(/\d+$/, '').toUpperCase()

/** Points if he plays, his odds (1 unless given) and his kickoff. */
function setup(slots: string[], set: string[], who: Record<string, [full: number, kick: number, odds?: number]>, started: string[] = [], skip?: string[]) {
  const full = (id: string) => who[id]?.[0] ?? 0
  const odds = (id: string) => who[id]?.[2] ?? 1
  const points = (id: string) => Math.round(full(id) * odds(id) * 100) / 100
  const kickoff = (id: string) => who[id]?.[1] ?? null
  const has = (id: string) => started.includes(id)
  const ctx = { slots, points, positionsOf: (id: string) => [pos(id)], posOf: pos, started: has, kickoff, lock: { week: 1, set, started: has }, full }
  const plan = kickoffPlans(set, Object.keys(who), 1, ctx, skip)
  return { ...plan, ctx, odds, points, list: inOrder([], plan.swaps, kickoff, plan.plans) }
}

describe('kickoff plans', () => {
  it('keeps a doubtful passer the settled lineup would bench, when his replacement plays later', () => {
    const s = setup(['QB'], ['qb1'], { qb1: [25, 100, 0.5], qb2: [16, 200] })
    expect(s.settled.total).toBe(16)
    expect(s.plans).toEqual([{ id: 'qb1', slot: 'QB', backup: 'qb2', shifts: [], odds: 0.5, gain: 4.5, sitsNow: true, by: 100 }])
    expect(s.swaps).toEqual([])
    expect(s.lineup.slots[0]).toMatchObject({ playerId: 'qb1', points: 12.5 })
  })

  it('makes one line of bringing him in and his backup', () => {
    const s = setup(['QB'], ['qb2'], { qb1: [25, 100, 0.5], qb2: [16, 200] })
    expect(s.list).toMatchObject([{ swap: { in: 'qb1', out: 'qb2', gain: -3.5 }, plan: { id: 'qb1', backup: 'qb2', gain: 4.5 } }])
  })

  it('counts only what the backup brings for a starter who starts either way', () => {
    expect(setup(['RB'], ['rb1'], { rb1: [15, 100, 0.8], rb2: [10, 200] }).plans).toMatchObject([{ gain: 2, sitsNow: false }])
  })

  it('makes no plan without a later game, a slot he fits, or a point to gain', () => {
    const none = (...a: Parameters<typeof setup>) => expect(setup(...a).plans).toEqual([])
    none(['QB'], ['qb1'], { qb1: [25, 100, 0.5], qb2: [16, 100] })
    none(['QB', 'RB'], ['qb1', 'rb1'], { qb1: [25, 100, 0.5], rb1: [9, 300], rb2: [8, 200] })
    none(['RB'], ['rb1'], { rb1: [15, 100, 0.95], rb2: [10, 200] })
    none(['RB'], ['rb1'], { rb1: [15, 100, 0.8], rb2: [10, 200] }, ['rb1'])
    none(['RB'], ['rb1'], { rb1: [15, 100, 0.8], rb2: [10, 200] }, [], ['rb2'])
  })

  it('moves a starter over to fit the backup only if he plays later too', () => {
    const who = (flex: number) => ({ rb1: [15, 100, 0.5], rb2: [12, flex], wr1: [9, 300] }) as Record<string, [number, number, number?]>
    expect(setup(['RB', 'FLEX'], ['rb1', 'rb2'], who(200)).plans).toMatchObject([{ backup: 'wr1', shifts: [{ id: 'rb2', slot: 'RB' }], gain: 3 }])
    expect(setup(['RB', 'FLEX'], ['rb1', 'rb2'], who(100)).plans).toEqual([])
  })

  it('puts a swap that frees the backup above the check, in time for it', () => {
    const s = setup(['RB', 'WR'], ['rb1', 'wr1'], { rb1: [15, 100, 0.5], wr1: [4, 300], wr2: [9, 300], rb2: [8, 200] })
    expect(s.list.map((m) => m.swap?.in ?? m.plan?.id)).toEqual(['rb1', 'wr2'])
    const t = setup(['RB', 'FLEX'], ['rb1', 'rb2'], { rb1: [15, 100, 0.5], rb2: [8, 200], wr2: [9, 300] })
    expect(t.list.map((m) => [m.swap?.in ?? m.plan?.id, m.by])).toEqual([['wr2', 100], ['rb1', 100]])
  })

  it('holds up whoever is ruled out, on 500 made-up rosters, and is worth what it says', () => {
    let seed = 5
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const slots = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'WRRB_FLEX', 'SUPER_FLEX']
    let made = 0
    let two = 0
    for (let n = 0; n < 500; n++) {
      const who: Record<string, [number, number, number?]> = {}
      ;['qb', 'qb', 'qb', 'rb', 'rb', 'rb', 'rb', 'wr', 'wr', 'wr', 'wr', 'wr', 'te', 'te'].forEach((p, i) => {
        who[`${p}${i}`] = [Math.round(rnd() * 2500) / 100, 100 + Math.floor(rnd() * 5), rnd() < 0.3 ? 0.35 + rnd() / 2 : 1]
      })
      const ids = Object.keys(who).sort(() => rnd() - 0.5)
      const started = rnd() < 0.4 ? ids.filter((id) => who[id][1] === 100) : []
      const used = new Set<string>()
      const set = slots.map((slot) => {
        const id = ids.find((x) => !used.has(x) && slotAccepts(slot, [pos(x)]))
        if (id) used.add(id)
        return id ?? '0'
      })
      const s = setup(slots, set, who, started)
      expect(s.settled.total).toBeCloseTo(lineupAt(ids, 1, s.ctx).total, 2)
      expect(s.swaps.some((x) => s.plans.some((p) => p.id === x.out))).toBe(false)
      const plans = [...s.plans].sort((a, b) => a.by - b.by)
      let worth = 0
      for (let k = 0; k < 1 << plans.length; k++) {
        const at = s.lineup.slots.map((x) => x.playerId)
        let chance = 1
        const plays = new Set<string>()
        plans.forEach((p, j) => {
          const out = (k >> j) & 1
          chance *= out ? 1 - p.odds : p.odds
          if (!out) return plays.add(p.id)
          expect(at).toContain(p.id)
          expect(at).not.toContain(p.backup)
          for (const id of [p.backup, ...p.shifts.map((x) => x.id)]) expect(who[id][1]).toBeGreaterThan(p.by)
          // Everyone the plan moves gets up, then each sits in a free slot that takes him.
          for (const id of [p.id, ...p.shifts.map((x) => x.id)]) at[at.indexOf(id)] = null
          for (const { id, slot } of p.shifts) {
            const free = at.findIndex((x, i) => !x && slots[i] === slot && slotAccepts(slot, [pos(id)]))
            expect(free).toBeGreaterThanOrEqual(0)
            at[free] = id
          }
          const seat = at.findIndex((x, i) => !x && slotAccepts(slots[i], [pos(p.backup)]))
          expect(seat).toBeGreaterThanOrEqual(0)
          at[seat] = p.backup
        })
        worth += chance * at.reduce((sum, id) => sum + (!id ? 0 : plays.has(id) ? who[id][0] : s.points(id)), 0)
      }
      expect(Math.abs(worth - s.settled.total - plans.reduce((sum, p) => sum + p.gain, 0))).toBeLessThan(0.05)
      made += plans.length
      if (plans.length > 1) two++
    }
    expect(made).toBeGreaterThan(200)
    expect(two).toBeGreaterThan(20)
  })
})
