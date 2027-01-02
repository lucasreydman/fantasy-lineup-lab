import { beforeEach, describe, expect, it, vi } from 'vitest'

const kept = new Map<string, string>()
beforeEach(() => {
  kept.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) })
})

describe('the players picked to compare', () => {
  it('are kept for each league, and a link comes first', async () => {
    const p = await import('./picked')
    p.openPicked('A')
    p.addPick('1')
    p.addPick('2')
    p.openPicked('B')
    expect(p.pickedNow().ids).toEqual([])
    p.openPicked('A')
    expect(p.pickedNow().ids).toEqual(['1', '2'])
    p.openPicked(null)
    p.openPicked('A', ['3', '3', '4', 'no-good', '5', '6', '7'])
    expect(p.pickedNow()).toMatchObject({ ids: ['3', '4', '5', '6'], before: ['1', '2'] })
    p.restorePicks()
    expect(p.pickedNow()).toMatchObject({ ids: ['1', '2'], before: null })
  })
  it('never lose anyone for a fifth: he waits until you say who goes', async () => {
    const p = await import('./picked')
    p.openPicked('A')
    for (const id of ['1', '2', '3', '4', '5']) p.addPick(id)
    expect(p.pickedNow()).toMatchObject({ ids: ['1', '2', '3', '4'], waiting: '5' })
    p.swapPick('2', '5')
    expect(p.pickedNow()).toMatchObject({ ids: ['1', '5', '3', '4'], waiting: null })
    p.clearPicks()
    expect(p.pickedNow()).toMatchObject({ ids: [], before: ['1', '5', '3', '4'] })
  })
})
