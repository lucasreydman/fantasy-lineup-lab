import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { readAccount } from '../lib/account'
import { still, wait } from '../lib/arrive'
import { painter, type Frame } from './draw'
import { installed, introOn, watchAway, type Kind } from './when'
import type { Start } from './worker'

/** From the first picture (ms): the earliest it opens, and the longest it waits for the page behind it. */
const OPENS = { full: 2800, quick: 900 }
const PATIENCE = 1500
const LIFT = 620

/** The page behind has what it needs to be shown. */
const ready = () => !wait.on && !document.querySelector('#root .splash')

let playing = false

/** The logo fills, your name comes up, and the screen slides up off the page. One thing at a time. */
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
  const front = el.appendChild(document.createElement('div'))
  const root = createRoot(front)
  flushSync(() =>
    root.render(
      <div className="intro-front">
        <div className="intro-flask">
          <canvas />
        </div>
        <div className="intro-hello">
          <p className="font-sans">Welcome back,</p>
          <p className="font-display">{name}</p>
        </div>
      </div>,
    ),
  )
  const canvas = front.querySelector('canvas')!
  canvas.style.opacity = '0'

  let opening = false
  const timers: number[] = []
  const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
  const moves: Animation[] = []
  const move = (target: Element, frames: Keyframe[], o: KeyframeAnimationOptions) => {
    const m = target.animate(frames, { fill: 'both', ...o })
    moves.push(m)
    return m
  }

  let began = performance.now()
  /** The first picture is drawn: everything else goes by its clock. */
  const begin = (at: number) => {
    if (opening || !playing) return
    began = at
    const rise = (by: number) => [{ opacity: 0, transform: `translateY(${by}px)` }, { opacity: 1, transform: 'none' }]
    const glide = 'cubic-bezier(0.22, 1, 0.36, 1)'
    move(canvas, rise(18), { duration: 460, easing: glide }).startTime = at
    move(front.querySelector('.intro-hello')!, rise(12), { duration: 600, delay: kind === 'quick' ? 160 : 1000, easing: glide }).startTime = at
    later(check, Math.max(0, began + OPENS[kind] - performance.now()))
  }

  const finish = () => {
    timers.forEach(clearTimeout)
    stopDrawing()
    delete html.dataset.intro
    moves.forEach((m) => m.cancel())
    root.unmount()
    front.remove()
    el.removeEventListener('pointerdown', open)
    playing = false
  }

  function open() {
    if (opening) return
    opening = true
    html.dataset.intro = 'open'
    move(el!, [{ transform: 'none' }, { transform: 'translateY(-101%)' }], { duration: LIFT, easing: 'cubic-bezier(0.6, 0, 0.15, 1)' })
    later(finish, LIFT + 160)
  }

  function check() {
    if (ready() || performance.now() - began > OPENS[kind] + PATIENCE) open()
    else later(check, 40)
  }
  const stopDrawing = draw(canvas, kind === 'quick', begin)
  // Whatever goes wrong, it opens.
  later(open, 6000)
  // A tap goes straight in.
  el.addEventListener('pointerdown', open)
}

/** Draws in a worker where that works, and on the page where it doesn't. Returns how to stop. */
function draw(canvas: HTMLCanvasElement, full: boolean, begin: (at: number) => void): () => void {
  const box = canvas.parentElement!
  const size = box.offsetWidth
  const top = box.getBoundingClientRect().top
  const dpr = Math.min(3, window.devicePixelRatio || 1)
  // From the top of the screen, where the pour comes from, to just under the flask.
  const css = { width: size, height: top + size }
  canvas.width = Math.round(css.width * dpr)
  canvas.height = Math.round(css.height * dpr)
  Object.assign(canvas.style, { width: `${css.width}px`, height: `${css.height}px`, left: '0', top: `${-top}px` })
  const frame: Frame = { width: canvas.width, height: canvas.height, scale: (size * dpr) / 200, x: 0, y: top * dpr }

  let over = false
  let started = false
  let worker: Worker | null = null
  const here = () => {
    if (over || started) return
    started = true
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const paint = painter(ctx, frame, full)
    const at = performance.now()
    begin(at)
    const tick = () => {
      if (over) return
      paint(Math.max(0, performance.now() - at) / 1000)
      requestAnimationFrame(tick)
    }
    tick()
  }
  if (!('transferControlToOffscreen' in canvas) || typeof Worker === 'undefined') here()
  else {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<boolean | number>) => {
        if (over) return
        if (typeof e.data === 'number') return begin(e.data - performance.timeOrigin)
        if (started) return
        if (!e.data) return here()
        started = true
        const off = canvas.transferControlToOffscreen()
        worker!.postMessage({ canvas: off, frame, full } satisfies Start, [off])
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

/** On starting the app: index.html already has the opening screen up if it's to play. */
export function startIntro() {
  const kind = document.documentElement.dataset.intro
  if (kind) playIntro(kind === 'quick' ? 'quick' : 'full')
  watchAway(() => {
    if (installed() && introOn() && !document.querySelector('[role="dialog"]')) playIntro('full')
  })
}
