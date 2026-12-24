// Per-instance memory cache. Every upstream is free, so memory + the CDN's
// s-maxage is enough: a cold instance just refetches.

const mem = new Map<string, Copy<unknown>>()
const inflight = new Map<string, Promise<unknown>>()

/** A value and when it was read. `error` is set when the latest read failed and this is an older copy. */
export interface Copy<T> { at: number; value: T; error?: string }

export const reason = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 160)

/**
 * `fn`'s value, reused for `ttlMs`. When an upstream flakes the last good copy stands in, but
 * only until it is `maxAgeMs` old: after that the failure is passed on, so whoever is asking
 * can turn to another source instead of being handed old data as new.
 */
export function cachedCopy<T>(key: string, ttlMs: number, maxAgeMs: number | ((value: T) => number), fn: () => Promise<T>): Promise<Copy<T>> {
  const hit = mem.get(key) as Copy<T> | undefined
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit)
  const running = inflight.get(key) as Promise<Copy<T>> | undefined
  if (running) return running
  const p = fn()
    .then((value) => {
      const copy = { at: Date.now(), value }
      mem.set(key, copy)
      return copy
    })
    .catch((e) => {
      const age = hit ? Date.now() - hit.at : Infinity
      const keep = !!hit && age < (typeof maxAgeMs === 'function' ? maxAgeMs(hit.value) : maxAgeMs)
      console.error(`${key}: ${reason(e)}${keep ? ` (serving a copy ${Math.round(age / 1000)}s old)` : ''}`)
      if (keep) return { ...hit, error: reason(e) }
      throw e
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

export const cached = <T>(...args: Parameters<typeof cachedCopy<T>>): Promise<T> => cachedCopy<T>(...args).then((c) => c.value)

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36'

/**
 * Every call is on a clock: one hung host mustn't hold up the rest. The app's service worker
 * swaps in its own older copy after 8 s, and the app gives up at 20.
 */
export const TIMEOUT = 6_000

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const host = new URL(url).host
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), ...init })
    if (!r.ok) throw new Error(String(r.status))
    return (await r.json()) as T
  } catch (e) {
    throw new Error(`${host} ${(e as Error).name === 'TimeoutError' ? 'timed out' : reason(e)}`)
  }
}

/** American odds -> implied probability (with vig). */
export const implied = (american: number) =>
  american < 0 ? -american / (-american + 100) : 100 / (american + 100)
