import { describe, expect, it } from 'vitest'
import { missing } from './frame'

describe('missing', () => {
  const screen: [number, number] = [402, 874]
  it('sees an app sized a status bar short', () => {
    expect(missing({ screen, inner: [402, 812], typing: false })).toBe(62)
  })
  it('is fine with the whole screen', () => {
    expect(missing({ screen, inner: [402, 874], typing: false })).toBe(0)
  })
  it('leaves a keyboard, a phone on its side and an iPad window alone', () => {
    expect(missing({ screen, inner: [402, 546], typing: true })).toBe(0)
    expect(missing({ screen, inner: [874, 402], typing: false })).toBe(0)
    expect(missing({ screen: [1024, 1366], inner: [600, 1300], typing: false })).toBe(0)
  })
})
