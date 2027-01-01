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

/** what one ESPN note says about practice and Sunday */
export function readNote(text: string): { practice: Practice | null; status: string | null; official: boolean } {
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
  if (says(WILL_PLAY)) return { practice: 'full', status: null, official: false }
  return { practice, status: null, official }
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

/** ESPN's injury feed, one report per player listed */
export function parseEspnInjuries(data: EspnInjuries, now: number): InjuryReport[] {
  const out: InjuryReport[] = []
  for (const t of data.injuries ?? []) for (const i of t.injuries ?? []) {
    if (!i.athlete) continue
    const pos = i.athlete.position?.abbreviation ?? null
    const at = Date.parse(i.date) || 0
    const text = i.shortComment ?? ''
    const note = now - at <= NOTE_FRESH_MS ? readNote(text) : { practice: null, status: null, official: false }
    const listed = ESPN_FEED_STATUS[i.status] ?? null
    const ruled = readRuling(text)
    out.push({
      espnId: Number(/\/id\/(\d+)/.exec(i.athlete.links?.[0]?.href ?? '')?.[1] ?? 0),
      name: i.athlete.displayName, team: teamAbbr(t.displayName), pos: pos === 'PK' ? 'K' : pos,
      // A player ESPN has down as active isn't the one a "won't play" in his note is about.
      status: listed ? worse(listed, note.status) : null,
      practice: note.practice, official: note.official, cleared: false,
      concussion: /concussion/i.test(text), at, ...(note.practice && { practiceAt: at }), ...(ruled && { ruled }),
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

/**
 * Chance he plays this week's game. Doubtful: 0.02 (n=161).
 * Listed Questionable by his team: 0.73 (QB 0.52); by the week's last practice, none 0.50,
 * limited 0.75, full 0.89.
 * Only tagged by the apps, before the team gives a game status, the practice report is the
 * tell. Measured on nflverse injury reports and snap counts, 2019-2026, regulars only, whatever
 * the status turned out to be: full 0.98 (n=2446; QB 0.95), limited 0.80 (n=1572; QB 0.50), none
 * 0.11 (n=1446; QB 0.07); with a concussion full 0.93 (n=141), limited 0.35 (n=66), none 0.02
 * (n=148). Those are the week's last practice. The archive doesn't keep the earlier ones, so a
 * practice missed earlier in the week is a judgement call, not a measurement: 0.5, or 0.25 with a
 * concussion.
 * His team's report is out and gives him no designation (`cleared`), same data: 0.983 after a full
 * practice, 0.977 after a limited one, 0.426 (n=94) if he didn't practice.
 */
export function playChance(status: string | null, pos: string | null, r: PracticeInfo | null, untilKickoff: number | null): number {
  if (!status) return 1
  if (HARD_OUT.has(status)) return 0
  if (status === 'Doubtful') return 0.02
  if (status !== 'Questionable') return 1
  const qb = pos === 'QB'
  if (r?.cleared) return r.practice === 'none' ? 0.43 : 0.98
  if (!r?.practice) return qb ? 0.52 : 0.73
  if (r.official) return r.practice === 'none' ? 0.5 : r.practice === 'limited' ? (qb ? 0.52 : 0.75) : 0.89
  if (r.practice === 'none') {
    if (untilKickoff == null || untilKickoff > (r.last ? EARLY_MS : LAST_REPORT_MS)) return r.concussion ? 0.25 : 0.5
    return r.concussion ? 0.02 : qb ? 0.07 : 0.11
  }
  if (r.concussion) return r.practice === 'full' ? 0.93 : 0.35
  return r.practice === 'full' ? (qb ? 0.95 : 0.98) : qb ? 0.5 : 0.8
}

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
  return { ...r, cleared: false, official: false, practice: practiceDue(kickoff, now) ? r.practice : null }
}

/** Can a practice listed now be this week's? */
export const practiceDue = (kickoff: number | null | undefined, now: number) => !kickoff || kickoff - now <= FIRST_REPORT_MS

/** Sleeper's own practice field, for when neither report lists him */
export function sleeperPractice(prac: string | null | undefined): Practice | null {
  const p = (prac ?? '').toLowerCase()
  return /did not|dnp|^out/.test(p) ? 'none' : /limited/.test(p) ? 'limited' : /full/.test(p) ? 'full' : null
}
