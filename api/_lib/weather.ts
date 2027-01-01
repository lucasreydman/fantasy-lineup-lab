// The week's stadiums (ESPN's scoreboard) and the forecast at each from kickoff (Open-Meteo: free, no key, CC BY 4.0).

import type { GameWeather, Sky } from '../../shared/weather.js'
import { getJson } from './cache.js'
import { teamAbbr } from './teams.js'

interface Scoreboard {
  events?: {
    date: string
    competitions: {
      venue?: { id?: string; indoor?: boolean }
      competitors: { homeAway: 'home' | 'away'; team: { abbreviation: string } }[]
    }[]
  }[]
}

// By ESPN's stadium id, since names get sold: every outdoor stadium used since 2022, neutral sites included.
const PLACE: Record<string, [lat: number, lon: number]> = {
  3622: [39.049, -94.484], 3628: [35.226, -80.853], 3673: [47.595, -122.332], 3679: [41.506, -81.7], 3712: [30.324, -81.637],
  3719: [38.908, -76.864], 3738: [42.091, -71.264], 3752: [40.447, -80.016], 3798: [44.501, -88.062], 3806: [39.901, -75.168],
  3810: [36.166, -86.771], 3814: [39.278, -76.623], 3839: [40.813, -74.074], 3874: [39.095, -84.516], 3883: [42.774, -78.787],
  3886: [27.976, -82.503], 3933: [41.862, -87.617], 3937: [39.744, -105.02], 3948: [25.958, -80.239], 4738: [37.403, -121.97],
  11938: [42.774, -78.792],
  // Abroad: Munich (twice), Paris, Mexico City (twice), Frankfurt, London (twice), Dublin, Berlin, São Paulo, Melbourne, Rio
  1775: [48.219, 11.625], 11930: [48.219, 11.625], 1781: [48.924, 2.36], 1850: [19.303, -99.15], 8219: [19.303, -99.15], 1875: [50.069, 8.645],
  2455: [51.556, -0.28], 5534: [51.604, -0.066], 4737: [53.361, -6.251], 7696: [52.515, 13.239], 8748: [-23.545, -46.474],
  9119: [-37.82, 144.983], 11931: [-22.912, -43.23],
}
/** Dallas, Atlanta, Arizona, Houston, Indianapolis. */
const RETRACTABLE = new Set(['3687', '5348', '3970', '3891', '3812'])
/** SoFi: ESPN has it as outdoors. */
const CANOPY = new Set(['7065'])

const HOUR = 3600
/** About how long a game lasts, in hourly readings. */
const SPAN = 4

interface Hourly {
  time: number[]
  temperature_2m: (number | null)[]
  precipitation: (number | null)[]
  precipitation_probability: (number | null)[]
  snowfall: (number | null)[]
  wind_speed_10m: (number | null)[]
  wind_gusts_10m: (number | null)[]
  cloud_cover: (number | null)[]
  is_day: (number | null)[]
}

const r1 = (x: number) => Math.round(x * 10) / 10

/** The hours from `kickoff` boiled down; null when the forecast doesn't reach that far. */
export function skyAt(h: Hourly, kickoff: number): Sky | null {
  const from = h.time.indexOf(Math.floor(kickoff / 1000 / HOUR) * HOUR)
  if (from < 0) return null
  const take = (k: Exclude<keyof Hourly, 'time'>) => h[k].slice(from, from + SPAN).filter((x): x is number => x != null)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const avg = (xs: number[]) => sum(xs) / xs.length
  const [temp, wind, gust, wet, snow] = [take('temperature_2m'), take('wind_speed_10m'), take('wind_gusts_10m'), take('precipitation'), take('snowfall')]
  if ([temp, wind, gust, wet, snow].some((xs) => xs.length < SPAN)) return null
  const chance = take('precipitation_probability')
  const cloud = take('cloud_cover')
  return {
    temp: r1(avg(temp)),
    wind: r1(avg(wind)),
    gust: r1(Math.max(...gust)),
    // Precipitation counts melted snow too, at 7 cm of snow to 10 mm of water.
    rain: r1(Math.max(0, sum(wet) - sum(snow) / 0.7)),
    snow: r1(sum(snow)),
    chance: chance.length ? Math.max(...chance) : null,
    cloudy: cloud.length > 0 && avg(cloud) > 50,
    night: take('is_day')[0] === 0,
  }
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export async function fetchWeather(season: string, week: number): Promise<GameWeather[]> {
  const data = await getJson<Scoreboard>(
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}`,
  )
  const games: { game: GameWeather; place: [number, number] | null }[] = []
  for (const ev of data.events ?? []) {
    const c = ev.competitions?.[0]
    const home = teamAbbr(c?.competitors.find((x) => x.homeAway === 'home')?.team.abbreviation)
    const away = teamAbbr(c?.competitors.find((x) => x.homeAway === 'away')?.team.abbreviation)
    const id = c?.venue?.id
    if (!c || !home || !away || !id) continue
    const roof = RETRACTABLE.has(id) ? 'retractable' : CANOPY.has(id) ? 'canopy' : c.venue?.indoor ? 'dome' : null
    const place = roof ? null : (PLACE[id] ?? null)
    if (!roof && !place) console.error(`weather: no location for stadium ${id}`)
    games.push({ game: { home, away, kickoff: Date.parse(ev.date), roof, sky: null }, place })
  }
  const outside = games.filter((g) => g.place)
  if (outside.length) {
    const times = outside.map((g) => g.game.kickoff)
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({
      latitude: outside.map((g) => g.place![0]).join(','),
      longitude: outside.map((g) => g.place![1]).join(','),
      hourly: 'temperature_2m,precipitation,precipitation_probability,snowfall,wind_speed_10m,wind_gusts_10m,cloud_cover,is_day',
      temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timeformat: 'unixtime',
      start_date: day(Math.min(...times)), end_date: day(Math.max(...times) + SPAN * HOUR * 1000),
    }).toString()
    const got = await getJson<{ hourly: Hourly } | { hourly: Hourly }[]>(url.href)
    const places = Array.isArray(got) ? got : [got] // one stadium comes back on its own
    if (places.length !== outside.length) throw new Error(`api.open-meteo.com sent ${places.length} places for ${outside.length}`)
    outside.forEach((g, i) => (g.game.sky = skyAt(places[i].hourly, g.game.kickoff)))
  }
  return games.map((g) => g.game)
}
