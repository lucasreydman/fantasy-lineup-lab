import { ART } from './art'
import { fallTime, FULL_Y, Liquid, POUR_X, thickness, walls, type Pt } from './liquid'

/** Where the mark sits on its canvas, in the canvas's own pixels. */
export interface Frame {
  width: number
  height: number
  /** Pixels to one of the mark's units, and where its corner is. */
  scale: number
  x: number
  y: number
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
const ORANGE = ART.liquid.fill
const LIGHT = ART.surface.fill

/** The laces as thread is pulled: the seam, then each stitch from the top. */
const SEAM: Pt[] = [{ x: 71, y: 155 }, { x: 83, y: 149.7 }, { x: 97, y: 144.7 }, { x: 111, y: 141.2 }, { x: 125, y: 138.8 }, { x: 142, y: 137.3 }]
const STITCHES: [Pt, Pt][] = [
  [{ x: 74.3, y: 141 }, { x: 81.8, y: 162.3 }],
  [{ x: 88.6, y: 135.6 }, { x: 94.8, y: 157 }],
  [{ x: 103.2, y: 131.3 }, { x: 108.4, y: 153.2 }],
  [{ x: 117.6, y: 128.3 }, { x: 122, y: 150.5 }],
  [{ x: 132.9, y: 126.6 }, { x: 135.8, y: 149 }],
]
/** The mark leaves its stripes out where the surface crosses them: this is that part, for while the glass is emptier. */
const BRIDGES = 'M37.1 114L38.2 112.6L45.8 110.2L46.2 117.9L40.9 116.6ZM151.9 107.7L160 108.5L165.9 109.3L167.8 118.3L161.6 119.3L154.9 120Z'

/** When the laces start, in seconds from the start of the pour, and how long they take. */
export const LACES = { from: 1.48, seam: 0.2, each: 0.13, gap: 0.04 }

const ease = (u: number) => 1 - (1 - Math.min(1, Math.max(0, u))) ** 3

/** Carried in from below: how far there is to go, in the mark's units. A spring with nearly no bounce. */
const TRAVEL = 78
const carried = (t: number) => TRAVEL * Math.exp(-9.5 * t) * (Math.cos(6 * t) + (9.5 / 6) * Math.sin(6 * t))

export function painter(ctx: Ctx, frame: Frame, full: boolean) {
  const p = Object.fromEntries(Object.entries(ART).map(([k, a]) => [k, new Path2D(a.d)])) as Record<keyof typeof ART, Path2D>
  const bridges = new Path2D(BRIDGES)
  const source = -frame.y / frame.scale - 14
  const liquid = new Liquid(source, full)
  const skip = full ? liquid.t : 0

  /** Everything fades in together at the very start. */
  let shown = 1
  const fill = (k: keyof typeof ART, opacity = ART[k].opacity) => {
    ctx.globalAlpha = opacity * shown
    ctx.fillStyle = ART[k].fill
    ctx.fill(p[k], 'evenodd')
    ctx.globalAlpha = 1
  }

  const stream = () => {
    const { t } = liquid
    const end = liquid.surface(POUR_X) + 2
    const last = fallTime(end - source)
    // A pinch every few units, closed off to a point where it breaks.
    let run: { x: number; y: number; r: number }[] = []
    const flush = () => {
      if (run.length > 1)
        for (const [color, wide, off] of [[ORANGE, 1, 0], [LIGHT, 0.3, -0.38]] as const) {
          ctx.fillStyle = color
          ctx.beginPath()
          run.forEach((q, i) => (i ? ctx.lineTo(q.x + q.r * (off - wide), q.y) : ctx.moveTo(q.x + q.r * (off - wide), q.y)))
          for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x + run[i].r * (off + wide), run[i].y)
          ctx.fill()
        }
      run = []
    }
    const n = 150
    for (let i = 0; i <= n; i++) {
      const y = source + ((end - source) * i) / n
      const age = Math.min(last, fallTime(y - source))
      const r = thickness(age, t)
      const x = POUR_X + Math.sin((t - age) * 23) * 5 * age
      if (!r) {
        if (run.length) run.push({ x, y, r: 0 })
        flush()
      } else {
        if (!run.length && i) run.push({ x, y: y - (end - source) / n, r: 0 })
        run.push({ x, y, r })
      }
    }
    flush()
  }

  /** The near or far edge of the surface, wall to wall. */
  const edge = (side: 1 | -1, l: number, r: number) => {
    const half = (r - l) / 2
    const out: Pt[] = []
    for (let i = 0; i <= 44; i++) {
      const u = -Math.cos((Math.PI * i) / 44)
      const x = l + half * (1 + u)
      // Waves look smaller at the back.
      const y = liquid.level - (liquid.surface(x) - liquid.level) * (side > 0 ? -1 : -0.7)
      out.push({ x, y: y + side * half * 0.113 * Math.sqrt(Math.max(0, 1 - u * u)) })
    }
    return out
  }
  const line = (pts: Pt[], back = false) => (back ? [...pts].reverse() : pts).forEach((q) => ctx.lineTo(q.x, q.y))

  const inside = () => {
    const [l, r] = walls(Math.min(175.4, liquid.level))
    const near = edge(1, l, r)
    const far = edge(-1, l, r)
    if (liquid.share > 0.0005) {
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(-10, near[0].y)
      line(near)
      ctx.lineTo(210, near[near.length - 1].y)
      ctx.lineTo(210, 210)
      ctx.lineTo(-10, 210)
      ctx.clip()
      ctx.fillStyle = ORANGE
      ctx.fillRect(0, 0, 200, 200)
      fill('shade')
      for (const b of liquid.bubbles) {
        ctx.fillStyle = 'rgba(255,255,255,.2)'
        ctx.strokeStyle = 'rgba(255,240,225,.75)'
        ctx.lineWidth = 0.55
        ctx.beginPath()
        ctx.arc(b.x, b.y, b.r, 0, 7)
        ctx.fill()
        ctx.stroke()
      }
      fill('stripesWet')
      fill('stripesShade')
      ctx.restore()
      ctx.fillStyle = LIGHT
      ctx.beginPath()
      ctx.moveTo(near[0].x, near[0].y)
      line(near)
      line(far, true)
      ctx.fill()
      // Light catches the crest while it's moving.
      ctx.strokeStyle = 'rgba(255,226,200,.85)'
      ctx.lineWidth = 0.7
      ctx.globalAlpha = Math.min(1, near.reduce((m, q, i) => Math.max(m, Math.abs(q.y - far[i].y) ? Math.abs(liquid.surface(q.x) - liquid.level) : 0), 0) / 4)
      ctx.beginPath()
      ctx.moveTo(near[0].x, near[0].y)
      line(near)
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    for (const ring of liquid.rings) {
      const u = ring.age / 0.22
      ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - u)})`
      ctx.lineWidth = 0.6
      ctx.beginPath()
      ctx.ellipse(ring.x, ring.y, ring.r * (1 + 2.4 * ease(u)), ring.r * 0.4 * (1 + 2.4 * ease(u)), 0, 0, 7)
      ctx.stroke()
    }
  }

  const drops = () => {
    ctx.strokeStyle = ORANGE
    ctx.lineCap = 'round'
    for (const d of liquid.drops) {
      ctx.lineWidth = d.r * 2
      ctx.beginPath()
      ctx.moveTo(d.x, d.y)
      ctx.lineTo(d.x - d.vx * 0.006, d.y - d.vy * 0.006)
      ctx.stroke()
    }
  }

  const laces = (t: number) => {
    if (t <= 0) return
    if (t > LACES.seam + LACES.gap * 5 + LACES.each) return fill('laces')
    ctx.save()
    ctx.strokeStyle = ART.laces.fill
    ctx.lineCap = 'round'
    ctx.lineWidth = 6.2
    const pull = ease(t / LACES.seam) * (SEAM.length - 1)
    ctx.beginPath()
    ctx.moveTo(SEAM[0].x, SEAM[0].y)
    for (let i = 1; i < SEAM.length && pull > i - 1; i++) {
      const u = Math.min(1, pull - i + 1)
      ctx.lineTo(SEAM[i - 1].x + (SEAM[i].x - SEAM[i - 1].x) * u, SEAM[i - 1].y + (SEAM[i].y - SEAM[i - 1].y) * u)
    }
    ctx.stroke()
    STITCHES.forEach(([a, b], i) => {
      const u = ease((t - 0.1 - i * LACES.gap) / LACES.each)
      if (u <= 0) return
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u)
      ctx.stroke()
    })
    ctx.restore()
  }

  return (seconds: number) => {
    liquid.run(seconds + skip)
    shown = Math.min(1, seconds / 0.12)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, frame.width, frame.height)
    ctx.setTransform(frame.scale, 0, 0, frame.scale, frame.x, frame.y)
    // The stream comes from off the screen and doesn't rock with the flask.
    ctx.save()
    ctx.beginPath()
    ctx.rect(-100, source, 400, 34 - source)
    ctx.clip()
    stream()
    ctx.restore()
    ctx.translate(100, 184 + carried(seconds))
    ctx.rotate((liquid.tilt * Math.PI) / 180)
    ctx.translate(-100, -184)
    fill('glass')
    fill('inside')
    ctx.save()
    ctx.clip(p.inside)
    fill('stripesDry')
    // Where there's no liquid behind them yet. They go as it comes up, as in the mark.
    const dry = Math.min(1, Math.max(0, (liquid.level - FULL_Y) / 6))
    fill('stripesWet', ART.stripesDry.opacity * dry)
    ctx.globalAlpha = ART.stripesDry.opacity * dry
    ctx.fill(bridges)
    ctx.globalAlpha = 1
    inside()
    stream()
    drops()
    ctx.restore()
    fill('marks')
    fill('shine')
    laces(full ? 9 : seconds - LACES.from)
  }
}

/** Drawn on the first and copied to the rest. */
export function copies(contexts: (Ctx | null)[], frame: Frame, full: boolean) {
  const [first, ...rest] = contexts
  if (!first) return () => undefined
  const paint = painter(first, frame, full)
  return (seconds: number) => {
    paint(seconds)
    for (const c of rest) {
      c?.clearRect(0, 0, frame.width, frame.height)
      c?.drawImage(first.canvas, 0, 0)
    }
  }
}
