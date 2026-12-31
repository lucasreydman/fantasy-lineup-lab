import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPinnacle, fetchUnderdog } from '../../api/_lib/books'
import { fetchEspnLines, fetchEspnProjections } from '../../api/_lib/espn'
import { completedWeeks, weekCtx } from '../../api/_lib/sleeper'
import type { LiveSnapshot } from '../../shared/live'
import type { MarketSnapshot } from '../../shared/market'
// Pinnacle and ESPN: trimmed from what they sent on 2026-12-24. Underdog refuses this kind of
// request, so its part is written by hand to the shape the parser was built on.
import saved from './feeds.fixture.json'

const MIN = 60_000
/** Christmas Eve, a few hours before HOU @ PHI. */
const NOW = Date.UTC(2026, 11, 24, 20)

type Reply = unknown | (() => unknown)
const HANG = () => 'hang'
const status = (code: number) => () => new Response('no', { status: code })

const state = { week: 16, leg: 16, season: '2026', season_type: 'regular', previous_season: '2025' }
const schedule = [
  { week: 15, status: 'complete', date: '2026-12-17', home: 'LAC', away: 'SF' },
  { week: 16, status: 'pre_game', date: '2026-12-24', home: 'PHI', away: 'HOU' },
]

/** What each upstream answers, by a piece of its address; the first match wins. */
let feeds: Record<string, Reply> = {}
const healthy = (): Record<string, Reply> => ({
  '/state/nfl': state, '/schedule/': schedule,
  '/matchups': saved.pinMatchups, '/markets/': saved.pinMarkets,
  'pickem_search': { teams: [] }, 'over_under_lines': saved.underdog,
  '/scoreboard': saved.scoreboard, 'kona_player_info': saved.kona,
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.resetModules() // each test starts on a cold instance
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  // The real one doesn't run on the fake clock.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const c = new AbortController()
    setTimeout(() => c.abort(new DOMException('late', 'TimeoutError')), ms)
    return c.signal
  })
  feeds = healthy()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const key = Object.keys(feeds).find((k) => url.includes(k))
    if (!key) return Promise.reject(new Error(`unexpected ${url}`))
    const reply = feeds[key]
    const body = typeof reply === 'function' ? reply() : reply
    if (body !== 'hang') return Promise.resolve(body instanceof Response ? body : Response.json(body))
    return new Promise((_, no) => {
      const stop = () => no(init!.signal!.reason)
      if (init?.signal?.aborted) stop()
      init?.signal?.addEventListener('abort', stop)
    })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** The answer, and how long it took on the clock. */
async function timed(get: () => Promise<Response>) {
  const from = Date.now()
  let done: Response | null = null
  void get().then((r) => (done = r))
  while (!done && Date.now() - from < MIN) await vi.advanceTimersByTimeAsync(100)
  if (!done) throw new Error('still waiting after a minute')
  return { res: done as Response, ms: Date.now() - from }
}

describe('reading the feeds', () => {
  const near = (x: number) => expect.closeTo(x, 3)
  const parsers = {
    pinnacle: {
      read: fetchPinnacle, from: ['/matchups', '/markets/'],
      fields: ['id', 'type', 'units', 'participants', 'name', 'alignment', 'parent', 'category', 'special', 'description', 'startTime',
        'matchupId', 'period', 'side', 'prices', 'designation', 'participantId', 'points', 'price'],
      good: {
        games: [{ home: 'PHI', away: 'HOU', kickoff: Date.UTC(2026, 11, 25, 1, 15), spread: 7.5, total: 36, homeTT: 13.5, awayTT: 22.5, source: 'pinnacle' }],
        props: [{ name: 'Nico Collins', home: 'PHI', away: 'HOU', market: 'rec_yds', line: 51.5, overProb: near(0.457), books: 1, sources: ['pinnacle'] }],
      },
    },
    underdog: {
      read: fetchUnderdog, from: ['over_under_lines'],
      fields: ['appearances', 'match_id', 'match_type', 'player_id', 'games', 'home_team_id', 'abbreviated_title', 'players', 'first_name', 'last_name',
        'sport_id', 'over_under_lines', 'stat_value', 'status', 'options', 'choice', 'american_price', 'over_under', 'appearance_stat', 'appearance_id', 'stat'],
      good: [
        { name: 'Nico Collins', home: 'PHI', away: 'HOU', market: 'rec_yds', line: 52.5, overProb: 0.5, books: 1, sources: ['underdog'] },
        { name: 'Nico Collins', home: 'PHI', away: 'HOU', market: 'atd', line: null, overProb: near(0.382), price: 150, asked: near(0.4), books: 1, sources: ['underdog'] },
      ],
    },
    'ESPN lines': {
      read: () => fetchEspnLines('2026', 16), from: ['/scoreboard'],
      fields: ['events', 'date', 'competitions', 'competitors', 'homeAway', 'team', 'abbreviation', 'odds', 'spread', 'overUnder'],
      good: [
        { home: 'PHI', away: 'HOU', kickoff: Date.UTC(2026, 11, 25, 1, 15), spread: 7, total: 35.5, homeTT: null, awayTT: null, source: 'espn' },
        { home: 'LAC', away: 'SF', kickoff: Date.UTC(2026, 11, 18, 1, 15), spread: null, total: null, homeTT: null, awayTT: null, source: 'espn' },
      ],
    },
    'ESPN projections': {
      read: () => fetchEspnProjections('2026', 16), from: ['kona_player_info'],
      fields: ['players', 'player', 'id', 'fullName', 'proTeamId', 'defaultPositionId', 'injuryStatus', 'stats', 'statSourceId', 'scoringPeriodId', 'seasonId', '24', '53'],
      good: [
        {
          espnId: 3117251, name: 'Christian McCaffrey', team: 'SF', pos: 'RB', status: 'ACTIVE',
          stats: { rush_att: 13.85, rush_yd: 57.33, rush_td: 0.58, rec_yd: 41.81, rec_td: 0.22, rec: 4.61, rec_tgt: 5.9, fum_lost: 0.06 },
        },
        { espnId: 4360405, name: 'Jake Bobo', team: 'SEA', pos: 'WR', status: 'INJURY_RESERVE', stats: {} },
      ],
    },
  }
  for (const [name, p] of Object.entries(parsers)) {
    it(`${name}: a saved response, and no field of it renamed without notice`, async () => {
      expect(await p.read()).toEqual(p.good)
      for (const field of p.fields) {
        feeds = healthy()
        for (const url of p.from) feeds[url] = JSON.parse(JSON.stringify(feeds[url]).replaceAll(`"${field}":`, `"${field}_v2":`))
        const got = await (p.read() as Promise<unknown>).catch((e: Error) => e)
        expect(got, `${field} renamed`).not.toEqual(p.good)
      }
    })
  }

  it('takes the second Underdog path when the first is refused', async () => {
    feeds = { '/beta/v6/': status(426), ...feeds }
    expect(await fetchUnderdog()).toHaveLength(2)
  })
})

describe('the week being priced', () => {
  it('is the first with a game still to finish, whatever week Sleeper says', async () => {
    expect(await weekCtx()).toMatchObject({ season: '2026', week: 16, pairs: new Set(['PHI|HOU']), inSeason: true, soon: true })
    const early = Array.from({ length: 14 }, (_, i) => ({ week: i + 1, status: 'complete', home: 'PHI', away: 'HOU' }))
    feeds['/state/nfl'] = { ...state, week: 15 }
    feeds['/schedule/'] = [...early, ...schedule]
    expect((await weekCtx()).week).toBe(16)
  })
  it('has nothing coming up early in the week, once everything has kicked off, or in the offseason', async () => {
    const soon = async (game: object, season_type = 'regular') => {
      feeds['/state/nfl'] = { ...state, season_type }
      feeds['/schedule/'] = [{ ...schedule[1], week: season_type === 'off' ? 1 : 16, ...game }]
      return (await weekCtx()).soon
    }
    expect([await soon({}), await soon({ date: '2026-12-27' }), await soon({ status: 'in_game' }), await soon({}, 'off')]).toEqual([true, false, false, false])
  })
  it('counts finished weeks only', () => {
    expect([state, { ...state, season_type: 'post' }, { ...state, season_type: 'off' }].map(completedWeeks)).toEqual([15, 18, 0])
  })
})

describe('/api/market', () => {
  const market = async () => {
    const { GET } = await import('../../api/market')
    return async () => {
      const { res, ms } = await timed(GET)
      return { ms, status: res.status, body: (await res.json()) as MarketSnapshot }
    }
  }
  const failing = (s: MarketSnapshot) => Object.entries(s.sources).filter(([, x]) => !x.ok).map(([k]) => k)

  it('names every source that answers', async () => {
    const { body } = await (await market())()
    expect(failing(body)).toEqual([])
    expect(body.props.find((p) => p.market === 'rec_yds')).toMatchObject({ line: 52, books: 2 })
  })
  it('answers in time with any one source hung, and says which', async () => {
    const hosts = { pinnacle: ['/matchups', '/markets/'], underdog: ['pickem_search', 'over_under_lines'], espnLines: ['/scoreboard'], espnProj: ['kona_player_info'] }
    for (const [name, urls] of Object.entries(hosts)) {
      vi.resetModules()
      feeds = { ...healthy(), ...Object.fromEntries(urls.map((u) => [u, HANG])) }
      const { ms, body } = await (await market())()
      expect(ms, name).toBeLessThan(8_000)
      expect(failing(body)).toEqual([name])
      expect(body.sources[name as 'pinnacle'].error).toMatch(/timed out/)
    }
  })
  it('holds a source that goes quiet for half an hour, marked, then lets it go', async () => {
    const get = await market()
    await get()
    feeds['over_under_lines'] = { ...saved.underdog, over_under_lines: [] }
    vi.setSystemTime(NOW + 15 * MIN)
    let { body } = await get()
    expect(body.sources.underdog).toMatchObject({ ok: false, count: 2, at: NOW, error: expect.stringMatching(/nothing usable/) })
    expect(body.props.some((p) => p.market === 'atd')).toBe(true)
    vi.setSystemTime(NOW + 45 * MIN)
    ;({ body } = await get())
    expect(body.sources.underdog).toMatchObject({ ok: false, count: 0, at: null })
    expect(body.props.some((p) => p.market === 'atd')).toBe(false)
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^underdog: /))
  })
  it('keeps the game lines when only the props go missing, and says so', async () => {
    feeds['/matchups'] = saved.pinMatchups.slice(0, 1)
    const { body } = await (await market())()
    expect(body.games[0].source).toBe('pinnacle')
    expect(failing(body)).toEqual(['pinnacle'])
  })
  it('takes an empty board for an answer when no game is near', async () => {
    feeds['/schedule/'] = schedule.map((g) => ({ ...g, date: '2026-12-31' }))
    Object.assign(feeds, { '/matchups': [], '/markets/': [], 'over_under_lines': { ...saved.underdog, over_under_lines: [] }, '/scoreboard': {}, 'kona_player_info': {} })
    const { status: code, body } = await (await market())()
    expect([code, failing(body), body.props]).toEqual([200, [], []])
  })
})

describe('/api/live', () => {
  const live = async (week = 16) => {
    const { GET } = await import('../../api/live')
    return async () => {
      const { res, ms } = await timed(() => GET(new Request(`http://x/api/live?season=2026&week=${week}`)))
      return { ms, status: res.status, body: (await res.json()) as LiveSnapshot }
    }
  }
  it('stops serving a frozen scoreboard after two minutes, so the app can turn to Sleeper', async () => {
    const get = await live()
    expect((await get()).body.games).toMatchObject([{ home: 'PHI', state: 'pre', left: 1 }, { home: 'LAC', state: 'final', left: 0, homeScore: 21, awayScore: 31 }])
    feeds['/scoreboard'] = status(503)
    vi.setSystemTime(NOW + MIN)
    expect(await get()).toMatchObject({ status: 200, body: { updatedAt: NOW } })
    vi.setSystemTime(NOW + 3 * MIN)
    expect((await get()).status).toBe(502)
    feeds['/scoreboard'] = saved.scoreboard
    expect((await get()).status).toBe(200)
  })
  it('gives up on a hung scoreboard before the service worker reaches for its own old copy', async () => {
    feeds['/scoreboard'] = HANG
    expect(await (await live())()).toMatchObject({ status: 502, ms: expect.toSatisfy((ms: number) => ms < 8_000) })
  })
  it('keeps a finished week however old the copy is', async () => {
    feeds['/scoreboard'] = { events: saved.scoreboard.events.slice(1) }
    const get = await live(15)
    await get()
    feeds['/scoreboard'] = status(503)
    vi.setSystemTime(NOW + 600 * MIN)
    expect((await get()).status).toBe(200)
  })
  it('treats a week without games as a fault in season and as the truth out of it', async () => {
    feeds['/scoreboard'] = { events: [] }
    const get = await live()
    expect((await get()).status).toBe(502)
    vi.resetModules()
    feeds['/state/nfl'] = { ...state, season_type: 'off' }
    expect(await (await live())()).toMatchObject({ status: 200, body: { games: [] } })
  })
})
