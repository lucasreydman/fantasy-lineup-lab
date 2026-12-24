import { createContext, useContext } from 'react'
import { readPickId, pickName, VALUE_PER_POINT } from '../lib/dynasty'
import type { PickRef } from '../lib/history'
import { fmt1, signed } from './ui'

/** What trades are measured in: points above replacement this season, or a dynasty league's market value. */
export interface Unit {
  market: boolean
  /** How many of these one point is worth, for a threshold set in points. */
  per: number
  n: (x: number) => string
  /** With its sign. `whole`: no decimals, whatever the unit. */
  s: (x: number, whole?: boolean) => string
}
export const POINTS: Unit = { market: false, per: 1, n: fmt1, s: (x, whole) => signed(whole ? Math.round(x) : x, whole ? 0 : 1) }
const grouped = (x: number) => Math.round(Math.abs(x)).toLocaleString('en-US')
export const MARKET: Unit = {
  market: true,
  per: VALUE_PER_POINT,
  n: (x) => `${Math.round(x) < 0 ? '−' : ''}${grouped(x)}`,
  s: (x) => `${Math.round(x) > 0 ? '+' : Math.round(x) < 0 ? '−' : '±'}${grouped(x)}`,
}
export const UnitContext = createContext<Unit>(POINTS)
export const useUnit = () => useContext(UnitContext)

/** A draft pick, where a player's photo would be: its round. */
export const PickBadge = ({ round, size }: { round: number; size: number }) => (
  <span aria-hidden className="display inline-flex shrink-0 items-center justify-center rounded-full bg-panel-3 align-middle text-ink ring-1 ring-line" style={{ width: size, height: size, fontSize: size * 0.52 }}>
    {round}
  </span>
)
/** "2027 1st", with whose pick it was first when `owner` got it from someone else. */
export const pickLabel = (p: PickRef, nameOf: (id: number) => string, owner?: number) => (p.from === owner ? pickName(p) : `${pickName(p)} from ${nameOf(p.from)}`)
export const pickOf = (id: string) => readPickId(id)
