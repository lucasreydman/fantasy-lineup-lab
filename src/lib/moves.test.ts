import { describe, expect, it } from 'vitest'
import { lineupAt, slotAccepts, type WeekLock } from './lineup'
import { inOrder, movesNow, readyRoster, rosterSteps, startSit, tossUp, withoutSpareIrCuts, type RosterStep, type Swap } from './moves'
import { emptyPlan, evaluateTeam, type EvalContext, type TeamEnv } from './trade'
import type { Player, Team } from './types'

/**
 * A Sleeper roster and nothing else: it knows the limits, who may sit in an IR slot, which slot
 * takes which position, and that nobody moves once his game has started. It throws on any move
 * Sleeper would refuse, so a list that gets through it can be followed as written.
 */
class PlainRoster {
  active: Set<string>
  ir: Set<string>
  starters: (string | null)[]
  team: Team
  rules: { slots: string[]; limit: number; irSlots: number; irOk: (id: string) => boolean; pos: (id: string) => string; started: (id: string) => boolean }
  constructor(team: Team, rules: PlainRoster['rules']) {
    this.team = team
    this.rules = rules
    this.active = new Set(team.active)
    this.ir = new Set(team.reserve)
    this.starters = rules.slots.map((_, i) => (team.starters?.[i] && team.starters[i] !== '0' ? team.starters[i] : null))
  }
  private free(id: string) {
    if (this.rules.started(id)) throw new Error(`${id} has already kicked off`)
  }
  private leave(id: string) {
    this.free(id)
    if (!this.active.delete(id)) throw new Error(`${id} isn't on the active roster`)
    this.starters = this.starters.map((s) => (s === id ? null : s))
  }
  roster(s: RosterStep) {
    if (s.out && s.fromIr) {
      this.free(s.out)
      if (!this.ir.delete(s.out)) throw new Error(`${s.out} isn't on IR`)
    } else if (s.out) this.leave(s.out)
    if (s.in) {
      this.free(s.in)
      if (!this.ir.delete(s.in)) throw new Error(`${s.in} isn't on IR`)
      this.active.add(s.in)
      if (this.active.size > this.rules.limit) throw new Error('over the roster limit')
    }
    if (s.out && s.to === 'ir') {
      if (!this.rules.irOk(s.out)) throw new Error(`${s.out} can't go on IR`)
      this.ir.add(s.out)
      if (this.ir.size > this.rules.irSlots) throw new Error('IR is full')
    }
  }
  private seat(id: string, slot: number) {
    if (this.starters[slot]) throw new Error('that slot is taken')
    if (!slotAccepts(this.rules.slots[slot], [this.rules.pos(id)])) throw new Error(`${id} can't play ${this.rules.slots[slot]}`)
    this.starters[slot] = id
  }
  /** Everyone the swap moves gets up, then each sits down in a free slot of the kind it names. */
  swap(s: Swap) {
    for (const id of [s.in, ...(s.out ? [s.out] : []), ...s.shifts.map((m) => m.id)]) this.free(id)
    if (!this.active.has(s.in) || this.starters.includes(s.in)) throw new Error(`${s.in} isn't on the bench`)
    if (s.out && this.active.has(s.out) && !this.starters.includes(s.out)) throw new Error(`${s.out} isn't starting`)
    const up = new Set([s.out, ...s.shifts.map((m) => m.id)])
    this.starters = this.starters.map((x) => (up.has(x) ? null : x))
    for (const m of [{ id: s.in, slot: s.slot }, ...s.shifts]) {
      const at = this.starters.findIndex((x, i) => !x && this.rules.slots[i] === m.slot)
      if (at < 0) throw new Error(`no free ${m.slot} for ${m.id}`)
      this.seat(m.id, at)
    }
  }
}

const SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'WRRB_FLEX', 'REC_FLEX', 'K']
const team = (over: Partial<Team>): Team => ({
  rosterId: 1, name: 'T', ownerName: 'o', avatarUrl: null, ownerIds: [], record: { wins: 0, losses: 0, ties: 0, pf: 0 },
  active: [], reserve: [], taxi: [], starters: [], ...over,
})
/** Ids carry the position: rb1, wr2, qb3. */
const pos = (id: string) => id.replace(/\d+$/, '').toUpperCase()

/** A league of one: points per player (the same every week unless a function), who may be on IR, who has kicked off. */
function setup(t: Team, pts: Record<string, number>, over: { slots?: string[]; limit?: number; irSlots?: number; irOk?: string[]; started?: string[]; kick?: Record<string, number>; later?: Record<string, number> } = {}) {
  const slots = over.slots ?? SLOTS
  const started = (id: string) => !!over.started?.includes(id)
  const irOk = (id: string) => !!over.irOk?.includes(id)
  const points = (id: string, w: number) => (w > 1 ? (over.later?.[id] ?? pts[id] ?? 0) : (pts[id] ?? 0))
  const lock: WeekLock = { week: 1, set: t.starters ?? [], started }
  const ctx: EvalContext = { slots, limit: over.limit ?? t.active.length, weeks: [1, 2], points, positionsOf: (id) => [pos(id)], lock }
  const env: TeamEnv = { view: ctx, decide: ctx, irSlots: over.irSlots ?? 2, irEligible: irOk, pool: [], posOf: pos }
  const baseline = evaluateTeam(t, emptyPlan(), env)
  const now = movesNow(t, baseline, env, started, points)
  const steps = rosterSteps(t, withoutSpareIrCuts(t, now.moves, env.irSlots), ctx.limit)
  const roster = now.ev?.rosterAfter ?? t.active
  const kickoff = (id: string) => over.kick?.[id] ?? null
  const { swaps, lineup } = startSit(t.starters ?? [], roster, 1, { ...ctx, posOf: pos, started, kickoff })
  const plain = new PlainRoster(t, { slots, limit: ctx.limit, irSlots: env.irSlots, irOk, pos, started })
  return { baseline, now, steps, roster, swaps, lineup, plain, ctx, irOk, list: inOrder(steps, swaps, kickoff) }
}
const follow = (s: ReturnType<typeof setup>) => {
  s.list.forEach((m) => (m.step ? s.plain.roster(m.step) : s.plain.swap(m.swap)))
  return Math.round(s.plain.starters.reduce((sum, id) => sum + (id ? s.ctx.points(id, 1) : 0), 0) * 100) / 100
}

describe('the move list', () => {
  it('activates a healthy player on IR with his cut, then starts him', () => {
    const t = team({ active: ['qb1', 'rb1', 'rb2'], reserve: ['qb2'], starters: ['qb1', 'rb1'] })
    const s = setup(t, { qb1: 16, qb2: 27, rb1: 12, rb2: 3 }, { slots: ['QB', 'RB'] })
    expect(s.steps).toEqual([{ in: 'qb2', out: 'rb2', to: 'cut', fromIr: false }])
    expect(s.swaps).toMatchObject([{ slot: 'QB', in: 'qb2', out: 'qb1', gain: 11, tossUp: false }])
    expect(follow(s)).toBe(39)
  })

  it('swaps a hurt bench player into the IR slot he leaves, when both are full', () => {
    const t = team({ active: ['qb1', 'rb1', 'wr1'], reserve: ['rb2'], starters: ['qb1', 'rb1'] })
    const s = setup(t, { qb1: 16, rb1: 5, rb2: 12, wr1: 0 }, { slots: ['QB', 'RB'], irSlots: 1, irOk: ['wr1'], later: { wr1: 9 } })
    expect(s.steps).toEqual([{ in: 'rb2', out: 'wr1', to: 'ir', fromIr: false }])
    expect(follow(s)).toBe(28)
  })

  it('moves a starter to another slot when that is what makes it fit', () => {
    // The back can only go in RB or W/R; the receiver in W/R has to make way by moving to WR.
    const t = team({ active: ['wr1', 'wr2', 'rb1'], starters: ['wr2', 'wr1'] })
    const s = setup(t, { wr1: 14, wr2: 6, rb1: 11 }, { slots: ['WR', 'WRRB_FLEX'] })
    expect(s.swaps).toMatchObject([{ slot: 'WRRB_FLEX', in: 'rb1', out: 'wr2', shifts: [{ id: 'wr1', slot: 'WR' }], gain: 5 }])
    expect(follow(s)).toBe(25)
  })

  it('goes by the first kickoff, and a tie keeps the man already starting', () => {
    const t = team({ active: ['rb1', 'rb2', 'wr1', 'wr2', 'te1', 'te2'], starters: ['rb1', 'wr1', 'te1'] })
    const s = setup(t, { rb1: 5, rb2: 15, wr1: 6, wr2: 8, te1: 7, te2: 7 }, { slots: ['RB', 'WR', 'TE'], kick: { rb1: 300, rb2: 300, wr1: 300, wr2: 100 } })
    expect(s.swaps.map((x) => [x.in, x.by])).toEqual([['wr2', 100], ['rb2', 300]])
  })

  it('never moves a player whose game has started, and holds an activation whose cut has', () => {
    const t = team({ active: ['qb1', 'rb1', 'rb2'], reserve: ['qb2'], starters: ['qb1', 'rb1'] })
    // rb2, the cut, played last night. The others left are both worth more than waiting costs.
    const s = setup(t, { qb1: 26, qb2: 27, rb1: 12, rb2: 3 }, { slots: ['QB', 'RB'], started: ['rb2'], later: { qb1: 26, qb2: 27, rb1: 12, rb2: 30 } })
    expect(s.steps.flatMap((x) => [x.in, x.out])).not.toContain('rb2')
    follow(s)
    const locked = setup(t, { qb1: 16, qb2: 27, rb1: 12, rb2: 3 }, { slots: ['QB', 'RB'], started: ['qb1', 'rb1', 'rb2'] })
    expect(locked).toMatchObject({ steps: [], swaps: [], now: { held: true } })
  })

  it('still activates whoever it can when the cut it would pick has played, and leaves the rest on IR', () => {
    // The cheapest cut, te1, has played. Three healthy on IR; only the passer is worth a cut now.
    const t = team({ active: ['qb1', 'qb3', 'rb1', 'te1'], reserve: ['qb2', 'rb2', 'wr2'], starters: ['qb1', 'rb1'] })
    const s = setup(t, { qb1: 15, qb2: 23, qb3: 0, rb1: 12, rb2: 1, wr2: 2, te1: 0 }, { slots: ['QB', 'RB'], started: ['te1'], irSlots: 3, later: { te1: 0, qb3: 4 } })
    expect(s.now.held).toBe(true)
    expect(s.steps).toEqual([{ in: 'qb2', out: 'qb3', to: 'cut', fromIr: false }])
    expect(follow(s)).toBe(35)
  })

  it('names the activation that has to wait for the games, and counts him from next week', () => {
    const t = team({ active: ['qb1', 'rb1', 'rb2'], reserve: ['qb2'], starters: ['qb1', 'rb1'] })
    const s = setup(t, { qb1: 16, qb2: 27, rb1: 12, rb2: 3 }, { slots: ['QB', 'RB'], started: ['qb1', 'rb1', 'rb2'] })
    expect(s.steps).toEqual([])
    expect(s.now.then?.anyway).toEqual({ activations: ['qb2'], toIr: [], drops: ['rb2'] })
    expect(s.now.then?.weeks[1].before.total).toBe(39)
  })

  it('puts a swap that locks tonight above an activation due later, unless it needs it', () => {
    const t = team({ active: ['qb1', 'rb1', 'rb2', 'wr1', 'wr2'], reserve: ['qb2'], starters: ['qb1', 'rb1', 'wr1'] })
    const kick = { qb1: 300, qb2: 300, rb1: 300, rb2: 300, wr1: 300, wr2: 100 }
    const s = setup(t, { qb1: 16, qb2: 27, rb1: 12, rb2: 3, wr1: 5, wr2: 9 }, { slots: ['QB', 'RB', 'WR'], kick })
    expect(s.list.map((m) => m.step?.in ?? m.swap?.in)).toEqual(['wr2', 'qb2', 'qb2'])
    expect(follow(s)).toBe(48)
  })

  it('calls a gap under a point a toss-up, under three for a kicker, but never against an empty chair', () => {
    expect([tossUp(0.9, 'WR'), tossUp(1, 'WR'), tossUp(2.9, 'K'), tossUp(3, 'K')]).toEqual([true, false, true, false])
    const t = team({ active: ['wr1', 'wr2', 'k1'], starters: ['wr1', '0'] })
    const s = setup(t, { wr1: 0, wr2: 0.8, k1: 2 }, { slots: ['WR', 'K'] })
    expect(s.swaps.map((x) => x.tossUp)).toEqual([false, false])
  })

  it('followed step by step it breaks no rule and ends on the best lineup, on 600 made-up rosters', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let moved = 0
    let activated = 0
    let held = 0
    const short: number[] = []
    for (let n = 0; n < 600; n++) {
      const all = ['QB', 'QB', 'RB', 'RB', 'RB', 'RB', 'WR', 'WR', 'WR', 'WR', 'WR', 'TE', 'TE', 'K', 'QB', 'RB', 'WR', 'TE'].map((p, i) => `${p.toLowerCase()}${i}`)
      const pts = Object.fromEntries(all.map((id) => [id, rnd() < 0.15 ? 0 : Math.round(rnd() * 2500) / 100]))
      const later = Object.fromEntries(all.map((id) => [id, Math.round(rnd() * 2500) / 100]))
      const shuffled = [...all].sort(() => rnd() - 0.5)
      const reserve = shuffled.slice(0, 1 + Math.floor(rnd() * 2))
      const active = shuffled.slice(reserve.length, reserve.length + 13 + Math.floor(rnd() * 3))
      const kicked = rnd() < 0.5 ? all.filter(() => rnd() < 0.3) : []
      const used = new Set<string>()
      const starters = SLOTS.map((slot) => {
        const id = rnd() < 0.05 ? undefined : active.find((x) => !used.has(x) && slotAccepts(slot, [pos(x)]))
        if (id) used.add(id)
        return id ?? '0'
      })
      const s = setup(team({ active, reserve, starters }), pts, {
        later, started: kicked, irOk: all.filter((id) => pts[id] === 0 && rnd() < 0.7), limit: active.length + Math.floor(rnd() * 2), irSlots: 2, kick: Object.fromEntries(all.map((id) => [id, 100 + Math.floor(rnd() * 3)])),
      })
      const got = follow(s)
      const best = lineupAt(s.roster, 1, s.ctx).total
      expect(got).toBeCloseTo(best, 2)
      expect(s.lineup.total).toBeCloseTo(best, 2)
      expect(new Set(s.plain.active)).toEqual(new Set(s.roster))
      if (!s.now.held) expect(got).toBeCloseTo(s.baseline.weeks[0].before.total, 2)
      if (s.now.held) {
        held++
        // No single activation and cut still open to him beats it, over both weeks.
        const worth = (now: string[], then: string[]) => lineupAt(now, 1, s.ctx).total + lineupAt(then, 2, { ...s.ctx, lock: null }).total
        const mine = lineupAt(s.roster, 1, s.ctx).total + (s.now.then?.weeks[1].before.total ?? 0)
        const free = (id: string) => !kicked.includes(id)
        const one = reserve.filter((id) => free(id) && !s.irOk(id)).flatMap((id) => active.filter(free).map((cut) => [...active.filter((x) => x !== cut), id]))
        const top = Math.max(...one.map((ids) => worth(ids, ids)), 0)
        if (top > mine + 0.05) short.push(Math.round((top - mine) * 100) / 100)
      }
      expect(s.swaps.every((x) => x.gain >= 0 || (x.out && !s.roster.includes(x.out)))).toBe(true)
      moved += s.swaps.length
      activated += s.steps.length
    }
    expect(held).toBeGreaterThan(50)
    expect(short).toEqual([])
    expect(moved).toBeGreaterThan(600)
    expect(activated).toBeGreaterThan(100)
  })
})

describe('readyRoster', () => {
  it('adds a player on IR only when nothing keeps him there', () => {
    const players = new Map([['a', { injury: 'Questionable' }], ['b', { injury: 'IR' }], ['c', { injury: null }]] as unknown as [string, Player][])
    const t = team({ active: ['x'], reserve: ['a', 'b', 'c'] })
    expect(readyRoster(t, 1, (id) => (id === 'c' ? 0 : 10), players, {})).toEqual(['x', 'a'])
  })
})
