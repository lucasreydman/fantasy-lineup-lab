import { painter, type Frame } from './draw'

/** Draws the flask away from the page, so it stays smooth while the app loads. */
export interface Start {
  canvas: OffscreenCanvas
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
  const { canvas, frame, full } = e.data
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const paint = painter(ctx, frame, full)
  const at = performance.timeOrigin + performance.now()
  post(at)
  const tick = () => {
    paint(Math.max(0, performance.timeOrigin + performance.now() - at) / 1000)
    requestAnimationFrame(tick)
  }
  tick()
}
