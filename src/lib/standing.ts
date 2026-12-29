// Where you stand in every league at once, for smart order outside the league picker (which works it out itself).

import type { Standing, Standings } from './arrange'
import { myLeagueStatus, type MyLeagueStatus } from './bracket'
import { beforeSeason, seasonOver, weekFor } from './season'
import { loadBrackets } from './settle'
import { getLeagueUsers, getRosters } from './sleeper'
import type { League, LeagueUser, NflState, Roster } from './types'

const STARTED = new Set(['in_season', 'post_season', 'complete'])
export const drafted = (l: League) => STARTED.has(l.status ?? '')
/** Leagues with games played: the ones worth a record and a playoff status. A drafted one is 'in_season' weeks before kickoff. */
export const hasStarted = (l: League, state: NflState) => drafted(l) && !beforeSeason(l, state)

/** Your status in a league right now, with the rosters and managers it was read from. */
export async function statusNow(l: League, userId: string, state: NflState): Promise<{ status: MyLeagueStatus | null; rosters: Roster[]; users: LeagueUser[] }> {
  const read = Promise.all([getRosters(l.league_id), getLeagueUsers(l.league_id)])
  const status = await myLeagueStatus(l, userId, weekFor(state, state.season), seasonOver(l, state), {
    getRosters: async () => (await read)[0],
    getLeagueUsers: async () => (await read)[1],
    getBrackets: (_, at) => loadBrackets(l, at),
  })
  const [rosters, users] = await read
  return { status, rosters, users }
}

/** Every league's standing, a few at a time. One that can't be read is left out. */
export async function loadStandings(leagues: League[], userId: string, state: NflState): Promise<Standings> {
  const out: Record<string, Standing> = {}
  const queue = leagues.filter((l) => hasStarted(l, state))
  const worker = async () => {
    for (let l = queue.shift(); l; l = queue.shift()) {
      const standing = await statusNow(l, userId, state).then((r) => r.status?.standing, () => undefined)
      if (standing) out[l.league_id] = standing
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return out
}
