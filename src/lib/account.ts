import { UNARRANGED, type Arrangement, type Standings } from './arrange'
import { DEMO_ID } from './demoId'
import { getLeagues } from './sleeper'
import type { League, NflState } from './types'

/**
 * Who's using the app: their Sleeper profile. There's no password, because Sleeper's leagues are public to read and
 * the app can't change anything in them. Kept on this device until they sign out, or for this visit only.
 */
export interface Account {
  id: string
  /** What they typed to sign in. */
  username: string
  /** How Sleeper shows it, capitals and all. */
  name: string
  avatar: string | null
}

const KEY = 'account'
/** Opened on start-up when the address has no league: the installed app always starts at "/". */
const LAST_KEY = 'lastLeague'
/** The order you've put your leagues in. */
const ORDER_KEY = 'leagueOrder'
/** How your teams stood when last looked at, so smart order is right from the start. */
const STANDINGS_KEY = 'leagueStandings'
/** Your answer to "Which team is yours?" in a league. */
const MINE = 'myTeam:'
/** Where the username lived before there was signing in. */
const OLD = { name: 'sleeper:username', id: 'sleeper:userId' }

/** What you'd like to be called here, when it isn't your Sleeper name. */
const NICKNAME = 'nickname'

type Stores = { local: Storage; session: Storage }
const stores = (): Stores => ({ local: localStorage, session: sessionStorage })

/** Storage can be blocked: then the app just doesn't remember. */
function quietly<T>(fn: (s: Stores) => T, otherwise: T, given?: Stores): T {
  try {
    return fn(given ?? stores())
  } catch {
    return otherwise
  }
}

export const readAccount = (given?: Stores) =>
  quietly<Account | null>(
    (s) => {
      const saved = s.session.getItem(KEY) ?? s.local.getItem(KEY)
      if (saved) return JSON.parse(saved) as Account
      const id = s.local.getItem(OLD.id)
      const username = s.local.getItem(OLD.name)
      return id && username ? { id, username, name: username, avatar: null } : null
    },
    null,
    given,
  )

/** Your name in Lineup Lab: the one you picked, or Sleeper's. */
export const calledName = (a: Pick<Account, 'name'>, given?: Stores) => quietly((s) => s.session.getItem(NICKNAME) ?? s.local.getItem(NICKNAME), null, given) ?? a.name

/** Blank goes back to the Sleeper name. */
export const saveNickname = (name: string, given?: Stores) =>
  quietly(
    (s) => {
      const clean = name.trim().replace(/\s+/g, ' ')
      const store = visiting(s) ? s.session : s.local
      if (clean) store.setItem(NICKNAME, clean)
      else store.removeItem(NICKNAME)
    },
    undefined,
    given,
  )

/** Whether the sign-in is for this visit only. */
const visiting = (s: Stores) => s.session.getItem(KEY) !== null

/** Without `keep`, forgotten when the app or the browser tab is closed. */
export const saveAccount = (a: Account, keep: boolean, given?: Stores) =>
  quietly(
    (s) => {
      for (const k of [OLD.id, OLD.name, KEY]) s.local.removeItem(k)
      s.session.removeItem(KEY)
      ;(keep ? s.local : s.session).setItem(KEY, JSON.stringify(a))
    },
    undefined,
    given,
  )

/** A newer name or picture from Sleeper, kept wherever the sign-in is. */
export const updateAccount = (a: Account) => quietly((s) => saveAccount(a, !visiting(s), s), undefined)

/** Signs out: who you are, the league you had open and which teams were yours. */
export const forgetAccount = (given?: Stores) =>
  quietly(
    (s) => {
      for (const store of [s.local, s.session]) {
        for (const k of [KEY, LAST_KEY, ORDER_KEY, STANDINGS_KEY, NICKNAME, OLD.id, OLD.name]) store.removeItem(k)
        const mine = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k) => k?.startsWith(MINE))
        for (const k of mine) store.removeItem(k!)
      }
    },
    undefined,
    given,
  )

export const lastLeague = (given?: Stores) => quietly((s) => s.session.getItem(LAST_KEY) ?? s.local.getItem(LAST_KEY), null, given)

export const rememberLeague = (leagueId: string, given?: Stores) =>
  quietly((s) => leagueId !== DEMO_ID && (visiting(s) ? s.session : s.local).setItem(LAST_KEY, leagueId), undefined, given)

export const readArrangement = (given?: Stores) =>
  quietly<Arrangement>(
    (s) => {
      const { pins, order, smart } = JSON.parse(s.session.getItem(ORDER_KEY) ?? s.local.getItem(ORDER_KEY) ?? '{}') as Partial<Arrangement>
      return { pins: pins ?? [], order: order ?? [], ...(smart && { smart }) }
    },
    UNARRANGED,
    given,
  )

export const saveArrangement = (a: Arrangement, given?: Stores) => quietly((s) => (visiting(s) ? s.session : s.local).setItem(ORDER_KEY, JSON.stringify(a)), undefined, given)

export const readStandings = (given?: Stores) => quietly<Standings>((s) => JSON.parse(s.session.getItem(STANDINGS_KEY) ?? s.local.getItem(STANDINGS_KEY) ?? '{}') as Standings, {}, given)

export const saveStandings = (x: Standings, given?: Stores) => quietly((s) => (visiting(s) ? s.session : s.local).setItem(STANDINGS_KEY, JSON.stringify(x)), undefined, given)

/** Your leagues. Until a new season kicks off, last season's that haven't been renewed yet are listed too. */
export async function leaguesOf(userId: string, state: NflState): Promise<League[]> {
  const { season, previous_season: before } = state
  const now = (await getLeagues(userId, season)) ?? []
  if (!before || before === season || !['off', 'pre'].includes(state.season_type)) return now
  const renewed = new Set(now.map((l) => l.previous_league_id))
  const last = await getLeagues(userId, before).catch((e) => {
    // This season's leagues are still worth showing without last season's.
    if (now.length) return []
    throw e
  })
  return [...now, ...(last ?? []).filter((l) => !renewed.has(l.league_id))]
}
