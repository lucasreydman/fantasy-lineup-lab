import { rateWeather, type GameWeather, type Sky, type WeatherKind } from '../../shared/weather'

/**
 * How much less of their projection (Sleeper's, PPR) players scored than in good weather outdoors, in percent: 2021 to
 * 2026 Week 16, rounded to the nearest 5. Good weather is 615 games, bad wind 79, heavy rain 44, under 20°F only 16.
 * 0 is no clear difference.
 */
const LOST: Partial<Record<WeatherKind, { games: number; by: Record<string, number> }>> = {
  wind: { games: 79, by: { QB: 15, RB: 0, WR: 10, TE: 15, K: 10 } },
  rain: { games: 44, by: { QB: 20, RB: 15, WR: 15, TE: 20, K: 10 } },
  cold: { games: 16, by: { QB: 20, RB: 0, WR: 20, TE: 0, K: 20 } },
}

/** How much it matters to him: bad weather that hasn't cost his position anything is only worth knowing. */
export function weatherLevel(w: GameWeather, pos: string): 0 | 1 | 2 {
  const r = rateWeather(w)
  return !r ? 0 : r.level === 2 && LOST[r.kind]?.by[pos] === 0 ? 1 : r.level
}

const ROOF = { dome: 'Indoors', retractable: 'Retractable roof', canopy: 'Covered stadium' }
const HEAD: Record<WeatherKind, [some: string, bad: string]> = {
  roof: ['', ''], clear: ['Clear', ''], cloudy: ['Cloudy', ''],
  wind: ['Some wind', 'Strong wind'], rain: ['Light rain', 'Heavy rain'], snow: ['Snow', ''], cold: ['Cold', 'Bitter cold'],
}
const GROUP: Record<string, string> = { QB: 'quarterbacks', RB: 'running backs', WR: 'receivers', TE: 'tight ends', K: 'kickers' }

export const degrees = (f: number) => `${Math.round(f)}°F`

/** What goes beside the picture in a row: only what's worth knowing. */
export function weatherShort(w: GameWeather): string | null {
  const r = rateWeather(w)
  if (!r?.level || !w.sky) return null
  return { wind: r.level === 2 && w.sky.wind < 15 ? `${Math.round(w.sky.gust)} mph gusts` : `${Math.round(w.sky.wind)} mph`, rain: r.level === 2 ? 'heavy rain' : 'rain', snow: 'snow', cold: degrees(w.sky.temp), roof: null, clear: null, cloudy: null }[r.kind]
}

export function weatherTitle(w: GameWeather): string {
  if (w.roof) return ROOF[w.roof]
  const r = rateWeather(w)
  if (!r) return 'Outdoors, no forecast yet'
  return r.kind === 'clear' && w.sky?.night ? 'Clear night' : HEAD[r.kind][r.level === 2 ? 1 : 0]
}

/** The forecast itself, a fact at a time. */
export function skyFacts(sky: Sky): { label: string; value: string }[] {
  const wet = sky.snow >= 0.5 ? `${(sky.snow / 2.54).toFixed(1)} in of snow` : sky.rain >= 1 ? `${(sky.rain / 25.4).toFixed(2)} in of rain` : null
  const chance = sky.chance == null ? null : `${Math.round(sky.chance)}% chance`
  return [
    { label: 'Temperature', value: `${degrees(sky.temp)} (${Math.round(((sky.temp - 32) * 5) / 9)}°C)` },
    { label: 'Wind', value: `${Math.round(sky.wind)} mph, gusts to ${Math.round(sky.gust)}` },
    { label: 'Rain or snow', value: [wet, chance].filter(Boolean).join(', ') || 'None expected' },
  ]
}

/** What it has meant for players at his position. */
export function weatherMeans(w: GameWeather, pos: string): string {
  if (w.roof === 'retractable') return 'The roof can open, but teams only do that in good weather.'
  if (w.roof === 'canopy') return 'A fixed roof keeps the rain off. The sides are open, so there can be a breeze.'
  if (w.roof) return 'Nothing to worry about.'
  const r = rateWeather(w)
  if (!r) return 'Check back closer to kickoff.'
  if (!r.level) return 'Nothing to worry about.'
  if (r.kind === 'snow') return 'Snow on its own hasn’t hurt scoring, but there have only been ten snow games since 2021 to go by.'
  if (r.level === 1)
    return r.kind === 'wind'
      ? pos === 'QB' ? 'Quarterbacks have scored a little less in wind like this. Under 15 mph it hasn’t been worth benching anyone over.' : 'Under 15 mph, wind hasn’t been worth benching anyone over.'
      : r.kind === 'rain' ? 'Light rain hasn’t made a clear difference to scoring.' : 'Cold like this hasn’t made a clear difference to scoring.'
  const { games, by } = LOST[r.kind]!
  const group = GROUP[pos]
  if (!group) return 'Games in bad weather have averaged 39 points between the two teams, against 45 in good weather.'
  const few = games < 30 ? ' That’s a small sample, so don’t lean on it too much.' : ''
  const when = { wind: 'wind', rain: 'rain', cold: 'cold' }[r.kind as 'wind' | 'rain' | 'cold']
  return by[pos]
    ? `In ${when} like this, ${group} have scored about ${by[pos]}% less of their projection than in good weather (${games} games since 2021).${few}`
    : `In ${when} like this, ${group} have scored about the same as in good weather (${games} games since 2021).${few}`
}
