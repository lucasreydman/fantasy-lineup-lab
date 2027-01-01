// Who plays this week: reading the practice reports and turning them into odds.
//
// CANONICAL COPY: fantasy-lineup-lab, shared/whoPlays.ts. Playcaller vendors this file byte
// for byte, so change it here first and copy it over whole. It has to stay pure: no imports,
// no fetch, no Node or DOM APIs. LF line endings.
//
// Two sources, because Sleeper's own practice field is blank most of the week, so a full
// participant and a player who hasn't practiced look the same there:
//   ESPN's injury feed: a dated note per player, minutes behind the beat reporters
//   NFL.com's injury report: the official practice status and, once it's out, game status

export type Practice = 'none' | 'limited' | 'full'

/** what the injury reports say about one player this week */
export interface InjuryReport {
  /** 0 = not known (NFL.com doesn't carry it) */
  espnId: number
  name: string
  team: string | null
  pos: string | null
  /** in Sleeper's words: Questionable, Doubtful, Out, IR, Sus */
  status: string | null
  /** his latest practice */
  practice: Practice | null
  /** the team itself has listed him Questionable for the game, not just a news site */
  official: boolean
  /** his team's game statuses are out and he doesn't have one */
  cleared: boolean
  concussion: boolean
  /** when it was reported; 0 = undated */
  at: number
  /** when `practice` was reported; missing if undated (NFL.com's page) */
  practiceAt?: number
  /** the week so far, a letter a practice day: N missed, L limited, F full, P practiced (a note that doesn't say how much), - not on his team's report, ? no word */
  days?: string
  /** his team's practice days this week: ["Wed", "Thu", "Fri"] */
  on?: string[]
  /** what the notes say about each day, as `days`: { Fri: 'P' } */
  marks?: Record<string, string>
  /** a coach or reporter says he'll play, and nothing since says otherwise */
  says?: { text: string; at: number }
  /** he didn't play in his team's last game */
  missed?: boolean
  /** the injuries whose odds differ */
  kind?: 'hamstring' | 'illness'
  /** the note itself says he won't play: the next `game`, or for `weeks` (see `outIsOld`) */
  ruled?: 'game' | 'weeks'
}

export interface PracticeInfo {
  practice: Practice | null
  concussion: boolean
  official: boolean
  cleared: boolean
  /** the practice is known to be the week's last (see `isLastPractice`) */
  last?: boolean
  days?: string
  on?: string[]
  says?: InjuryReport['says']
  missed?: boolean
  kind?: 'hamstring' | 'illness'
}

// ── teams ───────────────────────────────────────────────────────────────────

const TEAMS: Record<string, string> = {
  'Arizona Cardinals': 'ARI', 'Atlanta Falcons': 'ATL', 'Baltimore Ravens': 'BAL', 'Buffalo Bills': 'BUF',
  'Carolina Panthers': 'CAR', 'Chicago Bears': 'CHI', 'Cincinnati Bengals': 'CIN', 'Cleveland Browns': 'CLE',
  'Dallas Cowboys': 'DAL', 'Denver Broncos': 'DEN', 'Detroit Lions': 'DET', 'Green Bay Packers': 'GB',
  'Houston Texans': 'HOU', 'Indianapolis Colts': 'IND', 'Jacksonville Jaguars': 'JAX', 'Kansas City Chiefs': 'KC',
  'Los Angeles Chargers': 'LAC', 'Los Angeles Rams': 'LAR', 'Las Vegas Raiders': 'LV', 'Miami Dolphins': 'MIA',
  'Minnesota Vikings': 'MIN', 'New England Patriots': 'NE', 'New Orleans Saints': 'NO', 'New York Giants': 'NYG',
  'New York Jets': 'NYJ', 'Philadelphia Eagles': 'PHI', 'Pittsburgh Steelers': 'PIT', 'San Francisco 49ers': 'SF',
  'Seattle Seahawks': 'SEA', 'Tampa Bay Buccaneers': 'TB', 'Tennessee Titans': 'TEN', 'Washington Commanders': 'WAS',
}
const TEAM_ALIASES: Record<string, string> = { WSH: 'WAS', JAC: 'JAX', LA: 'LAR', OAK: 'LV', SD: 'LAC', STL: 'LAR' }

/** A full name, a nickname or another source's abbreviation, as Sleeper abbreviates it. */
export function teamAbbr(s: string | undefined | null): string | null {
  if (!s) return null
  if (TEAMS[s]) return TEAMS[s]
  const up = s.toUpperCase()
  if (TEAM_ALIASES[up]) return TEAM_ALIASES[up]
  if (Object.values(TEAMS).includes(up)) return up
  const hit = Object.entries(TEAMS).find(([full]) => full.toLowerCase().endsWith(s.toLowerCase()))
  return hit ? hit[1] : null
}

// ── ESPN's notes ────────────────────────────────────────────────────────────

/** an ESPN note older than this is about last week */
const NOTE_FRESH_MS = 72 * 3_600_000
/** a note this fresh is at least as current as NFL.com's page, which carries no date */
const NOTE_LEADS_MS = 20 * 3_600_000

const NOT = "(?:not|\\w+n['’]t)"
const PRACTICE = "(?:\\w+day['’]s )?(?:walkthrough )?practice(?! squad)"
/** "during the media-access portion of Friday's practice" */
const AT_PRACTICE = `(?:for|at|during|in) (?:[\\w-]+ ){0,5}?${PRACTICE}`
const DNP = new RegExp(
  [
    'non-?participant',
    '\\bDNP\\b',
    `\\b${NOT} (?:be |been )?(?:expected to |going to |set to |able to )?(?:appear to be )?(?:participat\\w*|practic\\w*|on the field)`,
    `\\b(?:miss|missed|missing) ${PRACTICE}`,
    `\\b(?:sat|sit|sitting|held) out (?:of )?${PRACTICE}`,
    `\\b${NOT} (?:present|spotted|seen) ${AT_PRACTICE}`,
    `\\b(?:sidelined|absent) (?:for|at|from|during) ${PRACTICE}`,
  ].join('|'),
  'i',
)
// Not "limited to two catches": that's a box score.
const LIMITED = /\blimited\b(?! to (?:just |only )?(?:\d|a |an |one|two|three|four|five|six|seven|eight|nine|ten))/i
const FULL = /\bfull (practice )?participant|full participation|practiced (in full|fully)|\bfull(y)? (in|at) (\w+day['’]s )?practice/i
/** He practiced, but the note doesn't say how much: counted as limited. */
const ATTENDED = new RegExp(
  [
    '\\b(?:is|was|been|be) (?:back )?practicing\\b',
    '\\bpracticed\\b',
    '\\b(?:will|expected to|set to) practice\\b(?! squad)',
    `\\b(?:present|spotted|on the field) ${AT_PRACTICE}`,
    `\\b(?:returned to|back at) ${PRACTICE}`,
  ].join('|'),
  'i',
)
/** There, but not practicing with the team. */
const ON_THE_SIDE = /\b(?:side field|off to the side|on the side|rehab\w*|street clothes|without (?:a |his )?helmet|not in uniform)\b/i
const WONT_PLAY = /(won['’]t|will not|not expected to|isn['’]t expected to|unlikely to) (play|suit up)\b|expected to miss (?!(\w+day['’]s )?(walkthrough )?practice)|ruled out for (\w+day|week \d|the \w+['’]? week)/i
const WILL_PLAY = /\b(will|expected to|set to|on track to) (play|suit up)\b|cleared (from )?(the )?(NFL['’]s )?concussion protocol|\bgood to go\b/i
// "hasn't been ruled out for Sunday", "hasn't cleared concussion protocol": the opposite of the words after it.
const NEGATED = /\b(not|\w+n['’]t|never)( yet| been| officially| fully){0,3} (ruled out|cleared|set to|on track to|(be )?good to go)\b/i
// "it's unclear whether he will play" decides nothing.
const UNDECIDED = /\b(if|whether|unless|until|unclear|uncertain|hopes?|hoping|hopeful|sure)\b/i

const MISSES_WEEKS = /\bmiss (?:the )?(?:(?:final|rest|remainder|remaining|multiple|several|at least)\b|(?:next )?\w+[- ](?:to[- ]\w+[- ])?(?:weeks|games))|\bout for the (?:season|year)|\b(?:will|set to|expected to) (?:undergo|have|require) [^.;]*surgery/i
const NO_PRACTICE_WEEK = /(?:won['’]t|will not|not expected to) practice (?:at all )?this week/i

/** Does an ESPN note say he's out of the next game, or out for weeks? A bare "out" is only last week's status. */
export function readRuling(text: string): 'game' | 'weeks' | undefined {
  const t = text.replace(/&#0?39;|&#x27;|&rsquo;/g, '’').replace(/\b[Ww]ith (?!Week\b|\w+day\b)(?=[A-Z])[^,.;]*/g, ' ')
  const says = (re: RegExp) => t.split(/[.;]\s+/).some((s) => re.test(s) && !NEGATED.test(s) && !UNDECIDED.test(s) && !/\b(?:could|may|might)\b/i.test(s))
  return says(MISSES_WEEKS) ? 'weeks' : says(WONT_PLAY) || says(NO_PRACTICE_WEEK) ? 'game' : undefined
}

const LETTER: Record<Practice, string> = { none: 'N', limited: 'L', full: 'F' }

/** what one ESPN note says about practice and Sunday */
export function readNote(text: string): { practice: Practice | null; status: string | null; official: boolean; plays?: true; day?: string; mark?: string } {
  const t = text
    .replace(/&#0?39;|&#x27;|&rsquo;/g, '’')
    // "With Mason Rudolph expected to miss the rest of the season, Allar ...": about someone else.
    .replace(/\b[Ww]ith (?!Week\b|\w+day\b)(?=[A-Z])[^,.;]*/g, ' ')
    // "limited Friday after missing practice Thursday", "upgraded from limited participant": the older practice.
    .replace(/\b(after|despite|following) (he |she |having |being |missing |sitting |not |practicing |logging )[^,.;]*/gi, ' ')
    .replace(/\bfrom (a )?(full|limited|non-?)[ -]?(practice )?(participa\w+)?/gi, ' ')
  // "questionable to return" is about a game already under way.
  const official = /(listed as |is |officially )questionable (for|to)\b(?! return)/i.test(t)
  const says = (re: RegExp) => t.split(/[.;]\s+/).some((s) => re.test(s) && !NEGATED.test(s) && !UNDECIDED.test(s))
  const practice: Practice | null =
    DNP.test(t) ? 'none' : FULL.test(t) ? 'full' : LIMITED.test(t) || (says(ATTENDED) && !ON_THE_SIDE.test(t)) ? 'limited' : null
  if (says(WONT_PLAY)) return { practice, status: 'Doubtful', official }
  // "is practicing Friday": the first day named, once any older practice has been taken out.
  const day = practice ? /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*day\b/.exec(t)?.[1] : undefined
  const seen = practice && { mark: practice === 'limited' && !LIMITED.test(t) ? 'P' : LETTER[practice], ...(day && { day }) }
  if (says(WILL_PLAY)) return { practice: 'full', status: null, official: false, plays: true, ...seen }
  return { practice, status: null, official, ...seen }
}

const ESPN_FEED_STATUS: Record<string, string> = {
  Out: 'Out', 'Injured Reserve': 'IR', Suspension: 'Sus', Doubtful: 'Doubtful', Questionable: 'Questionable',
}
const HARD_OUT = new Set(['Out', 'IR', 'PUP', 'Sus', 'COV', 'NA', 'DNR'])
const severity = (s: string | null | undefined) => (!s ? 0 : HARD_OUT.has(s) ? 3 : s === 'Doubtful' ? 2 : s === 'Questionable' ? 1 : 0)
const worse = (a: string | null, b: string | null) => (severity(b) > severity(a) ? b : a)

/** the parts read of site.api.espn.com/apis/site/v2/sports/football/nfl/injuries */
export interface EspnInjuries {
  injuries?: {
    displayName: string
    injuries?: {
      status: string
      date: string
      shortComment?: string
      athlete?: { displayName: string; position?: { abbreviation?: string }; links?: { href?: string }[] }
    }[]
  }[]
}

const dayIn = (at: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(at)
const kindOf = (injury: string): Pick<InjuryReport, 'kind'> => (/hamstring/i.test(injury) ? { kind: 'hamstring' } : /illness/i.test(injury) ? { kind: 'illness' } : {})

/** ESPN's injury feed, one report per player listed */
export function parseEspnInjuries(data: EspnInjuries, now: number): InjuryReport[] {
  const out: InjuryReport[] = []
  for (const t of data.injuries ?? []) for (const i of t.injuries ?? []) {
    if (!i.athlete) continue
    const pos = i.athlete.position?.abbreviation ?? null
    const at = Date.parse(i.date) || 0
    const text = i.shortComment ?? ''
    const note: ReturnType<typeof readNote> = now - at <= NOTE_FRESH_MS ? readNote(text) : { practice: null, status: null, official: false }
    const listed = ESPN_FEED_STATUS[i.status] ?? null
    const ruled = readRuling(text)
    out.push({
      espnId: Number(/\/id\/(\d+)/.exec(i.athlete.links?.[0]?.href ?? '')?.[1] ?? 0),
      name: i.athlete.displayName, team: teamAbbr(t.displayName), pos: pos === 'PK' ? 'K' : pos,
      // A player ESPN has down as active isn't the one a "won't play" in his note is about.
      status: listed ? worse(listed, note.status) : null,
      practice: note.practice, official: note.official, cleared: false,
      concussion: /concussion/i.test(text), at, ...(note.practice && { practiceAt: at }), ...(note.mark && { marks: { [note.day ?? dayIn(at)]: note.mark } }), ...(note.plays && { says: { text, at } }), ...kindOf(text), ...(ruled && { ruled }),
    })
  }
  return out
}

// ── NFL.com's report ────────────────────────────────────────────────────────

const cell = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#0?39;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** NFL.com's report page: one table per team, headed by the team's nickname */
export function parseNflReport(html: string): InjuryReport[] {
  const out: InjuryReport[] = []
  // Cut at the headings: a team that hasn't reported yet has no table, and must not take the next team's.
  for (const part of html.split(/sub-title"[^>]*>\s*<span>/).slice(1)) {
    const team = teamAbbr(cell(part.slice(0, part.indexOf('<'))))
    const table = /<table[\s\S]*?<\/table>/.exec(part)?.[0]
    if (!table) continue
    const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => cell(c[1]))).filter((c) => c.length >= 5)
    // once a team's game statuses are out, a player listed without one is cleared to play
    const posted = rows.some((c) => c[4])
    for (const [name, pos, injury, prac, game] of rows) {
      out.push({
        espnId: 0, name, team, pos,
        status: /^(Out|Doubtful|Questionable)$/i.test(game) ? game[0].toUpperCase() + game.slice(1).toLowerCase() : null,
        practice: /did not/i.test(prac) ? 'none' : /limited/i.test(prac) ? 'limited' : /full/i.test(prac) ? 'full' : null,
        official: /questionable/i.test(game), cleared: posted && !game, concussion: /concussion/i.test(injury), at: 0,
      })
    }
  }
  return out
}

// ── the teams' own reports ──────────────────────────────────────────────────

/** One player's line on his team's report. */
export interface PracticeRow {
  name: string
  team: string
  pos: string
  /** a letter a day so far, as `InjuryReport.days` */
  days: string
  /** the days practiced this week: ["Wed", "Thu", "Fri"] */
  on: string[]
  status: string | null
  cleared: boolean
  concussion: boolean
  /** listed only to say he was given the day off */
  rest: boolean
  kind?: 'hamstring' | 'illness'
}

const DAY_MARK: Record<string, string> = { DNP: 'N', LP: 'L', FP: 'F' }

/** A team site's injury report: a table for each side of the game, with a column for each practice day */
export function parseTeamReport(html: string): PracticeRow[] {
  const out: PracticeRow[] = []
  for (const part of html.split(/injury-report__club-name"[^>]*>/).slice(1)) {
    const team = teamAbbr(cell(part.slice(0, part.indexOf('<'))))
    const table = /<table[\s\S]*?<\/table>/.exec(part)?.[0]
    if (!team || !table) continue
    const on = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((h) => cell(h[1])).slice(3, -1)
    const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => cell(c[1]))).filter((c) => c.length === on.length + 4)
    // A day nobody has an entry for hasn't been reported yet.
    const done = on.filter((_, i) => rows.some((c) => DAY_MARK[c[3 + i]])).length
    const posted = rows.some((c) => /^(out|doubtful|questionable)$/i.test(c.at(-1)!))
    for (const c of rows) {
      const [name, pos, injury] = c
      const game = c.at(-1)!
      const rest = /\brest|personal|coach|not injury/i.test(injury) && !/knee|ankle|ham|calf|shoulder|groin|hip|foot|toe|back|quad|rib|chest|wrist|hand|elbow|concus|illness|achilles/i.test(injury)
      out.push({
        name, team, pos, on, rest, days: c.slice(3, 3 + done).map((d) => DAY_MARK[d] ?? '-').join(''),
        status: /^(out|doubtful|questionable)$/i.test(game) ? game[0].toUpperCase() + game.slice(1).toLowerCase() : null,
        cleared: posted && !/^(out|doubtful|questionable)$/i.test(game), concussion: /concussion/i.test(injury), ...kindOf(injury),
      })
    }
  }
  return out
}

const PRACTICED: Record<string, Practice> = { N: 'none', L: 'limited', P: 'limited', F: 'full' }

/** His week of practice laid over what ESPN and NFL.com say. The notes fill in days the team hasn't reported yet. */
export function withPractice(r: InjuryReport, p: PracticeRow | undefined): InjuryReport {
  if (!p) return r
  let days = p.days
  p.on.forEach((d, i) => {
    if (i >= days.length && r.marks?.[d]) days = days.padEnd(i, p.name === '*' ? '?' : '-') + r.marks[d]
  })
  const base = { ...r, status: worse(r.status, p.status), official: r.official || p.status === 'Questionable', cleared: r.cleared || p.cleared, concussion: r.concussion || p.concussion, ...(p.kind && { kind: p.kind }) }
  if (!days || p.rest) return p.rest ? { ...base, practice: null } : base
  return { ...base, days, on: p.on, practice: PRACTICED[days.at(-1)!] ?? r.practice }
}

/** a note older than this is about the last game */
const NOTES_MS = 5.5 * 24 * 3_600_000

/**
 * The week's notes on one player, which ESPN's feed keeps only the newest of: what each says about a day's practice, and
 * whether anyone has said he'll play. A missed practice or a "won't play" since takes that back.
 */
export function withNotes(r: InjuryReport, notes: { text: string; at: number }[], now = Date.now()): InjuryReport {
  const marks: Record<string, string> = {}
  let says: InjuryReport['says']
  for (const n of notes.filter((x) => now - x.at < NOTES_MS).sort((a, b) => a.at - b.at)) {
    const said = readNote(n.text)
    if (said.mark) marks[said.day ?? dayIn(n.at)] = said.mark
    if (said.plays) says = n
    else if (said.status || said.mark === 'N') says = undefined
  }
  return { ...r, marks: { ...marks, ...r.marks }, says: says ?? (notes.length ? undefined : r.says) }
}

/** one report per player: the newer practice status, the worse game status */
export function mergeReports(e: InjuryReport | undefined, n: InjuryReport | undefined, now = Date.now()): InjuryReport {
  if (!e || !n) return (e ?? n)!
  const lead = e.practice && now - e.at <= NOTE_LEADS_MS ? e : n.practice ? n : e
  return {
    ...e, practice: lead.practice, practiceAt: lead.practiceAt, concussion: e.concussion || n.concussion, official: e.official || n.official,
    status: worse(e.status, n.status), cleared: n.cleared,
  }
}

// ── the odds ────────────────────────────────────────────────────────────────

/** ESPN's fantasy injury status in Sleeper's words; anything else says nothing */
const ESPN_STATUS: Record<string, string> = {
  OUT: 'Out', INJURY_RESERVE: 'IR', SUSPENSION: 'Sus', DOUBTFUL: 'Doubtful', QUESTIONABLE: 'Questionable',
}

/**
 * The designation to plan this week on: Sleeper's, unless the injury reports (or, for a player
 * they don't list, ESPN's fantasy status) say worse. One of them always hears first, and
 * starting a player who sits costs more than benching one who plays. A book still taking bets
 * on him this week says the other source is the stale one.
 */
export function gameStatus(sleeper: string | null, report: string | null | undefined, espn: string | null | undefined, priced: boolean): { status: string | null; fromReport: boolean } {
  const other = report !== undefined ? report : ESPN_STATUS[espn ?? ''] ?? null
  if (!priced && severity(other) > severity(sleeper)) return { status: other, fromReport: true }
  return { status: sleeper, fromReport: false }
}

/** past this long before kickoff there is more practice to come, and a missed one says less */
const EARLY_MS = 60 * 3_600_000
/** the week's last practice report is out by this long before kickoff (Friday evening, for a Sunday game) */
const LAST_REPORT_MS = 44 * 3_600_000

/** Was this practice reported on the day of the week's last one? NFL.com's page has no date, so Thursday's stands there most of Friday. */
export const isLastPractice = (r: Pick<InjuryReport, 'practiceAt'> | undefined, kickoff: number | null | undefined) =>
  !!r?.practiceAt && !!kickoff && kickoff - r.practiceAt <= EARLY_MS

/** Odds by the latest practice: full, limited, missed. */
type Row = Record<Practice, number>
const row = (full: number, limited: number, none: number): Row => ({ full, limited, none })

/**
 * Before his team gives a game status: by how many practice days are left, whether he played his team's last game, and
 * whether he's a quarterback. Measured on regulars, whatever the status turned out to be. Day by day: the teams' own
 * 2026 reports, Weeks 1-16, all positions (skill players and the rest came out alike). After the last practice:
 * nflverse reports and snaps, 2019-2026.
 */
const WEEK_ODDS: Record<'early' | 'oneLeft' | 'done', { played: Row; missed: Row; qb: Row; qbMissed: Row; concussion: Row }> = {
  early: { played: row(0.97, 0.91, 0.46), missed: row(0.85, 0.73, 0.11), qb: row(0.97, 0.8, 0.07), qbMissed: row(0.67, 0.36, 0.02), concussion: row(0.95, 0.7, 0.26) },
  oneLeft: { played: row(0.97, 0.92, 0.2), missed: row(0.88, 0.74, 0.03), qb: row(0.98, 0.75, 0.02), qbMissed: row(0.67, 0.4, 0.01), concussion: row(0.9, 0.8, 0.06) },
  done: { played: row(0.98, 0.86, 0.15), missed: row(0.91, 0.59, 0.03), qb: row(0.96, 0.64, 0.07), qbMissed: row(0.66, 0.24, 0.01), concussion: row(0.93, 0.35, 0.02) },
}

/** `days`: a letter a practice day so far, N missed, L limited, F full, - not on the report. */
function weekOdds(days: string, of: number, pos: string | null, r: PracticeInfo): number {
  const at = days.at(-1)
  const before = days.at(-2)
  const qb = pos === 'QB'
  // Tagged, but not on his team's report: never listed, or dropped from it.
  if (at === '-') return /[NLPF]/.test(days) ? 0.97 : 0.8
  const practice: Practice = at === 'N' ? 'none' : at === 'L' || at === 'P' ? 'limited' : 'full'
  const left = of - days.length
  const t = WEEK_ODDS[left <= 0 ? 'done' : left === 1 ? 'oneLeft' : 'early']
  if (r.concussion) return t.concussion[practice]
  if (practice === 'none') {
    if (r.kind === 'illness' && !qb) return left <= 0 ? 0.5 : before === 'N' ? 0.5 : before ? 0.9 : 0.8
    // The first one he has missed: often a day off, or a knock that morning.
    if (before && before !== 'N' && before !== '?') return qb || r.missed ? 0.3 : left <= 0 ? 0.5 : before === '-' ? 0.8 : 0.6
    if (left <= 0 && /^N{3,}$/.test(days)) return qb ? 0.02 : r.missed ? 0.02 : 0.04
  }
  return (qb ? (r.missed ? t.qbMissed : t.qb) : r.missed ? t.missed : t.played)[practice]
}

/** Listed Questionable by his team, by the week's last practice. Same archive. */
const LISTED = { played: row(0.92, 0.81, 0.47), missed: row(0.84, 0.66, 0.33), qb: row(0.93, 0.57, 0.24), qbMissed: row(0.5, 0.33, 0.05) }

/**
 * Chance he plays this week's game. Doubtful: 0.02. Listed Questionable by his team: `LISTED`, with a hamstring lower
 * (0.69 limited, 0.32 missed) and an illness higher (0.76 missed). Cleared (his team's report is out and gives him no
 * status): 0.98, or 0.45 if he didn't practice (0.13 if he missed the last game too). Before that, `WEEK_ODDS`.
 * With no day-by-day report it goes by the latest practice alone: a missed one counts as the last only if it was
 * reported that day, or the last reports are due.
 */
/** A coach or reporter saying he'll play. Not measured: nobody keeps an archive of these. */
const SAID_TO_PLAY = 0.95

export function playChance(status: string | null, pos: string | null, r: PracticeInfo | null, untilKickoff: number | null): number {
  const odds = fromReports(status, pos, r, untilKickoff)
  return status === 'Questionable' && r?.says ? Math.max(odds, SAID_TO_PLAY) : odds
}

function fromReports(status: string | null, pos: string | null, r: PracticeInfo | null, untilKickoff: number | null): number {
  if (!status) return 1
  if (HARD_OUT.has(status)) return 0
  if (status === 'Doubtful') return 0.02
  if (status !== 'Questionable') return 1
  const qb = pos === 'QB'
  if (r?.cleared) return r.practice !== 'none' ? 0.98 : r.missed ? 0.13 : qb ? 0.29 : 0.45
  if (r?.official) {
    if (!r.practice) return qb ? 0.52 : 0.73
    if (!qb && r.kind === 'illness' && r.practice === 'none') return 0.76
    if (!qb && r.kind === 'hamstring') return row(0.75, r.missed ? 0.64 : 0.69, r.missed ? 0.25 : 0.32)[r.practice]
    return (qb ? (r.missed ? LISTED.qbMissed : LISTED.qb) : r.missed ? LISTED.missed : LISTED.played)[r.practice]
  }
  if (r?.days) return weekOdds(r.days, r.on?.length ?? 3, pos, r)
  if (!r?.practice) return qb ? 0.52 : 0.73
  const last = untilKickoff != null && untilKickoff <= (r.last ? EARLY_MS : LAST_REPORT_MS)
  return weekOdds(r.practice === 'none' ? 'N' : r.practice === 'limited' ? 'L' : 'F', last ? 1 : 3, pos, r)
}

/**
 * What a player his team lists Questionable scores if he does play, against his projection with the betting lines in:
 * 0.91 of it on 343 games in 2024-2026 (everyone not listed: 0.99), and 0.71 on the 36 who hadn't practiced. About half
 * of that is taken off.
 */
export const playingHurt = (status: string | null, r: Pick<PracticeInfo, 'official' | 'cleared'> | null, practice: Practice | null) =>
  status !== 'Questionable' || !r?.official || r.cleared ? 1 : practice === 'none' ? 0.85 : 0.95

/** a note this close to kickoff was written after his team's last game */
const SINCE_LAST_MS = 6.9 * 24 * 3_600_000
/** "out 2-4 weeks" is believed this long */
const WEEKS_MS = 21 * 24 * 3_600_000
/** the week's first practice reports are in by about here (Wednesday, for a Sunday game) */
const FIRST_REPORT_MS = 4 * 24 * 3_600_000

/**
 * Is an Out or Doubtful tag still about the last game? Every source leaves it up, and ESPN dates it
 * again, until the new week's reports: NFL.com's page for the new week starts as a copy of the old one.
 * Until this week's game statuses are due it only counts if a note since says he's out of this one too.
 * `practiced`: he's still tagged, but has practiced this week, which is what the odds should go by.
 */
export function outIsOld(status: string | null, r: Pick<InjuryReport, 'ruled' | 'at' | 'practice'> | undefined, kickoff: number | null | undefined, now: number): 'waiting' | 'practiced' | null {
  if ((status !== 'Out' && status !== 'Doubtful') || !kickoff || kickoff - now <= EARLY_MS) return null
  if (r?.ruled === 'weeks' && now - r.at < WEEKS_MS) return null
  if (r?.ruled === 'game' && kickoff - r.at < SINCE_LAST_MS) return null
  return kickoff - now < FIRST_REPORT_MS && (r?.practice === 'limited' || r?.practice === 'full') ? 'practiced' : 'waiting'
}

/** What of a report can be about this week's game: until practices and game statuses are due, the ones listed are last week's. */
export function thisWeeks(r: InjuryReport, kickoff: number | null | undefined, now: number): InjuryReport {
  const left = kickoff ? kickoff - now : 0
  if (left <= EARLY_MS) return r
  return { ...r, cleared: false, official: false, practice: r.days || practiceDue(kickoff, now) ? r.practice : null }
}

/** Can a practice listed now be this week's? */
export const practiceDue = (kickoff: number | null | undefined, now: number) => !kickoff || kickoff - now <= FIRST_REPORT_MS

/** Sleeper's own practice field, for when neither report lists him */
export function sleeperPractice(prac: string | null | undefined): Practice | null {
  const p = (prac ?? '').toLowerCase()
  return /did not|dnp|^out/.test(p) ? 'none' : /limited/.test(p) ? 'limited' : /full/.test(p) ? 'full' : null
}
