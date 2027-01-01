// Wire format of /api/weather, and how a forecast is rated. Shared by the function (api/) and the client (src/).

export interface GameWeather {
  home: string // Sleeper team abbr
  away: string
  kickoff: number
  /** A roof over the field. `retractable` can be open, which teams only do in good weather. `canopy`: covered, with open sides. */
  roof: 'dome' | 'retractable' | 'canopy' | null
  /** The forecast over the four hours from kickoff. Null indoors, and when there isn't one yet. */
  sky: Sky | null
}

export interface Sky {
  /** Average, °F. */
  temp: number
  /** Average sustained wind and the strongest gust, mph. */
  wind: number
  gust: number
  /** Total rain, mm, and snow, cm. */
  rain: number
  snow: number
  /** The highest hourly chance of rain or snow, percent. */
  chance: number | null
  cloudy: boolean
  night: boolean
}

export type WeatherKind = 'roof' | 'clear' | 'cloudy' | 'wind' | 'rain' | 'snow' | 'cold'

export interface WeatherRating {
  /** 0: nothing to worry about, 1: worth knowing, 2: bad enough that passing games have suffered. */
  level: 0 | 1 | 2
  kind: WeatherKind
}

/**
 * The cutoffs were picked on 1,025 outdoor games, 2021 to 2026 Week 16, rated on the recorded weather
 * (README has the results). Snow alone isn't bad: scoring wasn't down in the ten games that had it.
 */
export function rateWeather({ roof, sky }: GameWeather): WeatherRating | null {
  if (roof) return { level: 0, kind: 'roof' }
  if (!sky) return null
  if (sky.rain >= 4) return { level: 2, kind: 'rain' }
  if (sky.wind >= 15 || sky.gust >= 30) return { level: 2, kind: 'wind' }
  if (sky.temp < 20) return { level: 2, kind: 'cold' }
  if (sky.snow >= 0.5) return { level: 1, kind: 'snow' }
  if (sky.wind >= 10) return { level: 1, kind: 'wind' }
  if (sky.rain >= 1) return { level: 1, kind: 'rain' }
  if (sky.temp < 32) return { level: 1, kind: 'cold' }
  return { level: 0, kind: sky.cloudy ? 'cloudy' : 'clear' }
}
