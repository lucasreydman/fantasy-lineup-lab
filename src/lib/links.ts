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

/** A failed load, in words that say what to do about it. */
export function plainError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  if (/\(404\)|not found/.test(text)) return "Sleeper doesn't have that league. Check the link or the ID."
  const nobody = text.match(/^No Sleeper user named "(.*)"$/)?.[1]
  if (nobody) return `Nobody on Sleeper has the username "${nobody}". Check the spelling, and that it isn't your team name.`
  const status = text.match(/request failed \((\d+)\)/)?.[1]
  if (status) return `Sleeper isn't answering right now (error ${status}).`
  // What Chrome, Firefox and Safari say when there's no connection.
  if (/failed to fetch|networkerror|load failed/i.test(text)) return "Couldn't reach Sleeper. Check your connection."
  return text
}
