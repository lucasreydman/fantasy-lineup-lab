import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWeather, skyAt } from '../../api/_lib/weather'
import { rateWeather, type GameWeather, type Sky } from '../../shared/weather'
import { blendPlayer, buildBlendCtx } from './blend'
import { keepForecast } from './market'
import type { MarketSnapshot } from '../../shared/market'
import type { Player } from './types'
import { weatherHurts, weatherMeans, weatherShort, weatherTitle } from './weather'

const fair: Sky = { temp: 60, wind: 5, gust: 10, rain: 0, snow: 0, chance: 0, cloudy: false, night: false }
const at = (sky: Partial<Sky> | null, roof: GameWeather['roof'] = null): GameWeather => ({ home: 'BUF', away: 'MIA', kickoff: 0, roof, sky: sky && { ...fair, ...sky } })

describe('rating the weather', () => {
  it('names the worst of it', () => {
    const of = (sky: Partial<Sky>) => Object.values(rateWeather(at(sky))!).join(' ')
    expect([{}, { cloudy: true }, { wind: 12 }, { wind: 16 }, { wind: 8, gust: 31 }, { rain: 2 }, { rain: 5, wind: 20 }, { temp: 28 }, { temp: 12 }, { snow: 3, temp: 28 }].map(of)).toEqual([
      '0 clear', '0 cloudy', '1 wind', '2 wind', '2 wind', '1 rain', '2 rain', '1 cold', '2 cold', '1 snow',
    ])
    expect(rateWeather(at(null, 'dome'))).toEqual({ level: 0, kind: 'roof' })
    expect(rateWeather(at(null))).toBeNull()
  })
  it('says something beside a player only when it matters', () => {
    expect([at({}), at(null, 'dome'), at({ wind: 17.6 }), at({ wind: 12, gust: 34 }), at({ temp: 15 })].map(weatherShort)).toEqual([null, null, '18 mph', '34 mph gusts', '15°F'])
    expect(['QB', 'RB', 'DEF'].map((pos) => weatherHurts(at({ wind: 18 }), pos))).toEqual([true, false, false])
    expect(weatherTitle(at({ night: true }))).toBe('Clear night')
    expect(weatherMeans(at({ wind: 18 }), 'QB')).toContain('15% less')
    expect(weatherMeans(at({ wind: 18 }), 'RB')).toContain('about the same')
    expect(weatherMeans(at({ temp: 10 }), 'K')).toContain('small sample')
  })
})

describe('weather in the projections', () => {
  const points = (pos: string, sky: Partial<Sky> | null, week = 5) => {
    const p = { id: '1', first: 'A', last: 'B', pos, team: 'BUF', injury: null, status: 'Active', week: { plays: 1 } } as unknown as Player
    const market = { season: '2026', week: 5, games: [], props: [], espn: [], sources: {}, weather: [at(sky)] } as unknown as MarketSnapshot
    const r = blendPlayer(buildBlendCtx(market, null, new Map([['1', p]])), '1', p, week, { stats: { rec_yd: 50, rush_yd: 50 }, opponent: 'MIA' } as never, { rec_yd: 0.1, rush_yd: 0.1 })
    return [r.points, r.contrib.weather]
  }
  it('takes a little off catching in bad weather only, for the positions it has hurt', () => {
    expect([points('WR', { wind: 18 }), points('WR', { wind: 12 }), points('RB', { wind: 18 }), points('WR', null), points('WR', { wind: 18 }, 6)]).toEqual([
      [9.6, -0.4], [10, undefined], [10, undefined], [10, undefined], [10, undefined],
    ])
  })
  it('holds the last forecast from before kickoff', () => {
    const week = (wind: number, n = 5) => ({ season: '2026', week: n, games: [{ ...at({ wind }), kickoff: 100 }] })
    const wind = (kept: ReturnType<typeof week> | null, now: number) => keepForecast(week(18), kept, now).games[0].sky!.wind
    expect([wind(week(5), 50), wind(week(5), 150), wind(week(5, 4), 150), wind(null, 150)]).toEqual([18, 5, 18, 18])
  })
})

describe('reading the forecast', () => {
  const T0 = Date.UTC(2027, 0, 3, 18) / 1000
  const hours = (v: number[]) => [99, ...v, 99]
  const hourly = {
    time: [-1, 0, 1, 2, 3, 4].map((h) => T0 + h * 3600),
    temperature_2m: hours([30, 32, 34, 36]), precipitation: hours([1, 1, 1, 1]), precipitation_probability: hours([20, 80, 40, 10]), snowfall: hours([0.7, 0, 0, 0]),
    wind_speed_10m: hours([10, 12, 14, 16]), wind_gusts_10m: hours([20, 35, 22, 21]), cloud_cover: hours([90, 90, 90, 90]), is_day: [1, 1, 1, 0, 0, 0],
  }
  const sky = { temp: 33, wind: 13, gust: 35, rain: 3, snow: 0.7, chance: 80, cloudy: true, night: false }

  it('takes the four hours from kickoff, with melted snow left out of the rain', () => {
    expect(skyAt(hourly, (T0 + 300) * 1000)).toEqual(sky)
    expect(skyAt(hourly, (T0 + 7200) * 1000)).toBeNull() // runs past the end
    expect(skyAt({ ...hourly, wind_speed_10m: hourly.time.map(() => null) }, T0 * 1000)).toBeNull()
  })

  afterEach(() => void (vi.unstubAllGlobals(), vi.restoreAllMocks()))
  it('asks only about open-air stadiums, and keeps each answer with its game', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const event = (home: string, away: string, id: string, indoor = false) => ({
      date: '2027-01-03T18:00Z',
      competitions: [{ venue: { id, indoor }, competitors: [{ homeAway: 'home', team: { abbreviation: home } }, { homeAway: 'away', team: { abbreviation: away } }] }],
    })
    const asked: URL[] = []
    vi.stubGlobal('fetch', (url: string) => {
      if (url.includes('scoreboard'))
        return Promise.resolve(Response.json({ events: [event('DET', 'GB', '3727', true), event('DAL', 'NYG', '3687', true), event('BUF', 'MIA', '11938'), event('LAR', 'SEA', '7065'), event('NYJ', 'NE', '1'), event('WSH', 'PHI', '3719')] }))
      asked.push(new URL(url))
      return Promise.resolve(Response.json([{ hourly }, { hourly: { ...hourly, cloud_cover: hours([0, 0, 0, 0]) } }]))
    })
    const games = await fetchWeather('2026', 17)
    expect(games.map((g) => [g.home, g.roof, g.sky?.cloudy])).toEqual([
      ['DET', 'dome', undefined], ['DAL', 'retractable', undefined], ['BUF', null, true], ['LAR', 'canopy', undefined], ['NYJ', null, undefined], ['WAS', null, false],
    ])
    expect(asked.map((u) => u.searchParams.get('latitude'))).toEqual(['42.774,38.908'])
  })
})
