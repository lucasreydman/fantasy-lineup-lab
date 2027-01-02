// Wire format of /api/market, shared by the Vercel functions (api/) and
// the client (src/). Every upstream is free and keyless: Pinnacle's guest API,
// Underdog's pick'em feed, ESPN's scoreboard + fantasy projections.

export type PropMarket =
  | 'pass_yds'
  | 'pass_tds'
  | 'pass_int'
  | 'pass_att'
  | 'pass_cmp'
  | 'rush_yds'
  | 'rush_att'
  | 'rec'
  | 'rec_yds'
  | 'rec_tgt'
  | 'rush_rec_yds' // shown on the player card only: its two halves set the projection
  | 'atd' // anytime touchdown (rush + rec), priced as a probability
  | 'kick_pts'

export interface GameLine {
  home: string // Sleeper team abbr
  away: string
  kickoff: number
  /** Home-relative: negative = home favored. */
  spread: number | null
  total: number | null
  /** Book's own team totals when offered (Pinnacle): used only for a game with no spread or total. */
  homeTT: number | null
  awayTT: number | null
  source: 'pinnacle' | 'espn'
}

export interface PropLine {
  name: string
  home: string
  away: string
  market: PropMarket
  /** Consensus (median) line; null for the anytime-TD market. */
  line: number | null
  /** De-vigged probability of the Over (or of "scores a TD" for atd). */
  overProb: number | null
  /** The American price as listed, for the anytime-TD market. */
  price?: number
  /** An anytime-TD price with no other side to it, as a probability with the book's margin still in. */
  asked?: number
  books: number
  sources: string[]
}

/** ESPN's weekly projection translated to Sleeper stat keys. */
export interface ExtProj {
  espnId: number
  name: string
  team: string | null
  pos: string | null
  /** Empty when ESPN lists him without a projection for the week. */
  stats: Record<string, number>
  /** ESPN's fantasy injury status: ACTIVE, QUESTIONABLE, OUT, INJURY_RESERVE, ... */
  status?: string | null
}

export interface SourceState {
  /** False when the latest read failed or came back empty; `count` rows of an older copy may still be in use. */
  ok: boolean
  count: number
  /** When the rows in use were read; null when there are none to use. */
  at?: number | null
  error?: string
}

export interface MarketSnapshot {
  updatedAt: number
  season: string
  /** The one week the books are pricing. */
  week: number
  games: GameLine[]
  props: PropLine[]
  espn: ExtProj[]
  sources: Record<'pinnacle' | 'underdog' | 'espnLines' | 'espnProj', SourceState>
}
