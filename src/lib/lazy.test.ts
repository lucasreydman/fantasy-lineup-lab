import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let newer = false
vi.mock('./update', () => ({ outdated: () => newer }))
const { fetchCode } = await import('./lazy')

describe("a page whose code won't load", () => {
  const reload = vi.fn()
  const kept = new Map<string, string>()
  const gone = () => Promise.reject(new Error('gone'))
  /** 'waiting': the page is on its way to a reload. */
  const open = async () => {
    const page = fetchCode(gone).catch(() => 'broke')
    await vi.advanceTimersByTimeAsync(1_000)
    return Promise.race([page, Promise.resolve('waiting')])
  }
  beforeEach(() => {
    vi.useFakeTimers()
    newer = false
    kept.clear()
    reload.mockClear()
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('location', { reload })
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reloads for every new version, however close together', async () => {
    newer = true
    expect(await open()).toBe('waiting')
    expect(await open()).toBe('waiting')
    expect(reload).toHaveBeenCalledTimes(2)
  })
  it("doesn't go round and round when there's no new version", async () => {
    expect(await open()).toBe('waiting')
    expect(await open()).toBe('broke')
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
