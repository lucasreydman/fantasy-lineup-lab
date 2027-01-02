import { SLOT_ELIGIBILITY } from './lineup'

const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
const FLEXES = ['FLEX', 'WRRB_FLEX', 'REC_FLEX']

export interface PosFilter {
  v: string
  label: string
  /** The positions it shows; null for everyone. */
  takes: string[] | null
}

/**
 * The position filter's choices: All, each position there is, then FLEX and SFLEX after the last position they take,
 * where the league has such a spot. FLEX takes whatever the league's own flex spots do.
 */
export function posFilters(slots: string[], positions: Iterable<string>): PosFilter[] {
  const there = [...new Set(positions)].sort((a, b) => (ORDER.indexOf(a) + 1 || 9) - (ORDER.indexOf(b) + 1 || 9))
  const out: PosFilter[] = there.map((p) => ({ v: p, label: p, takes: [p] }))
  const add = (name: string, spots: string[]) => {
    const takes = there.filter((p) => spots.some((s) => SLOT_ELIGIBILITY[s].includes(p)))
    if (takes.length) out.splice(out.findLastIndex((f) => f.takes!.some((p) => takes.includes(p))) + 1, 0, { v: name, label: name, takes })
  }
  add('FLEX', slots.filter((s) => FLEXES.includes(s)))
  add('SFLEX', slots.filter((s) => s === 'SUPER_FLEX'))
  return [{ v: 'ALL', label: 'All', takes: null }, ...out]
}
