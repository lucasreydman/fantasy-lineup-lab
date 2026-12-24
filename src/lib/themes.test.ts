/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { colorsOf, THEMES, TOKENS, type Token } from './themes'

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const light = (c: number[]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const over = (top: number[], under: number[], share: number) => top.map((v, i) => v * share + under[i] * (1 - share))

describe('color schemes', () => {
  it('has ten, each with every color', () => {
    expect(THEMES).toHaveLength(10)
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(10)
    for (const t of THEMES) {
      expect(t.colors.split(' ')).toHaveLength(TOKENS.length)
      expect(t.colors).toMatch(/^(#[0-9a-f]{6} ?)+$/)
    }
  })

  it.each(THEMES.map((t) => [t.name, t] as const))('%s: every text color reads on every panel', (_, t) => {
    const c = colorsOf(t)
    const text: Token[] = ['ink', 'muted', 'faint', 'brand', 'up', 'down', 'warn', 'qb', 'rb', 'wr', 'te', 'k', 'def', 'idp', 'them']
    const low = text.flatMap((k) =>
      (['bg', 'panel', 'panel-2', 'panel-3'] as const).filter((p) => contrast(rgb(c[k]), rgb(c[p])) < 4.49).map((p) => `${k} on ${p}`),
    )
    // A tag: its color on a tint of itself.
    for (const k of text.slice(3)) if (contrast(rgb(c[k]), over(rgb(c[k]), rgb(c.panel), 0.2)) < 4.49) low.push(`${k} tag`)
    if (contrast(rgb(c.bg), rgb(c.brand)) < 4.49) low.push('button')
    expect(low).toEqual([])
  })

  it('keeps Night Game the same as index.css', () => {
    const css = readFileSync('src/index.css', 'utf8')
    for (const [k, c] of Object.entries(colorsOf(THEMES[0]))) expect(css).toContain(`--color-${k}: ${c};`)
  })
})
