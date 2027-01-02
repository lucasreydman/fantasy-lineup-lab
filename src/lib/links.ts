import type { LabState } from '../components/Lab'
import { LAST_NFL_WEEK } from './season'
import type { Team } from './types'

/** What a link says about the trade lab. */
export interface LinkTrade {
  me?: number
  vs?: number
  send: string[]
  recv: string[]
  from?: number
  to?: number
}

/**
 * The trade lab as a link describes it, seen from `mine`. A trade you're part of opens with
 * you on the left, whoever sent it; one between two other teams stays as sent. Without a
 * trade, the left side is you. Weeks already played are left out.
 */
export function labFromLink(link: LinkTrade, teams: Team[], mine: number, currentWeek: number): LabState {
  const has = (id?: number) => (teams.some((t) => t.rosterId === id) ? id : undefined)
  let me = has(link.me)
  let partner = has(link.vs)
  let send = link.send
  let receive = link.recv
  if (partner === mine) {
    ;[me, partner] = [partner, me]
    ;[send, receive] = [receive, send]
  }
  if (me === undefined || !(send.length || receive.length)) me = mine
  if (partner === undefined || partner === me) partner = teams.find((t) => t.rosterId !== me)!.rosterId
  const week = (w: number | undefined, first: number) => Math.min(LAST_NFL_WEEK, Math.max(first, Math.floor(w || 0)))
  const start = week(link.from, currentWeek)
  return { me, partner, send, receive, horizon: { start, end: week(link.to, start) } }
}

/** What was typed or pasted into the one setup box. */
export type SetupEntry = { league: string } | { user: string } | { problem: string }

export function readEntry(text: string): SetupEntry {
  const s = text.trim()
  // Sleeper's league pages (sleeper.com/leagues/<id>/...), this app's own links, or the bare number.
  const league = s.match(/\/leagues?\/(\d{6,})/)?.[1] ?? s.match(/[?&]league=(\d{6,})/)?.[1] ?? s.match(/^\d{15,}$/)?.[0]
  if (league) return { league }
  if (/^[^@\s/]+@[^@\s]+$/.test(s)) return { problem: "That's an email address. Type your Sleeper username instead." }
  if (/[/\s]|^www\.|\.(com|app)$/i.test(s)) return { problem: "That link doesn't say which league. Paste your league page's address, or type your username." }
  return { user: s.replace(/^@/, '') }
}

/** Errors this app words itself, whole sentences already. */
const OURS = /^(This league needs|The games are over|LAZER's projections can't|LAZER has no projections)/

/** A failed load as a whole sentence that says what to do about it. Technical text never gets through: it means nothing to anyone. */
export function plainError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  if (OURS.test(text)) return text
  if (/request failed \(404\)|^League .* not found$/.test(text)) return "Sleeper doesn't have that league. Check the link or the ID."
  const nobody = text.match(/^No Sleeper user named "(.*)"$/)?.[1]
  if (nobody) return `Nobody on Sleeper has the username "${nobody}". Check the spelling, and that it isn't your team name.`
  const week = text.match(/^Sleeper's Week (\d+) projections are missing/)?.[1]
  if (week) return `Sleeper's projections for Week ${week} aren't complete yet. Try again in a few minutes.`
  if (/LAZER/.test(text)) return "LAZER's projections can't be loaded right now. Try again in a minute."
  const slow = /timed? ?out|abort/i.test(text)
  // What Chrome, Firefox and Safari say when there's no connection.
  const cut = /failed to fetch|networkerror|load failed|network connection/i.test(text)
  if ((slow || cut) && typeof navigator !== 'undefined' && navigator.onLine === false) return "You're offline. Try again once you have a connection."
  if (slow) return 'Sleeper is taking too long to answer. Try again.'
  if (cut) return "Couldn't connect. Check your connection and try again."
  if (/failed \(\d+\)/.test(text)) return 'Sleeper is having trouble right now. Try again in a minute.'
  return 'Something went wrong. Try again in a minute.'
}
