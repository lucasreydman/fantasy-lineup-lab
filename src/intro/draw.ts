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

/**
 * The laces as thread is pulled: the seam, then each stitch from the top. Fitted to the mark's own laces (within 1%
 * of their area), so what's drawn is what stays: swapping in the mark's at the end showed as a small shrink.
 */
const SEAM: Pt[] = [{ x: 72.55, y: 154.45 }, { x: 82.95, y: 149.7 }, { x: 96.85, y: 144.7 }, { x: 110.15, y: 141.2 }, { x: 124.1, y: 138.8 }, { x: 140.45, y: 137.55 }]
const STITCHES: [Pt, Pt][] = [
  [{ x: 74.8, y: 143 }, { x: 81.4, y: 160.8 }],
  [{ x: 88.9, y: 137.45 }, { x: 94.45, y: 155.5 }],
  [{ x: 103.3, y: 133.15 }, { x: 107.9, y: 151.5 }],
  [{ x: 118.05, y: 130.2 }, { x: 121.55, y: 148.75 }],
  [{ x: 133.05, y: 128.45 }, { x: 135.6, y: 147.25 }],
]
const THREAD = { seam: 6.1, stitch: 6.7 }

/** The stripes' part where the surface sits once the glass is full, for while it's emptier. */
const BRIDGES = 'M37.1 114L38.2 112.6L45.8 110.2L46.2 117.9L40.9 116.6ZM151.9 107.7L160 108.5L165.9 109.3L167.8 118.3L161.6 119.3L154.9 120Z'

/** When the laces start, in seconds from the start of the pour, and how long they take. */
export const LACES = { from: 1.95, seam: 0.26, each: 0.16, gap: 0.05 }

const ease = (u: number) => 1 - (1 - Math.min(1, Math.max(0, u))) ** 3

export function painter(ctx: Ctx, frame: Frame) {
  const p = Object.fromEntries(Object.entries(ART).map(([k, a]) => [k, new Path2D(a.d)])) as Record<keyof typeof ART, Path2D>
  const bridges = new Path2D(BRIDGES)
  const stripes = new Path2D(ART.stripesDry.d + ART.stripesWet.d + BRIDGES)
  const source = -frame.y / frame.scale - 14
  const liquid = new Liquid(source)

  const fill = (k: keyof typeof ART, opacity = ART[k].opacity) => {
    ctx.globalAlpha = opacity
    ctx.fillStyle = ART[k].fill
    ctx.fill(p[k], 'evenodd')
    ctx.globalAlpha = 1
  }

  const stream = () => {
    const { t } = liquid
    const end = liquid.surface(POUR_X) + 2
    const last = fallTime(end - source)
    // Closed off to a point at both ends.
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
      const x = POUR_X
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
      // The stripes are on the glass, so they pass in front of the surface.
      ctx.save()
      ctx.clip()
      ctx.globalAlpha = ART.stripesOver.opacity
      ctx.fillStyle = ART.stripesOver.fill
      ctx.fill(stripes)
      ctx.restore()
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
  }

  const laces = (t: number) => {
    if (t <= 0) return
    ctx.save()
    ctx.strokeStyle = ART.laces.fill
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = THREAD.seam * Math.min(1, t / 0.05)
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
      ctx.lineWidth = THREAD.stitch * Math.min(1, u * 4)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u)
      ctx.stroke()
    })
    ctx.restore()
  }

  return (seconds: number) => {
    liquid.run(seconds)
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
    ctx.restore()
    fill('marks')
    laces(seconds - LACES.from)
  }
}
