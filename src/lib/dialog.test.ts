import { describe, expect, it } from 'vitest'
import { wrapTab } from './dialog'

describe('wrapTab', () => {
  it('goes round at either end', () => {
    expect(wrapTab(2, 3, false)).toBe(0)
    expect(wrapTab(0, 3, true)).toBe(2)
    expect(wrapTab(0, 1, false)).toBe(0)
  })

  it('leaves the steps in between to the browser', () => {
    expect(wrapTab(0, 3, false)).toBeNull()
    expect(wrapTab(2, 3, true)).toBeNull()
  })

  it('comes back in when focus is on none of the stops', () => {
    expect(wrapTab(-1, 3, false)).toBe(0)
    expect(wrapTab(-1, 3, true)).toBe(2)
  })
})
