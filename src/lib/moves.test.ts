import { describe, expect, it } from 'vitest'
import { lateInWidest, lineupAt, SLOT_ELIGIBILITY, slotAccepts, type LineupSlot, type WeekLock } from './lineup'
import { addAt, inOrder, inOrderWith, movesNow, readyRoster, rosterSteps, startSit, tossUp, withoutSpareIrCuts, type Add, type RosterStep, type Swap } from './moves'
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
  /** `list`: what's still to do. While someone who can come off IR is on it, Sleeper takes no adds. */
  add(a: Add, list: { step?: RosterStep }[] = []) {
    for (const { step } of list) if (step && [step.in, step.fromIr && step.out].some((id) => id && this.ir.has(id))) throw new Error('IR has to be cleared first')
    for (const id of a.drops) if (this.active.has(id)) this.leave(id)
    else if (!this.ir.delete(id)) throw new Error(`${id} isn't on the team`)
    for (const id of a.toIr) this.roster({ in: null, out: id, to: 'ir', fromIr: false })
    this.active.add(a.id)
    if (this.active.size > this.rules.limit) throw new Error('over the roster limit')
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
  const fresh = () => new PlainRoster(t, { slots, limit: ctx.limit, irSlots: env.irSlots, irOk, pos, started })
  return { fresh, kickoff, team: t, irSlots: env.irSlots, baseline, now, steps, roster, swaps, lineup, plain: fresh(), ctx, irOk, list: inOrder(steps, swaps, kickoff) }
}
/** Does every line in turn, a pickup where the list puts it. */
const follow = (s: ReturnType<typeof setup>, add?: Add) => {
  const at = add ? addAt(s.list, add, s.team, s.ctx.limit, s.irSlots) : -1
  if (add) s.plain = s.fresh()
  s.list.forEach((m, i) => {
    if (i === at) s.plain.add(add!, s.list.slice(i))
    if (m.step) s.plain.roster(m.step)
    else if (m.swap) s.plain.swap(m.swap)
  })
  if (add && at === s.list.length) s.plain.add(add)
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

  it('puts the pickup where it locks, after what makes its room or moves the players it is about', () => {
    const t = team({ active: ['qb1', 'qb2', 'rb1', 'wr1', 'wr2'], starters: ['qb1', 'rb1', 'wr1'] })
    const kick = { qb1: 300, qb2: 300, rb1: 300, wr1: 200, wr2: 200 }
    const s = setup(t, { qb1: 16, qb2: 27, rb1: 12, wr1: 5, wr2: 9 }, { slots: ['QB', 'RB', 'WR'], kick, limit: 5 })
    expect(s.list.map((m) => m.swap?.in)).toEqual(['wr2', 'qb2'])
    const at = (over: Partial<Add>) => addAt(s.list, { id: 'k9', drops: ['rb1'], toIr: [], over: null, by: 100, ...over }, t, 5, 2)
    expect(at({})).toBe(0)
    expect(at({ by: 250 })).toBe(1)
    expect(at({ by: null })).toBe(2)
    // wr1 is only free to go once wr2 has his slot; nobody can start over wr2 before he starts.
    expect([at({ drops: ['wr1'] }), at({ over: 'wr2' }), at({ drops: ['qb1'] })]).toEqual([1, 1, 2])
    // Room comes only from the stash below it.
    const ir = team({ active: ['qb1', 'rb1', 'wr1'], reserve: [], starters: ['qb1', 'rb1'] })
    const stash = [{ step: { in: null, out: 'wr1', to: 'ir' as const, fromIr: false }, by: 300 }]
    expect(addAt(stash, { id: 'k9', drops: [], toIr: [], over: null, by: 100 }, ir, 3, 1)).toBe(1)
  })

  it('clears IR before the pickup, and in time for it', () => {
    // qb2 is fit again and plays later than the pickup, who has to be in by 100.
    const t = team({ active: ['qb1', 'rb1', 'rb2', 'wr1'], reserve: ['qb2'], starters: ['qb1', 'rb1'] })
    const kick = (id: string) => ({ qb1: 300, qb2: 300, rb1: 300, rb2: 300, wr1: 50, wr2: 50 })[id] ?? null
    const steps: RosterStep[] = [{ in: 'qb2', out: 'rb2', to: 'cut', fromIr: false }]
    const add: Add = { id: 'k9', drops: ['rb1'], toIr: [], over: null, by: 100 }
    const { swaps } = setup(t, { qb1: 16, qb2: 27, rb1: 12, rb2: 3 }, { slots: ['QB', 'RB'], kick: { qb1: 300, qb2: 300 } })
    const list = inOrderWith(add, steps, swaps, kick, [], t, 4, 2)
    expect(list).toMatchObject({ addAt: 1, addBy: 100, moves: [{ by: 100, step: { in: 'qb2' } }, { by: 300, swap: { in: 'qb2' } }] })
    // Cut straight from IR, the same; a stash the pickup doesn't need stays below it.
    const [cut, stash]: RosterStep[] = [{ in: null, out: 'qb2', to: 'cut', fromIr: true }, { in: null, out: 'wr1', to: 'ir', fromIr: false }]
    expect(inOrderWith(add, [cut], [], (id) => (id === 'qb2' ? 300 : null), [], t, 4, 2)).toMatchObject({ addAt: 1, moves: [{ by: 100 }] })
    expect(inOrderWith(add, [stash], [], () => 300, [], t, 4, 2)).toMatchObject({ addAt: 0, moves: [{ by: 300 }] })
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
    let early = 0
    let joined = 0
    let reordered = 0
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
      // With a pickup in it too: room if there is any, else somebody still free to go, with any lock of its own.
      const bench = s.roster.filter((id) => !kicked.includes(id))
      const drops = s.roster.length < s.ctx.limit && rnd() < 0.5 ? [] : [bench[Math.floor(rnd() * bench.length)]]
      const add: Add = { id: 'te99', drops, toIr: [], over: null, by: 100 + Math.floor(rnd() * 3) }
      follow(s, add)
      expect(new Set(s.plain.active)).toEqual(new Set([...s.roster.filter((id) => !drops.includes(id)), 'te99']))
      if (addAt(s.list, add, s.team, s.ctx.limit, s.irSlots) < s.list.length) early++
      // One who starts this week: the swaps are worked out with him on the roster, and he's added before the line that needs him.
      if (!s.now.held) {
        const kick = (id: string) => (id === 'rb98' ? 100 + (n % 3) : s.kickoff(id))
        const ctx = { ...s.ctx, points: (id: string, w: number) => (id === 'rb98' ? 24 : s.ctx.points(id, w)) }
        const roster = [...s.roster.filter((id) => !drops.includes(id)), 'rb98']
        const { swaps, lineup } = startSit(starters, roster, 1, { ...ctx, posOf: pos, started: (id) => kicked.includes(id), kickoff: kick })
        const him = { id: 'rb98', drops, toIr: [], over: null, by: null }
        const list = inOrderWith(him, s.steps, swaps, kick, [], s.team, s.ctx.limit, s.irSlots)
        const uses = list.moves.findIndex((m) => m.swap?.in === 'rb98')
        const plain = s.fresh()
        for (let i = 0; i <= list.moves.length; i++) {
          if (i === list.addAt) plain.add(him, list.moves.slice(i))
          const m = list.moves[i]
          if (m?.step) plain.roster(m.step)
          else if (m?.swap) plain.swap(m.swap)
        }
        expect(plain.starters.reduce((sum, id) => sum + (id ? ctx.points(id, 1) : 0), 0)).toBeCloseTo(lineup.total, 2)
        if (uses >= 0) {
          joined++
          expect(list.addBy).toBeLessThanOrEqual(list.moves[uses].by!)
          if (addAt(inOrder(s.steps, swaps, kick), { ...him, by: list.addBy }, s.team, s.ctx.limit, s.irSlots) > inOrder(s.steps, swaps, kick).findIndex((m) => m.swap?.in === 'rb98')) reordered++
        }
      }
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
    expect(early).toBeGreaterThan(100)
    expect(joined).toBeGreaterThan(200)
    expect(reordered).toBeGreaterThan(10)
    expect(moved).toBeGreaterThan(600)
    expect(activated).toBeGreaterThan(100)
  })
})

describe('late games in the widest slot', () => {
  const place = (slots: [string, string | null][], kick: Record<string, number>, started: string[] = []) =>
    lateInWidest(slots.map(([slot, playerId]) => ({ slot, playerId, points: playerId ? 5 : 0 })), { positionsOf: (id) => [pos(id)], kickoff: (id) => kick[id] ?? null, started: (id) => started.includes(id) })
  const ids = (x: LineupSlot[]) => x.map((s) => s.playerId)

  it('puts the last game in the flex, and leaves everyone be when it already is or nobody knows', () => {
    const slots: [string, string | null][] = [['RB', 'rb1'], ['WR', 'wr1'], ['FLEX', 'rb2'], ['SUPER_FLEX', 'qb1']]
    expect(ids(place(slots, { rb1: 300, rb2: 100, wr1: 200, qb1: 400 }))).toEqual(['rb2', 'wr1', 'rb1', 'qb1'])
    expect(ids(place(slots, { rb1: 100, rb2: 300, wr1: 200, qb1: 400 }))).toEqual(['rb1', 'wr1', 'rb2', 'qb1'])
    expect(ids(place(slots, {}))).toEqual(['rb1', 'wr1', 'rb2', 'qb1'])
  })

  it('never moves a player whose game has started, nor fills an empty slot', () => {
    const slots: [string, string | null][] = [['RB', 'rb1'], ['WR', null], ['FLEX', 'rb2']]
    expect(ids(place(slots, { rb1: 300, rb2: 100 }, ['rb2']))).toEqual(['rb1', null, 'rb2'])
    expect(ids(place(slots, { rb1: 300, rb2: 100 }))).toEqual(['rb2', null, 'rb1'])
  })

  it('leaves no early game in a wider slot that a later one could trade into, on 400 made-up lineups', () => {
    let seed = 11
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const names = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'WRRB_FLEX', 'REC_FLEX', 'FLEX', 'SUPER_FLEX']
    for (let n = 0; n < 400; n++) {
      const before: [string, string][] = names.map((slot, i) => [slot, `${SLOT_ELIGIBILITY[slot][Math.floor(rnd() * SLOT_ELIGIBILITY[slot].length)].toLowerCase()}${i}`])
      const kick = Object.fromEntries(before.map(([, id]) => [id, Math.floor(rnd() * 5)]))
      const started = before.map(([, id]) => id).filter((id) => kick[id] === 0 && rnd() < 0.5)
      const after = place(before, kick, started)
      expect([...ids(after)].sort()).toEqual(before.map(([, id]) => id).sort())
      after.forEach((a, i) => {
        expect(slotAccepts(a.slot, [pos(a.playerId!)])).toBe(true)
        if (started.includes(before[i][1])) expect(a.playerId).toBe(before[i][1])
        for (const b of after)
          if (![a, b].some((x) => started.includes(x.playerId!)) && slotAccepts(a.slot, [pos(b.playerId!)]) && slotAccepts(b.slot, [pos(a.playerId!)]) && SLOT_ELIGIBILITY[a.slot].length > SLOT_ELIGIBILITY[b.slot].length)
            expect(kick[a.playerId!]).toBeGreaterThanOrEqual(kick[b.playerId!])
      })
    }
  })
})

describe('readyRoster', () => {
  it('adds a player on IR only when nothing keeps him there', () => {
    const players = new Map([['a', { injury: 'Questionable' }], ['b', { injury: 'IR' }], ['c', { injury: null }]] as unknown as [string, Player][])
    const t = team({ active: ['x'], reserve: ['a', 'b', 'c'] })
    expect(readyRoster(t, 1, (id) => (id === 'c' ? 0 : 10), players, {})).toEqual(['x', 'a'])
  })
})
