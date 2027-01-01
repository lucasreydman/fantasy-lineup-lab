import { describe, expect, it } from 'vitest'
import { mergeFeeds } from '../../api/_lib/injuries'
import { gameStatus, mergeReports, parseEspnInjuries, parseNflReport, outIsOld, playChance, isLastPractice, readNote, readRuling, sleeperPractice, type InjuryReport } from '../../shared/whoPlays'
import type { MarketSnapshot } from '../../shared/market'
import { playerFlags } from './flags'
import { withReports } from './reports'
import type { Player } from './types'

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 11, 23, 22)
const report = (r: Partial<InjuryReport>): InjuryReport => ({
  espnId: 0, name: 'A B', team: 'JAX', pos: 'QB', status: null, practice: null, official: false, cleared: false, concussion: false, at: 0, ...r,
})

describe('readNote', () => {
  const practice = (t: string) => readNote(t).practice
  it('reads the practice in the wording ESPN uses', () => {
    expect(practice('Lawrence (concussion) was listed as a full participant in Wednesday\'s practice.')).toBe('full')
    expect(practice('Judkins (concussion) was listed as a full practice participant Wednesday.')).toBe('full')
    expect(practice('London (concussion) was listed as a limited participant in Wednesday\'s practice.')).toBe('limited')
    expect(practice('Watson (quadriceps) practiced in a limited capacity Wednesday.')).toBe('limited')
    expect(practice('Charbonnet (concussion) was listed as a non-participant for Tuesday\'s practice walkthrough, John Boyle of the Seahawks&#39; official site reports.')).toBe('none')
    expect(practice('Titans head coach Robert Saleh said that Tate (ankle) won\'t practice Wednesday.')).toBe('none')
    expect(practice('Burks (quadriceps) isn\'t on the field for Wednesday\'s practice.')).toBe('none')
    expect(practice('Henderson (illness) wasn\'t present for Wednesday\'s walkthrough practice.')).toBe('none')
    expect(practice('Smith (knee) isn\'t expected to practice Thursday.')).toBe('none')
    expect(practice('Butker (coach\'s decision) is inactive for Monday night\'s contest.')).toBeNull()
  })
  it('counts him as practicing when the note says so without saying how much', () => {
    expect(practice('Stevenson (knee) was present for practice Friday, Doug Kyed of the Boston Herald reports.')).toBe('limited')
    expect(practice('Marks (ankle) was present for Friday\'s practice.')).toBe('limited')
    expect(practice('Smith (ankle) returned to practice Friday.')).toBe('limited')
    expect(practice('Smith (ankle) is practicing Friday after sitting out Thursday\'s practice.')).toBe('limited')
    expect(practice('Smith (ankle) hopes to be back at practice Friday.')).toBeNull()
    expect(practice('Smith (ankle) was spotted at practice Friday working on a side field.')).toBeNull()
    expect(practice('The Cowboys signed Trigg from their practice squad. He returned to practice squad duty.')).toBeNull()
    expect(practice('Smith wasn\'t spotted during the media-access portion of Friday\'s practice.')).toBe('none')
    expect(practice('Samuel (shoulder) remained sidelined at practice Thursday.')).toBe('none')
  })
  it('takes the coach\'s word that he plays', () => {
    expect(readNote('Gibbs (ankle) is practicing Friday, and Lions coach Dan Campbell said the running back is "good to go" for Sunday\'s game against the Bears.')).toEqual({ practice: 'full', status: null, official: false })
    expect(readNote('Smith (ankle) isn\'t good to go for Sunday.').practice).toBeNull()
  })
  it('takes the latest practice when a note mentions two', () => {
    expect(practice('Smith (knee) was limited in practice Friday after missing practice Wednesday and Thursday.')).toBe('limited')
    expect(practice('Smith (knee) was upgraded from limited participant to full participant Friday.')).toBe('full')
  })
  it('does not take a box score for a practice report', () => {
    expect(practice('Smith (ankle) was limited to two catches in Sunday\'s loss.')).toBeNull()
  })
  it('reads whether he plays', () => {
    expect(readNote('Brown (knee) won\'t play Sunday against the Cardinals.').status).toBe('Doubtful')
    expect(readNote('Shough (shoulder) has been ruled out for the Saints\' Week 16 game.').status).toBe('Doubtful')
    expect(readNote('Vaki has cleared concussion protocol.').practice).toBe('full')
    expect(readNote('Smith (knee) will play Sunday.').practice).toBe('full')
  })
  it('is not fooled by the opposite, an open question, a missed practice or another player', () => {
    expect(readNote('Smith (knee) hasn\'t been ruled out for Sunday.').status).toBeNull()
    expect(readNote('Smith hasn\'t cleared the concussion protocol.').practice).toBeNull()
    expect(readNote('It\'s unclear whether Smith (knee) will play Sunday.').practice).toBeNull()
    expect(readNote('Smith (knee) is expected to miss Wednesday\'s practice.')).toMatchObject({ practice: 'none', status: null })
    expect(readNote('With Mason Rudolph expected to miss the rest of the regular season, Allar is poised to be the backup.').status).toBeNull()
  })
  it('knows the team\'s own designation from an in-game one', () => {
    expect(readNote('Smith (knee) is questionable for Sunday\'s game.').official).toBe(true)
    expect(readNote('Smith (knee) is questionable to return to Sunday\'s game.').official).toBe(false)
  })
})

describe('parseEspnInjuries', () => {
  const feed = (status: string, shortComment: string, hoursAgo = 2) => ({
    injuries: [{ displayName: 'New Orleans Saints', injuries: [{ status, date: new Date(NOW - hoursAgo * HOUR).toISOString(), shortComment, athlete: { displayName: 'T S', position: { abbreviation: 'PK' }, links: [{ href: 'https://www.espn.com/nfl/player/_/id/4360689/t-s' }] } }] }],
  })
  it('reads the player, and keeps the worse of status and note', () => {
    expect(parseEspnInjuries(feed('Out', 'S has been ruled out for Sunday.'), NOW)[0]).toMatchObject({ espnId: 4360689, team: 'NO', pos: 'K', status: 'Out' })
    expect(parseEspnInjuries(feed('Questionable', 'S won\'t play Sunday.'), NOW)[0].status).toBe('Doubtful')
    expect(parseEspnInjuries(feed('Active', 'Smith won\'t play Sunday, so S will start.'), NOW)[0].status).toBeNull()
  })
  it('ignores a note from last week', () => {
    expect(parseEspnInjuries(feed('Questionable', 'S was a full participant Wednesday.', 100), NOW)[0]).toMatchObject({ practice: null, status: 'Questionable' })
  })
})

const row = (name: string, pos: string, injury: string, prac: string, game: string) =>
  `<tr><td scope="row" tabindex="0"><a href="/players/x/"> ${name} </a></td><td>${pos}</td><td>${injury}</td><td>${prac}</td><td>${game}</td></tr>`
const team = (name: string, rows: string[] | null) =>
  `<div class="d3-o-section-sub-title"><span>${name}</span></div>${rows ? `<table class="d3-o-table"><thead><tr><th>Player</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : ''}`

describe('parseNflReport', () => {
  const NONE = 'Did Not Participate In Practice'
  const FULL = 'Full Participation in Practice'
  it('reads practice and game status, and clears whoever is left without one', () => {
    const out = parseNflReport(team('Seahawks', [row('Zach Charbonnet', 'RB', 'Concussion', NONE, 'Out'), row('Ja&#x27;Marr X', 'WR', 'Knee', FULL, '')]))
    expect(out).toMatchObject([
      { name: 'Zach Charbonnet', team: 'SEA', status: 'Out', practice: 'none', concussion: true, cleared: false },
      { name: "Ja'Marr X", team: 'SEA', status: null, practice: 'full', cleared: true },
    ])
  })
  it('clears nobody before the team posts game statuses', () => {
    expect(parseNflReport(team('Eagles', [row('A B', 'WR', '', FULL, '')]))[0].cleared).toBe(false)
  })
  it('does not hand a team with no table yet the next team\'s players', () => {
    const out = parseNflReport(team('Panthers', null) + team('49ers', [row('A B', 'WR', '', NONE, 'Questionable')]))
    expect(out).toMatchObject([{ team: 'SF', status: 'Questionable', official: true }])
  })
})

describe('merging', () => {
  it('takes the fresher practice and the worse status', () => {
    const nfl = report({ practice: 'limited', status: 'Questionable' })
    expect(mergeReports(report({ practice: 'full', at: NOW - 2 * HOUR }), nfl, NOW)).toMatchObject({ practice: 'full', status: 'Questionable' })
    expect(mergeReports(report({ practice: 'full', status: 'Out', at: NOW - 40 * HOUR }), nfl, NOW)).toMatchObject({ practice: 'limited', status: 'Out' })
  })
  it('makes one row a player, offense only', () => {
    const out = mergeFeeds(
      [report({ espnId: 5, name: 'Will Fuller V', practice: 'none', at: NOW }), report({ name: 'C D', pos: 'LB', practice: 'none' }), report({ name: 'E F' })],
      [report({ name: 'Will Fuller', status: 'Out' }), report({ name: 'G H', pos: 'WR', practice: 'full' })],
      NOW,
    )
    expect(out).toMatchObject([{ espnId: 5, practice: 'none', status: 'Out' }, { name: 'G H', practice: 'full' }])
    expect(out).toHaveLength(2)
  })
})

describe('the odds', () => {
  const q = (practice: InjuryReport['practice'], extra: Partial<InjuryReport> = {}, pos = 'WR', left = 24 * HOUR) =>
    playChance('Questionable', pos, report({ practice, ...extra }), left)
  it('matches the measured rates by the last practice', () => {
    expect([q('full'), q('limited'), q('none')]).toEqual([0.98, 0.8, 0.11])
    expect([q('full', {}, 'QB'), q('limited', {}, 'QB'), q('none', {}, 'QB')]).toEqual([0.95, 0.5, 0.07])
    expect(['full', 'limited', 'none'].map((x) => q(x as 'full', { concussion: true }))).toEqual([0.93, 0.35, 0.02])
    expect(['full', 'limited', 'none'].map((x) => q(x as 'full', { official: true }))).toEqual([0.89, 0.75, 0.5])
    expect([playChance('Questionable', 'QB', null, null), playChance('Questionable', 'RB', null, null)]).toEqual([0.52, 0.73])
  })
  it('reads less into a practice missed early in the week', () => {
    expect(q('none', {}, 'WR', 90 * HOUR)).toBe(0.5)
    expect(q('none', { concussion: true }, 'WR', 90 * HOUR)).toBe(0.25)
  })
  it('does not take Thursday\'s missed practice for the last one on Friday', () => {
    const missed = (last: boolean, left: number) => playChance('Questionable', 'RB', { practice: 'none', concussion: false, official: false, cleared: false, last }, left * HOUR)
    expect([missed(false, 49), missed(true, 49), missed(false, 40)]).toEqual([0.5, 0.11, 0.11])
    expect([isLastPractice({ practiceAt: NOW - 70 * HOUR }, NOW), isLastPractice({ practiceAt: NOW - 50 * HOUR }, NOW), isLastPractice({}, NOW)]).toEqual([false, true, false])
  })
  it('settles the rest by status', () => {
    expect([playChance(null, 'WR', null, null), playChance('Out', 'WR', null, null), playChance('Doubtful', 'WR', null, null)]).toEqual([1, 0, 0.02])
  })
  it('clears a player left without a designation, unless he did not practice', () => {
    expect([q('full', { cleared: true }), q('limited', { cleared: true }), q(null, { cleared: true })]).toEqual([0.98, 0.98, 0.98])
    expect([q('none', { cleared: true }), q('none', { cleared: true, concussion: true }, 'QB')]).toEqual([0.43, 0.43])
  })
  it('counts a worse status from elsewhere unless a book is pricing him', () => {
    expect(gameStatus('Questionable', 'Out', null, false)).toEqual({ status: 'Out', fromReport: true })
    expect(gameStatus('Questionable', 'Out', null, true)).toEqual({ status: 'Questionable', fromReport: false })
    expect(gameStatus(null, undefined, 'DOUBTFUL', false).status).toBe('Doubtful')
    expect(gameStatus('Out', null, null, false).status).toBe('Out')
  })
  it("reads Sleeper's own practice field", () => {
    expect(['Did Not Participate', 'Limited', 'Full', null].map(sleeperPractice)).toEqual(['none', 'limited', 'full', null])
  })
})

describe("an Out tag left over from the last game", () => {
  const kickoff = NOW + 5 * 24 * HOUR
  const old = (r: Partial<InjuryReport>, k = kickoff) => outIsOld('Out', report({ at: NOW - 12 * HOUR, ...r }), k, NOW)
  it('reads who is really out of the next one', () => {
    expect([
      "Head coach Kellen Moore said Monday that Shough (shoulder) won't play in Sunday's game in Atlanta.",
      'Patriots head coach Mike Vrabel said Monday that Maye (fibula) will not practice this week.',
      'Willis will undergo core muscle surgery and miss the final two games of the regular season.',
      'Monangai is expected to miss 2-to-4 weeks due to the left knee injury.',
      'out', 'inactive',
      "Coach Kevin Stefanski said Monday that London (concussion) is considered day-to-day as this coming Sunday's game approaches.",
      'Macdonald said Monday that he is "optimistic" Charbonnet (concussion) can play Sunday against the Panthers.',
      "Head coach Kyle Shanahan said Monday that he won't rule out Evans (Achilles) for the 49ers' Week 17 game.",
      'Tate could miss multiple weeks.',
    ].map(readRuling)).toEqual(['game', 'game', 'weeks', 'weeks', ...Array(6).fill(undefined)])
  })
  it('waits for word on this week, unless there already is some', () => {
    expect(old({})).toBe('waiting')
    expect(old({ ruled: 'game' })).toBeNull()
    // Said before his last game, that was the one it was about.
    expect(old({ ruled: 'game', at: NOW - 3 * 24 * HOUR })).toBe('waiting')
    expect(old({ ruled: 'weeks', at: NOW - 3 * 24 * HOUR })).toBeNull()
    expect(outIsOld('IR', undefined, kickoff, NOW)).toBeNull()
    expect(outIsOld('Out', undefined, null, NOW)).toBeNull()
  })
  it("goes by this week's practice once it's in, and by the tag once game statuses are due", () => {
    // Still last week's practice this far out.
    expect(old({ practice: 'limited' })).toBe('waiting')
    expect(old({ practice: 'limited' }, NOW + 90 * HOUR)).toBe('practiced')
    expect(old({ practice: 'none' }, NOW + 90 * HOUR)).toBe('waiting')
    expect(old({}, NOW + 48 * HOUR)).toBeNull()
  })
})

describe('withReports', () => {
  const p: Player = {
    id: '1', first: 'Zach', last: 'Charbonnet', pos: 'RB', positions: ['RB'], team: 'SEA', injury: 'Questionable', status: 'Active', practice: null,
    espnId: 9, rank: 1, bodyPart: 'Concussion', injuryNotes: null, injuryStart: null, practiceNote: null, newsUpdated: null,
  }
  const market: MarketSnapshot = {
    updatedAt: 0, season: '2026', week: 16, props: [], espn: [], sources: {} as MarketSnapshot['sources'],
    games: [{ home: 'SEA', away: 'LAR', kickoff: NOW + 48 * HOUR, spread: null, total: null, homeTT: null, awayTT: null, source: 'espn' }],
  }
  const players = new Map([[p.id, p]])
  const rows = [report({ espnId: 9, name: 'Zach Charbonnet', team: 'SEA', pos: 'RB', status: 'Questionable', practice: 'none' })]

  it('lays the odds over the player and leaves the map alone when nothing moved', () => {
    const out = withReports(players, rows, market, NOW)
    const dated = [{ ...rows[0], practiceAt: NOW }, ...rows.slice(1)]
    expect(withReports(players, dated, market, NOW).get('1')!.week).toMatchObject({ practice: 'none', plays: 0.02 })
    expect(out.get('1')!.week).toMatchObject({ status: 'Questionable', practice: 'none', plays: 0.25 })
    expect(withReports(out, rows, market, NOW)).toBe(out)
    // Off the report and untagged: nothing left to say.
    expect(withReports(new Map([['1', { ...out.get('1')!, injury: null }]]), [], market, NOW).get('1')!.week).toBeUndefined()
  })
  it("leaves out last week's practice and clearance until this week's are due", () => {
    const at = (hours: number) => withReports(new Map([['1', { ...p, practice: 'Limited' }]]), [{ ...rows[0], practice: 'full', cleared: true }], { ...market, games: [{ ...market.games[0], kickoff: NOW + hours * HOUR }] }, NOW).get('1')!.week
    expect(at(120)).toMatchObject({ practice: null, cleared: false, plays: 0.73 })
    expect(at(90)).toMatchObject({ practice: 'full', cleared: false, plays: 0.93 })
    expect(at(40)).toMatchObject({ practice: 'full', cleared: true, plays: 0.98 })
  })
  it('marks an Out tag from his last game, and shows it as one', () => {
    const early = { ...market, games: [{ ...market.games[0], kickoff: NOW + 5 * 24 * HOUR }] }
    const tagged = new Map([['1', { ...p, injury: 'Out' }], ['2', { ...p, id: '2', injury: 'Out', status: 'Injured Reserve', espnId: 8, last: 'Other' }]])
    const out = withReports(tagged, [{ ...rows[0], status: 'Out', at: NOW }], early, NOW)
    expect(out.get('1')!.week).toMatchObject({ status: 'Out', carried: true })
    expect(out.get('2')!.week?.carried).toBeUndefined()
    expect(playerFlags(out.get('1'), { currentWeek: 16, rosWeeks: [16], points: () => 5, proj: undefined })[0]).toMatchObject({
      level: 'warn', label: 'Out last game', detail: 'Concussion · not ruled out this week',
    })
    const soon = withReports(tagged, [{ ...rows[0], status: 'Out', at: NOW }], market, NOW).get('1')!
    expect(soon.week).toMatchObject({ status: 'Out', plays: 0 })
    expect(soon.week?.carried).toBeUndefined()
  })
  it("shows the reports' worse status without touching Sleeper's tag", () => {
    const out = withReports(players, [{ ...rows[0], status: 'Out' }], market, NOW).get('1')!
    expect(out.injury).toBe('Questionable')
    expect(playerFlags(out, { currentWeek: 16, rosWeeks: [16], points: () => 5, proj: undefined })[0]).toMatchObject({
      label: 'Ruled out', detail: 'Concussion · Sleeper still says Questionable',
    })
  })
})
