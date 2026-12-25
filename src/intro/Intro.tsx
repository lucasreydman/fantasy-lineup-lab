import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Wordmark } from '../components/LogoMark'
import { readAccount } from '../lib/account'
import { still, wait } from '../lib/arrive'
import { copies, type Frame } from './draw'
import { swing } from './liquid'
import { installed, introOn, watchAway, type Kind } from './when'
import type { Start } from './worker'

/** From the start (ms): the earliest the doors open, and the longest they wait for the page behind them. */
const OPENS = { full: 1950, quick: 820 }
const PATIENCE = 1500
const SWING = 880
/** From the latch giving to the doors moving. */
const LATCH = 60

function Front({ name }: { name: string }) {
  return (
    <div className="intro-front">
      <div className="intro-flask">
        <canvas />
      </div>
      <Wordmark className="intro-word" />
      <p className="intro-hello font-sans">Welcome back,</p>
      <p className="intro-name font-display">{name}</p>
    </div>
  )
}

/** The page behind the doors has what it needs to be shown. */
const ready = () => !wait.on && !document.querySelector('#root .splash')

let playing = false

export function playIntro(kind: Kind) {
  const el = document.getElementById('intro')
  const name = readAccount()?.name
  const html = document.documentElement
  if (!el || !name || playing || still()) {
    delete html.dataset.intro
    return
  }
  playing = true
  html.dataset.intro = kind
  // Painted across both doors, half on each, so it goes with them when they open.
  const halves = [...el.querySelectorAll('.door')].map((door) => {
    const box = document.createElement('div')
    box.className = 'intro-half'
    door.insertBefore(box, door.querySelector('.pull'))
    const root = createRoot(box)
    flushSync(() => root.render(<Front name={name} />))
    return { box, root }
  })

  // Two canvases can be a frame apart, which would show while it moves. So one in front of the doors is what's seen
  // until they open, when it's all but still.
  const whole = el.insertBefore(document.createElement('canvas'), el.querySelector('.seam'))
  whole.className = 'intro-whole'

  let opening = false
  const timers: number[] = []
  const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
  const moves: Animation[] = []
  const move = (sel: string, frames: Keyframe[], o: KeyframeAnimationOptions) => {
    for (const target of el.querySelectorAll(sel)) moves.push(target.animate(frames, { fill: 'both', ...o }))
  }
  const glide = 'cubic-bezier(0.22, 1, 0.36, 1)'
  const quick = kind === 'quick'

  const rise = [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }]
  let began = performance.now()
  /** The first picture is drawn: everything else goes by its clock. */
  const begin = (at: number) => {
    if (opening || !playing) return
    began = at
    move('.intro-word', rise, { duration: 620, delay: quick ? 60 : 260, easing: glide })
    move('.intro-hello', rise, { duration: 620, delay: quick ? 130 : 560, easing: glide })
    move('.intro-name', rise, { duration: 700, delay: quick ? 180 : 640, easing: glide })
    for (const m of moves) m.startTime = began
    later(check, Math.max(0, began + OPENS[kind] - performance.now()))
  }

  const finish = () => {
    timers.forEach(clearTimeout)
    stopDrawing()
    delete html.dataset.intro
    moves.forEach((m) => m.cancel())
    whole.remove()
    for (const { root, box } of halves) {
      root.unmount()
      box.remove()
    }
    el.removeEventListener('pointerdown', open)
    playing = false
  }

  function open() {
    if (opening) return
    opening = true
    html.dataset.intro = 'open'
    whole.style.visibility = 'hidden'
    const angles = swing(SWING)
    // The latch gives, light shows down the middle, and they swing. Once there's a gap, the light is what's behind.
    const all = { duration: SWING, delay: LATCH }
    move('.seam', [{ opacity: 0 }, { opacity: 0.95, offset: 0.3 }, { opacity: 0.95, offset: 0.65 }, { opacity: 0 }], { duration: 230 })
    move('.door.l', angles.map((a) => ({ transform: `rotateY(${a.toFixed(2)}deg)` })), all)
    move('.door.r', angles.map((a) => ({ transform: `rotateY(${(-a).toFixed(2)}deg)` })), all)
    move('.dim', angles.map((a) => ({ opacity: 0.5 * Math.sin((Math.min(90, a) * Math.PI) / 180) })), all)
    // You walk through: the doors come up on both sides and go past.
    move('.doors', [{ transform: 'scale(1)' }, { transform: 'scale(1.32)' }], { duration: SWING, delay: LATCH, easing: 'cubic-bezier(0.5, 0, 0.5, 1)' })
    move('.glow', [{ opacity: 1 }, { opacity: 0 }], { duration: SWING * 0.8, delay: LATCH + SWING * 0.16, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' })
    later(finish, LATCH + SWING)
  }

  function check() {
    if (ready() || performance.now() - began > OPENS[kind] + PATIENCE) open()
    else later(check, 40)
  }
  const stopDrawing = draw(whole, el, quick, begin)
  // Whatever goes wrong, the doors open.
  later(open, 5000)
  // A tap goes straight in.
  el.addEventListener('pointerdown', open)
}

/** Draws in a worker where that works, and on the page where it doesn't. Returns how to stop. */
function draw(whole: HTMLCanvasElement, el: HTMLElement, full: boolean, begin: (at: number) => void): () => void {
  const canvases = [whole, ...el.querySelectorAll<HTMLCanvasElement>('.intro-flask canvas')]
  const box = el.querySelector<HTMLElement>('.intro-flask')!
  const size = box.offsetWidth
  const { top, left } = box.getBoundingClientRect()
  const dpr = Math.min(3, window.devicePixelRatio || 1)
  // Room to lean, and to come up from below.
  const side = size * 0.2
  const css = { width: size + side * 2, height: top + size * 1.45 }
  const frame: Frame = { width: Math.round(css.width * dpr), height: Math.round(css.height * dpr), scale: (size * dpr) / 200, x: side * dpr, y: top * dpr }
  for (const c of canvases) {
    Object.assign(c.style, { width: `${css.width}px`, height: `${css.height}px`, left: `${c === whole ? left - side : -side}px`, top: `${c === whole ? 0 : -top}px` })
    c.width = frame.width
    c.height = frame.height
  }

  let over = false
  let started = false
  let worker: Worker | null = null
  const here = () => {
    if (over || started) return
    started = true
    const paint = copies(canvases.map((c) => c.getContext('2d')), frame, full)
    const at = performance.now()
    begin(at)
    const tick = () => {
      if (over) return
      paint(Math.max(0, performance.now() - at) / 1000)
      requestAnimationFrame(tick)
    }
    tick()
  }
  if (!('transferControlToOffscreen' in canvases[0]) || typeof Worker === 'undefined') here()
  else {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<boolean | number>) => {
        if (over) return
        if (typeof e.data === 'number') return begin(e.data - performance.timeOrigin)
        if (started) return
        if (!e.data) return here()
        started = true
        const off = canvases.map((c) => c.transferControlToOffscreen())
        worker!.postMessage({ canvases: off, frame, full } satisfies Start, off)
      }
      worker.onerror = here
      window.setTimeout(here, 1500)
    } catch {
      here()
    }
  }
  return () => {
    over = true
    worker?.terminate()
  }
}

/** On starting the app: index.html has already shut the doors if it's to play. */
export function startIntro() {
  const kind = document.documentElement.dataset.intro
  if (kind) playIntro(kind === 'quick' ? 'quick' : 'full')
  watchAway(() => {
    if (installed() && introOn() && !document.querySelector('[role="dialog"]')) playIntro('full')
  })
}
