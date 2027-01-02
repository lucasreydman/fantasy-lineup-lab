import type { PropLine, PropMarket } from '../../shared/market'
import type { Detail } from './lazer'

/** One stat on a player's card: what he's projected for, and the book's line on it. */
export interface StatRow {
  key: string
  label: string
  /** Projected amount, or the chance (0 to 1) of an anytime touchdown. */
  proj: number
  chance?: boolean
  line?: PropLine
}

interface Def {
  label: string
  of: (s: Record<string, number>) => number
  market?: PropMarket
  chance?: boolean
}

const stat = (label: string, key: string, market?: PropMarket): Def => ({ label, of: (s) => s[key] ?? 0, market })

const DEFS = {
  pass_yd: stat('Passing yards', 'pass_yd', 'pass_yds'),
  pass_td: stat('Passing TDs', 'pass_td', 'pass_tds'),
  pass_cmp: stat('Completions', 'pass_cmp', 'pass_cmp'),
  pass_att: stat('Pass attempts', 'pass_att', 'pass_att'),
  pass_int: stat('Interceptions', 'pass_int', 'pass_int'),
  rush_att: stat('Carries', 'rush_att', 'rush_att'),
  rush_yd: stat('Rushing yards', 'rush_yd', 'rush_yds'),
  rec_tgt: stat('Targets', 'rec_tgt', 'rec_tgt'),
  rec: stat('Receptions', 'rec', 'rec'),
  rec_yd: stat('Receiving yards', 'rec_yd', 'rec_yds'),
  both: { label: 'Rush + rec yards', of: (s) => (s.rush_yd ?? 0) + (s.rec_yd ?? 0), market: 'rush_rec_yds' },
  // Expected touchdowns to the chance of at least one, the way LAZER reads the book's price.
  atd: { label: 'Anytime TD', of: (s) => 1 - Math.exp(-((s.rush_td ?? 0) + (s.rec_td ?? 0))), market: 'atd', chance: true },
  fgm: stat('Field goals', 'fgm'),
  xpm: stat('Extra points', 'xpm'),
  kick: { label: 'Kicking points', of: (s) => 3 * (s.fgm ?? 0) + (s.xpm ?? 0), market: 'kick_pts' },
  sack: stat('Sacks', 'sack'),
  int: stat('Interceptions', 'int'),
  fum_rec: stat('Fumbles recovered', 'fum_rec'),
} satisfies Record<string, Def>
type Key = keyof typeof DEFS

const RECEIVER: Key[] = ['rec_tgt', 'rec', 'rec_yd', 'rush_att', 'rush_yd', 'both', 'atd']
const ORDER: Record<string, Key[]> = {
  QB: ['pass_yd', 'pass_td', 'pass_cmp', 'pass_att', 'pass_int', 'rush_att', 'rush_yd', 'atd'],
  RB: ['rush_att', 'rush_yd', 'rec_tgt', 'rec', 'rec_yd', 'both', 'atd'],
  WR: RECEIVER,
  TE: RECEIVER,
  K: ['fgm', 'xpm', 'kick'],
  DEF: ['sack', 'int', 'fum_rec'],
}
/** A receiver's odd carry isn't worth three rows. */
const SIDE = new Set<Key>(['rush_att', 'rush_yd', 'both'])

/** The stats that matter at his position, each with the book's line when there is one. */
export function statRows(blend: Detail, pos: string): StatRow[] {
  const stats = blend.stats
  if (!stats) return []
  const receiver = pos === 'WR' || pos === 'TE'
  return (ORDER[pos] ?? []).flatMap((key) => {
    const def: Def = DEFS[key]
    const line = def.market && blend.market?.props?.[def.market]
    const proj = def.of(stats)
    if (!line && (proj < 0.005 || (receiver && SIDE.has(key) && (stats.rush_yd ?? 0) < 3))) return []
    return [{ key, label: def.label, proj, chance: def.chance, line }]
  })
}

const signedOdds = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** The book's side of a row: its line, and which way the price leans when it isn't close to even. A touchdown has its chance, to compare with ours, and its price. */
export function bookText({ line, chance }: StatRow): { main: string; note: string | null } | null {
  if (!line) return null
  const p = line.overProb
  if (chance) {
    if (p == null) return null
    const pct = `${Math.round(p * 100)}%`
    return line.price ? { main: pct, note: signedOdds(line.price) } : { main: pct, note: null }
  }
  if (line.line == null) return null
  const lean = p == null || Math.abs(p - 0.5) < 0.03 ? null : p > 0.5 ? `${Math.round(p * 100)}% over` : `${Math.round((1 - p) * 100)}% under`
  return { main: String(line.line), note: lean }
}

/** "−3.5", "+3.5" or "Even". */
export const spreadText = (spread: number) => (spread === 0 ? 'Even' : signedOdds(spread))

export const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/** "the highest", "4th highest", "6th lowest", "the lowest": counted from the nearer end. */
export function rankText({ at, of }: { at: number; of: number }): string {
  const [n, end] = at <= of / 2 ? [at, 'highest'] : [of - at + 1, 'lowest']
  return n === 1 ? `the ${end}` : `${ordinal(n)} ${end}`
}

const BOOK: Record<string, string> = { pinnacle: 'Pinnacle', underdog: 'Underdog', espn: 'DraftKings', draftkings: 'DraftKings', bovada: 'Bovada', kambi: 'Kambi' }
export const bookNames = (sources: string[]) => [...new Set(sources)].map((s) => BOOK[s] ?? s).join(' and ')
