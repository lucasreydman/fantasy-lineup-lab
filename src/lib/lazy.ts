import { createElement, lazy, useState, type ComponentProps, type ComponentType } from 'react'
import { outdated } from './update'

const RELOADED = 'chunk:reloaded'

/**
 * A page's code, asked for again once if the connection dropped it. After an update the old version's files are gone:
 * the page reloads into the new version rather than showing an error. Only once a minute when there's no new version
 * to go to, or it could go round forever; two updates close together each get their reload.
 */
export async function fetchCode<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch {
    await new Promise((r) => setTimeout(r, 800))
    try {
      return await load()
    } catch (e) {
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0)
      if (!navigator.onLine || (!outdated() && Date.now() - last < 60_000)) throw e
      sessionStorage.setItem(RELOADED, String(Date.now()))
      location.reload()
      return new Promise(() => undefined)
    }
  }
}

/**
 * A component whose code is fetched when it's first shown, or ahead of time with `preload`. Fetched ahead, it's drawn
 * straight away: React's own lazy() would still show the fallback for about 0.3 s.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazily<C extends ComponentType<any>>(load: () => Promise<C>) {
  let ready: C | null = null
  const fetched = () => fetchCode(load).then((c) => (ready = c))
  const Later = lazy(() => fetched().then((c) => ({ default: c })))
  const Page = (props: ComponentProps<C>) => {
    // Settled when it's mounted: changing over later would start the page again.
    const [Shown] = useState<ComponentType<ComponentProps<C>>>(() => ready ?? (Later as unknown as ComponentType<ComponentProps<C>>))
    return createElement(Shown, props)
  }
  return Object.assign(Page, { preload: () => void (ready || load().then((c) => (ready = c), () => undefined)) })
}

/** When the phone has nothing better to do, one thing at a time. Returns a way to call it off. */
export function whenIdle(jobs: (() => void)[], after = 1200) {
  const queue = [...jobs]
  let stop = false
  const next = () => {
    const job = stop ? undefined : queue.shift()
    if (!job) return
    job()
    if ('requestIdleCallback' in window) requestIdleCallback(next, { timeout: 2000 })
    else setTimeout(next, 250)
  }
  const timer = setTimeout(next, after)
  return () => {
    stop = true
    clearTimeout(timer)
  }
}
