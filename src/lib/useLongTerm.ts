import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { isDynasty, loadLongTerm, type LongTerm } from './dynasty'
import type { League, Player, Team } from './types'

export interface LongTermState {
  dynasty: boolean
  /** Loaded, failed, or not needed: nothing more is coming. */
  settled: boolean
  /** Null in other leagues, while loading, and when the values couldn't be read. */
  data: LongTerm | null
}
const NONE: LongTermState = { dynasty: false, settled: true, data: null }
const LOADING: LongTermState = { dynasty: true, settled: false, data: null }

export const LongTermContext = createContext<LongTermState>(NONE)
/** What this league's players and picks are worth for the years ahead. */
export const useLongTerm = () => useContext(LongTermContext)

export function useLoadLongTerm(league: League | undefined, teams: Team[], players: Map<string, Player> | undefined, refresh: number): LongTermState {
  const [got, setGot] = useState<{ id: string; data: LongTerm | null } | null>(null)
  const dynasty = !!league && isDynasty(league)
  useEffect(() => {
    if (!dynasty || !players) return
    let on = true
    loadLongTerm(league, teams, (id) => players.get(id)?.pos ?? '?').then(
      (data) => on && setGot({ id: league.league_id, data }),
      // One already on screen stays there.
      () => on && setGot((cur) => (cur?.id === league.league_id ? cur : { id: league.league_id, data: null })),
    )
    return () => {
      on = false
    }
  }, [dynasty, league, teams, players, refresh])
  const id = league?.league_id
  return useMemo(() => (!dynasty ? NONE : got?.id !== id ? LOADING : { dynasty: true, settled: true, data: got!.data }), [dynasty, got, id])
}
