import { describe, expect, it } from 'vitest'
import { forgetAccount, lastLeague, readAccount, readArrangement, rememberLeague, saveAccount, saveArrangement, type Account } from './account'

const box = () => {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  } as Storage
}
const phone = () => ({ local: box(), session: box() })
const sam: Account = { id: '7', username: 'sam', name: 'Sam', avatar: null }

describe('signing in', () => {
  it('stays signed in, with the last league, after the app is closed', () => {
    const p = phone()
    saveAccount(sam, true, p)
    rememberLeague('123', p)
    const reopened = { ...p, session: box() }
    expect(readAccount(reopened)).toEqual(sam)
    expect(lastLeague(reopened)).toBe('123')
  })
  it("keeps your leagues' order until you sign out", () => {
    const p = phone()
    saveAccount(sam, true, p)
    saveArrangement({ pins: ['2'], order: ['3', '1'], smart: 'seed' }, p)
    expect(readArrangement({ ...p, session: box() })).toEqual({ pins: ['2'], order: ['3', '1'], smart: 'seed' })
    forgetAccount(p)
    expect(readArrangement(p)).toEqual({ pins: [], order: [] })
  })
  it('lasts one visit when not kept', () => {
    const p = phone()
    saveAccount(sam, false, p)
    rememberLeague('123', p)
    expect(readAccount(p)).toEqual(sam)
    expect(lastLeague(p)).toBe('123')
    const reopened = { ...p, session: box() }
    expect(readAccount(reopened)).toBeNull()
    expect(lastLeague(reopened)).toBeNull()
  })
  it('counts whoever used the app before signing in existed as signed in', () => {
    const p = phone()
    p.local.setItem('sleeper:username', 'sam')
    p.local.setItem('sleeper:userId', '7')
    expect(readAccount(p)).toMatchObject({ id: '7', username: 'sam' })
  })
  it('forgets everything about you on signing out, and nothing else', () => {
    const p = phone()
    saveAccount(sam, true, p)
    rememberLeague('123', p)
    p.local.setItem('myTeam:123', '4')
    p.local.setItem('projMode:v2', 'lab')
    forgetAccount(p)
    expect(readAccount(p)).toBeNull()
    expect(lastLeague(p)).toBeNull()
    expect(p.local.getItem('myTeam:123')).toBeNull()
    expect(p.local.getItem('projMode:v2')).toBe('lab')
  })
})
