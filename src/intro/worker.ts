import { copies, type Frame } from './draw'

/** Draws the flask away from the page, so it stays smooth while the app loads. */
export interface Start {
  /** The one in front, then one on each door: the same picture. */
  canvases: OffscreenCanvas[]
  frame: Frame
  full: boolean
}

/** First whether it can draw, then when it began, on the clock both sides share (ms). */
const post = (m: boolean | number) => (postMessage as (m: unknown) => void)(m)
try {
  post(typeof requestAnimationFrame === 'function' && !!new OffscreenCanvas(1, 1).getContext('2d'))
} catch {
  post(false)
}

onmessage = (e: MessageEvent<Start>) => {
  const { canvases, frame, full } = e.data
  const paint = copies(canvases.map((c) => c.getContext('2d')), frame, full)
  const at = performance.timeOrigin + performance.now()
  post(at)
  const tick = () => {
    paint(Math.max(0, performance.timeOrigin + performance.now() - at) / 1000)
    requestAnimationFrame(tick)
  }
  tick()
}
