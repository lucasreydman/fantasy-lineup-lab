import { describe, expect, it, vi } from 'vitest'
import { labFromLink, plainError, readEntry } from './links'
import type { Team } from './types'

const teams = [1, 3, 5, 7].map((rosterId) => ({ rosterId }) as Team)
const none = { send: [], recv: [] }

describe('labFromLink', () => {
  it("opens as you, not as the link's team", () => {
    expect(labFromLink({ ...none, me: 3, vs: 5 }, teams, 7, 16)).toMatchObject({ me: 7, partner: 5 })
    expect(labFromLink({ ...none, me: 3 }, teams, 7, 16)).toMatchObject({ me: 7, partner: 1 })
    expect(labFromLink(none, teams, 1, 16)).toMatchObject({ me: 1, partner: 3 })
  })
  it('turns a trade sent to you around, so you are on the left', () => {
    expect(labFromLink({ me: 3, vs: 7, send: ['a'], recv: ['b', 'c'] }, teams, 7, 16)).toMatchObject({
      me: 7, partner: 3, send: ['b', 'c'], receive: ['a'],
    })
  })
  it('keeps your own trade, and one between two other teams, as sent', () => {
    const trade = { me: 3, vs: 5, send: ['a'], recv: ['b'] }
    const asSent = { me: 3, partner: 5, send: ['a'], receive: ['b'] }
    expect(labFromLink(trade, teams, 3, 16)).toMatchObject(asSent)
    expect(labFromLink(trade, teams, 7, 16)).toMatchObject(asSent)
  })
  it('copes with teams the league does not have', () => {
    expect(labFromLink({ ...none, me: 99, vs: 98 }, teams, 5, 16)).toMatchObject({ me: 5, partner: 1 })
    expect(labFromLink({ me: 99, vs: 7, send: ['a'], recv: [] }, teams, 7, 16)).toMatchObject({ me: 7, partner: 1, send: [], receive: ['a'] })
  })
  it('leaves out weeks already played', () => {
    const weeks = (from?: number, to?: number) => labFromLink({ ...none, from, to }, teams, 1, 16).horizon
    expect(weeks(1, 18)).toEqual({ start: 16, end: 18 })
    expect(weeks(1, 12)).toEqual({ start: 16, end: 16 })
    expect(weeks(17, 40)).toEqual({ start: 17, end: 18 })
    expect(weeks()).toEqual({ start: 16, end: 16 })
    expect(weeks(NaN, NaN)).toEqual({ start: 16, end: 16 })
  })
})

describe('readEntry', () => {
  const id = '900000000000000001'
  it('finds the league in an ID or a link', () => {
    for (const s of [id, ` ${id} `, `https://sleeper.com/leagues/${id}/matchup`, `sleeper.app/leagues/${id}`, `https://lab.example/?league=${id}&me=3`])
      expect(readEntry(s)).toEqual({ league: id })
  })
  it('takes anything else as a username', () => {
    expect(readEntry(' @some_user ')).toEqual({ user: 'some_user' })
    expect(readEntry('12345')).toEqual({ user: '12345' })
  })
  it('says so when a link has no league in it', () => {
    expect(readEntry('https://sleeper.com/i/AbCdEf')).toHaveProperty('problem')
    expect(readEntry('sleeper.com')).toHaveProperty('problem')
  })
})

describe('plainError', () => {
  it('says what went wrong', () => {
    expect(plainError(new Error('Sleeper request failed (503)'))).toBe('Sleeper is having trouble right now. Try again in a minute.')
    expect(plainError(new Error('Sleeper request failed (404)'))).toContain("doesn't have that league")
    expect(plainError(new TypeError('Failed to fetch'))).toContain('connection')
    expect(plainError(new Error('This league needs at least two rosters.'))).toBe('This league needs at least two rosters.')
    expect(plainError(new DOMException('signal timed out', 'TimeoutError'))).toBe('Sleeper is taking too long to answer. Try again.')
    expect(plainError("Sleeper's Week 17 projections are missing or incomplete")).toContain('Week 17')
    expect(plainError('LAZER answered 500')).toContain("LAZER's projections can't be loaded")
  })
  it('says so when the device is offline', () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect(plainError(new TypeError('Load failed'))).toBe("You're offline. Try again once you have a connection.")
    vi.unstubAllGlobals()
  })
  it('never shows technical text', () => {
    for (const raw of ["Unexpected token '<'", "Cannot read properties of undefined (reading 'x')", '/api/live unavailable (502)', 'week arrived damaged', ''])
      expect(plainError(new Error(raw))).toBe('Something went wrong. Try again in a minute.')
  })
})
