// KEPT FOR LAZER: its recorder reads this address in production. The app no longer calls it: LAZER's games come with their forecast.
// Don't remove or change it until LAZER reads the sources itself.
// GET /api/weather — roof or forecast for every game of the week being priced. Apart from
// /api/market, so a slow forecast never holds up the lines.

import { cached } from './_lib/cache.js'
import { currentWeek } from './_lib/sleeper.js'
import { fetchWeather } from './_lib/weather.js'

const MIN = 60_000

export async function GET() {
  try {
    const { season, week } = await currentWeek()
    const games = await cached(`weather-${season}-${week}`, 30 * MIN, 6 * 60 * MIN, () => fetchWeather(season, week))
    return Response.json({ season, week, games }, { headers: { 'cache-control': 'public, s-maxage=900, stale-while-revalidate=3600' } })
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 502 })
  }
}
