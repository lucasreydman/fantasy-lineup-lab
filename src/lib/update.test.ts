import { describe, expect, it } from 'vitest'
import { canReload, justUpdated, takeOver, type Moment } from './update'

const idle: Moment = { visible: true, typing: false, dialog: false, untouched: false, sinceTouch: 10_000, scrollY: 0, filled: false }

describe('when a new version may load itself', () => {
  it('loads on opening or coming back, wherever the page is scrolled to', () => {
    expect(canReload({ ...idle, untouched: true, sinceTouch: 0, scrollY: 900, filled: true })).toBe(true)
  })
  it('loads in a pause at the top of a page', () => {
    expect(canReload(idle)).toBe(true)
    expect(canReload({ ...idle, sinceTouch: 1_000 })).toBe(false)
  })
  it('never loses your place, what you typed or an open card', () => {
    expect(canReload({ ...idle, scrollY: 900 })).toBe(false)
    expect(canReload({ ...idle, filled: true })).toBe(false)
    expect(canReload({ ...idle, untouched: true, typing: true })).toBe(false)
    expect(canReload({ ...idle, untouched: true, dialog: true })).toBe(false)
    expect(canReload({ ...idle, untouched: true, visible: false })).toBe(false)
  })
})

describe('the note after an update', () => {
  const store = () => {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
  }
  it('shows once, and not on a first visit', () => {
    const s = store()
    expect(justUpdated(s, 'v1.31')).toBeNull()
    expect(justUpdated(s, 'v1.32')).toBe('v1.31')
    expect(justUpdated(s, 'v1.32')).toBeNull()
  })
  it('says nothing when the build has no number', () => expect(justUpdated(store(), '')).toBeNull())
})

describe('getting a newer version before starting over', () => {
  const worker = () => {
    const w = Object.assign(new EventTarget(), { state: 'installing' })
    return { w: w as unknown as ServiceWorker, to: (state: string) => (Object.assign(w, { state }), w.dispatchEvent(new Event('statechange'))) }
  }
  it('waits until it has taken over', async () => {
    const { w, to } = worker()
    let done = false
    const p = takeOver({ update: async () => undefined as never, installing: w, waiting: null }).then(() => (done = true))
    await new Promise((r) => setTimeout(r))
    to('installed')
    await new Promise((r) => setTimeout(r))
    expect(done).toBe(false)
    to('activated')
    await p
    expect(done).toBe(true)
  })
  it("doesn't wait when there's none, or it can't be looked for", async () => {
    await takeOver(undefined)
    await takeOver({ update: async () => undefined as never, installing: null, waiting: null })
    await takeOver({ update: () => Promise.reject(new Error('offline')), installing: worker().w, waiting: null })
  })
})
