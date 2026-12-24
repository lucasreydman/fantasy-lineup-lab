export interface Spring {
  x: number
  v: number
}

/** How hard it pulls. Settles in about 0.45 s. */
const PULL = 13

/**
 * One step of a spring that glides to `to` without overshooting: starts gently, lands gently, and a target that moves
 * halfway there just bends the path. The exact solution, so a dropped frame changes nothing.
 */
export function glide(s: Spring, to: number, dt: number): Spring {
  const gap = s.x - to
  const push = s.v + PULL * gap
  const fade = Math.exp(-PULL * dt)
  return { x: to + (gap + push * dt) * fade, v: (s.v - PULL * push * dt) * fade }
}

export const settled = (s: Spring, to: number) => Math.abs(s.x - to) < 0.3 && Math.abs(s.v) < 4
