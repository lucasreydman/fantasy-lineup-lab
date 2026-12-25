import { ART } from './art'

/**
 * What the liquid in the opening animation does. Nothing here draws.
 *
 * One scale runs through all of it: the flask is 24 cm across, about 160 of the mark's units, so gravity is 6,500
 * units a second squared. The fall and the slosh both follow from that, which is why they look like they
 * belong to each other.
 */
export const G = 6500
/** Straight down through the neck without touching the glass. */
export const POUR_X = 82
/** Where the surface sits in the mark. */
export const FULL_Y = 114
export const FLOOR = 175.9
/** How fast it leaves the bottle, and how thick. */
const V0 = 330
const R0 = 6.4

export interface Pt {
  x: number
  y: number
}

const corners = (d: string): Pt[] => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }))
const INSIDE = corners(ART.inside.d)

/** The inside of the glass at a height: its left and right walls. */
export function walls(y: number): [number, number] {
  let l = Infinity
  let r = -Infinity
  INSIDE.forEach((a, i) => {
    const b = INSIDE[(i + 1) % INSIDE.length]
    if (a.y === b.y || y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) return
    const x = a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)
    l = Math.min(l, x)
    r = Math.max(r, x)
  })
  return l > r ? [100, 100] : [l, r]
}

// The flask is round, so a slice holds its width squared: the narrow bottom fills fast and the middle slowly.
const SLICE = 0.5
const HELD: number[] = [0]
for (let y = FLOOR; y > FULL_Y; y -= SLICE) {
  const [l, r] = walls(y - SLICE / 2)
  HELD.push(HELD[HELD.length - 1] + (r - l) ** 2)
}

/** The height of the surface with this share of the pour in the flask. */
export function levelAt(share: number): number {
  const v = Math.min(1, Math.max(0, share)) * HELD[HELD.length - 1]
  let i = 1
  while (i < HELD.length - 1 && HELD[i] < v) i++
  const part = (v - HELD[i - 1]) / (HELD[i] - HELD[i - 1])
  return Math.max(FULL_Y, FLOOR - (i - 1 + part) * SLICE)
}

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

/** The bottle is tipped, held, and tipped back: how much is leaving it at a moment (0 to 1). */
export const POUR = { from: 0.45, to: 1.75 }
export const flow = (t: number) => smooth(POUR.from, POUR.from + 0.18, t) * (1 - smooth(POUR.to - 0.3, POUR.to, t)) ** 1.5

const TICK = 0.005
const POURED: number[] = [0]
for (let t = 0; t < POUR.to; t += TICK) POURED.push(POURED[POURED.length - 1] + flow(t))
/** The share of the pour that has left the bottle. */
const poured = (t: number) => POURED[Math.min(POURED.length - 1, Math.max(0, Math.round(t / TICK)))] / POURED[POURED.length - 1]


export const fallTime = (drop: number) => (Math.sqrt(V0 * V0 + 2 * G * Math.max(0, drop)) - V0) / G

/** How thick the stream is where the liquid is `age` seconds out of the bottle: it thins as it speeds up. */
export function thickness(age: number, t: number): number {
  const r = R0 * Math.sqrt(flow(t - age) * (V0 / (V0 + G * age)))
  return r < 0.3 ? 0 : r
}

export interface Bubble extends Pt {
  vy: number
  r: number
  /** Which way it's swaying, and how near the front of the glass it is (-1 to 1). */
  sway: number
  near: number
}

const N = 80
const LEFT = 18
const DX = 2.1
const STEP = 1 / 320
const at = (i: number) => LEFT + i * DX

/** Always the same numbers, so every opening is the one that was looked at. */
function dice(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class Liquid {
  t = 0
  share = 0
  level = FLOOR
  /** The surface above or below its level, wall to wall. */
  h = new Float32Array(N)
  private v = new Float32Array(N)
  private next = new Float32Array(N)
  private roll = dice(7)
  bubbles: Bubble[] = []
  readonly source: number

  /** `source`: how high above the mark the pour starts. `full`: already poured, and just set down. */
  constructor(source: number, full = false) {
    this.source = source
    if (!full) return
    this.t = POUR.to + 1
    this.share = 1
    this.level = FULL_Y
    for (let i = 0; i < N; i++) {
      const u = (at(i) - 37) / 142
      this.h[i] = 3.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)))
    }
  }

  run(to: number) {
    // Back from a long pause there's nothing to catch up on.
    if (to - this.t > 0.5) this.t = to - 0.1
    while (this.t < to) this.step()
  }

  private col = (x: number) => Math.min(N - 1, Math.max(0, Math.round((x - LEFT) / DX)))
  surface = (x: number) => this.level - this.h[this.col(x)]

  private step() {
    const { h, v, next } = this
    const dt = STEP
    this.t += dt
    const lands = this.t - fallTime(this.level - this.source)
    this.share = Math.max(this.share, poured(lands))
    this.level = levelAt(this.share)
    const hit = flow(lands)
    const [l, r] = walls(Math.min(FLOOR - 0.6, this.level))
    const a = Math.max(0, Math.ceil((l - LEFT) / DX))
    const b = Math.min(N - 1, Math.floor((r - LEFT) / DX))

    if (b - a > 3) {
      // Waves run as fast as the liquid is deep, and bounce off the glass.
      const c2 = Math.min(G * Math.max(3, FLOOR - this.level) * 0.75, (0.8 * DX) ** 2 / dt ** 2)
      let mean = 0
      for (let i = a; i <= b; i++) {
        const lap = h[Math.max(a, i - 1)] + h[Math.min(b, i + 1)] - 2 * h[i]
        const thick = v[Math.max(a, i - 1)] + v[Math.min(b, i + 1)] - 2 * v[i]
        const d = (at(i) - POUR_X) / 5.5
        const push = hit * Math.exp(-d * d) * (1500 + 350 * Math.sin(this.t * 31))
        v[i] += ((c2 * lap) / DX ** 2 - 2.6 * v[i] - push) * dt + thick * 0.045
        next[i] = h[i] + v[i] * dt
        mean += next[i]
      }
      // What's pushed down in one place comes up in another.
      mean /= b - a + 1
      const most = Math.min(11, (FLOOR - this.level) * 0.35)
      for (let i = a; i <= b; i++) h[i] = Math.max(-most, Math.min(most, next[i] - mean))
      for (let i = 0; i < a; i++) h[i] = h[a]
      for (let i = b + 1; i < N; i++) h[i] = h[b]
    }

    this.fizz(hit, dt)
  }

  private fizz(hit: number, dt: number) {
    const { roll } = this
    const depth = FLOOR - this.level
    // The stream drags air under with it.
    if (depth > 9 && roll() < 20 * hit * dt)
      this.bubbles.push({ x: POUR_X + (roll() - 0.5) * 9, y: this.level + 5, vy: 210 + roll() * 260, r: 0.9 + 2.5 * roll() ** 2, sway: roll() * 6, near: roll() * 1.6 - 0.8 })
    this.bubbles = this.bubbles.filter((b) => {
      // Big ones rise faster.
      const rise = -(58 + 34 * b.r)
      b.vy += (rise - b.vy) * Math.min(1, 7 * dt)
      b.sway += dt * (17 - 2 * b.r)
      b.y += b.vy * dt
      b.x += (Math.sin(b.sway) * 26 + (b.vy > 0 ? (b.near + 0.5) * 60 : 0)) * dt
      const [l, r] = walls(Math.min(FLOOR - 1, b.y + b.r))
      b.x = Math.min(r - b.r - 1, Math.max(l + b.r + 1, b.x))
      if (b.y > FLOOR - 6) b.vy = Math.min(b.vy, 0)
      const top = this.surface(b.x) + b.near * 6
      if (b.vy > 0 || b.y - b.r > top) return true
      return false
    })
  }
}
