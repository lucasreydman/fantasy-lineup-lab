import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { calledName, readAccount } from '../lib/account'
import { still, wait } from '../lib/arrive'
import { openingLeagueIn } from '../lib/early'
import { loadLazer } from '../lib/lazer'
import { loadMarket } from '../lib/market'
import { markRefreshed, wantsFresh } from '../lib/refresh'
import { loadReports } from '../lib/reports'
import { getPlayers } from '../lib/sleeper'
import { painter, type Frame } from './draw'
import { installed, introOn, watchAway, type Kind } from './when'
import type { Start } from './worker'

/** How fast it plays: quicker when the app was on screen a moment ago. */
const PACE = { full: 1, quick: 1.55, refresh: 1 }
/** From the first picture (ms, at full length): the earliest it opens. Then the longest it waits for the page behind it. */
const OPENS = 2800
const PATIENCE = { full: 1500, quick: 1500, refresh: 9000 }
const LIFT = 620

/** The page behind has what it needs to be shown. */
const ready = () => !wait.on && !document.querySelector('#root .splash')

/** After "Refresh and check for updates": the downloads the page is using, not new ones. Notes the time once they're all in. */
const feeds = () =>
  Promise.allSettled([openingLeagueIn(), getPlayers(), loadLazer(), loadMarket(), loadReports()]).then((all) => {
    if (all.every((x) => x.status === 'fulfilled')) markRefreshed()
  })

let playing = false

/**
 * The logo fills, your name comes up, and the screen slides up off the page. One thing at a time.
 */
export function playIntro(kind: Kind) {
  const el = document.getElementById('intro')
  const account = readAccount()
  const refreshing = kind === 'refresh'
  const html = document.documentElement
  if (!el || playing || still() || (!account && !refreshing)) {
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
          <p className="font-sans">{refreshing ? 'Getting the latest for' : 'Welcome back,'}</p>
          <p className="font-display">{account ? calledName(account) : 'Lineup Lab'}</p>
        </div>
      </div>,
    ),
  )
  const canvas = front.querySelector('canvas')!
  canvas.style.opacity = '0'

  const pace = PACE[kind]
  const opens = OPENS / pace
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
    move(canvas, rise(18), { duration: 460 / pace, easing: glide }).startTime = at
    move(front.querySelector('.intro-hello')!, rise(12), { duration: 600 / pace, delay: 1000 / pace, easing: glide }).startTime = at
    later(check, Math.max(0, began + opens - performance.now()))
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

  // A refresh is for the feeds, so it waits for them too.
  let fed = !refreshing
  if (refreshing)
    void feeds().then(() => {
      fed = true
    })
  function check() {
    if ((fed && ready()) || performance.now() - began > opens + PATIENCE[kind]) open()
    else later(check, 40)
  }
  const stopDrawing = draw(canvas, pace, begin)
  // Whatever goes wrong, it opens.
  later(open, refreshing ? 14_000 : 6000)
  // A tap goes straight in.
  el.addEventListener('pointerdown', open)
}

/** Draws in a worker where that works, and on the page where it doesn't. Returns how to stop. */
function draw(canvas: HTMLCanvasElement, pace: number, begin: (at: number) => void): () => void {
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
    const paint = painter(ctx, frame)
    const at = performance.now()
    begin(at)
    const tick = () => {
      if (over) return
      paint((Math.max(0, performance.now() - at) / 1000) * pace)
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
        worker!.postMessage({ canvas: off, frame, pace } satisfies Start, [off])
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
  if (kind) playIntro(kind as Kind)
  else if (wantsFresh()) void feeds()
  watchAway(() => {
    if (installed() && introOn() && !document.querySelector('[role="dialog"]')) playIntro('full')
  })
}
