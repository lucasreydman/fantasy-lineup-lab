import { lastLeague, readAccount } from './account'
import { DEMO_ID } from './demoId'
import { loadLazer } from './lazer'
import { loadMarket } from './market'
import { loadReports } from './reports'
import { getLeague, getLeagueUsers, getPlayers, getRosters, getState, getUser } from './sleeper'

// What opening the app always needs, asked for before anything is drawn: the page and the answers load side by side
// instead of one after the other. Each is used once; whoever asks again gets a fresh one.

const FRESH = 20_000
type Early<T> = { at: number; p: Promise<T> } | undefined

const started = <T>(p: Promise<T>): Early<T> => {
  // Whoever uses it hears about a failure.
  p.catch(() => undefined)
  return { at: Date.now(), p }
}

const fetchBundle = (id: string) => Promise.all([getLeague(id), getRosters(id), getLeagueUsers(id)]).then(([league, rosters, users]) => ({ league, rosters, users }))

let state: Early<Awaited<ReturnType<typeof getState>>>
let bundle: Early<Awaited<ReturnType<typeof fetchBundle>>>
let bundleOf = ''
let user: Early<Awaited<ReturnType<typeof getUser>>>
let userOf = ''

/** The league the app is about to open: the address's, or the last one unless the picker was asked for. */
export const openingLeague = () => new URLSearchParams(location.search).get('league') ?? (history.state?.pick ? null : lastLeague())

export function startEarly() {
  state = started(getState())
  const id = openingLeague()
  if (id && id !== DEMO_ID) {
    bundleOf = id
    bundle = started(fetchBundle(id))
  }
  if (id) {
    getPlayers().catch(() => undefined)
    loadLazer().catch(() => undefined)
    loadMarket().catch(() => undefined)
    loadReports().catch(() => undefined)
  }
  const account = readAccount()
  if (account) {
    userOf = account.id
    user = started(getUser(account.id))
  }
}

/** The league being opened is in, or can't be had. */
export const openingLeagueIn = (): Promise<unknown> => bundle?.p ?? Promise.resolve()

const take = <T>(e: Early<T>) => (e && Date.now() - e.at < FRESH ? e.p : null)

export function firstState() {
  const p = take(state) ?? getState()
  state = undefined
  return p
}

export function leagueBundle(id: string) {
  const p = (bundleOf === id && take(bundle)) || fetchBundle(id)
  bundle = undefined
  return p
}

export function firstUser(id: string) {
  const p = (userOf === id && take(user)) || getUser(id)
  user = undefined
  return p
}
