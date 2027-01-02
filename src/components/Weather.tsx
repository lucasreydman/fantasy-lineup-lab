import type { ReactNode } from 'react'
import { rateWeather, type GameWeather, type WeatherKind } from '../../shared/weather'
import { groupName, skyFacts, weatherCost, weatherHurts, weatherMeans, weatherShort, weatherTitle } from '../lib/weather'
import { percentOf } from '../lib/percent'
import { Columns, Line, Lines, More } from './Card'
import { signed, solid } from './ui'

const CLOUD = 'M4.6 10.2h6.6a2.6 2.6 0 0 0 .3-5.2 3.7 3.7 0 0 0-7-.6 2.9 2.9 0 0 0 .1 5.8z'
const ART: Record<WeatherKind | 'moon', ReactNode> = {
  roof: <path d="M1.5 12.5V9.2C1.5 6 4.4 3.5 8 3.5s6.5 2.5 6.5 5.7v3.3zM1.5 9.2h13M8 3.5v5.7" />,
  clear: <path d="M8 5.1a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8zM8 1.2v1.5M8 13.3v1.5M1.2 8h1.5M13.3 8h1.5M3.2 3.2l1 1M11.8 11.8l1 1M12.8 3.2l-1 1M4.2 11.8l-1 1" />,
  moon: <path d="M13.2 9.6A5.7 5.7 0 0 1 6.4 2.8a5.7 5.7 0 1 0 6.8 6.8z" />,
  cloudy: <path d={CLOUD} transform="translate(0 2)" />,
  wind: <path d="M1.5 6h8.2a2 2 0 1 0-1.9-2.6M1.5 8.6h11a1.9 1.9 0 1 1-1.8 2.5M1.5 11.2h5.3a1.6 1.6 0 1 1-1.5 2.1" />,
  rain: <path d={`${CLOUD}M5.4 12.2l-.8 2M8.4 12.2l-.8 2M11.4 12.2l-.8 2`} />,
  snow: <path d="M8 1.6v12.8M2.5 4.8l11 6.4M13.5 4.8l-11 6.4M6.3 2.6L8 4.2l1.7-1.6M6.3 13.4L8 11.8l1.7 1.6" />,
  cold: <path d="M6.3 9.3V3.2a1.7 1.7 0 0 1 3.4 0v6.1a3 3 0 1 1-3.4 0zM8 7v4.6" />,
}

function Art({ weather, size }: { weather: GameWeather; size: number }) {
  const r = rateWeather(weather)
  if (!r) return null
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block shrink-0 align-[-0.15em]">
      {ART[r.kind === 'clear' && weather.sky?.night ? 'moon' : r.kind]}
    </svg>
  )
}

/** Beside a player's opponent: a roof or the sky, with a word when there's something to know. Red only when it has hurt his position. */
export function WeatherMark({ weather, pos }: { weather: GameWeather | undefined; pos: string }) {
  const r = weather && rateWeather(weather)
  if (!weather || !r) return null
  const short = weatherShort(weather)
  return (
    <span className={`ml-1 whitespace-nowrap ${weatherHurts(weather, pos) ? 'font-semibold text-down' : short ? 'text-muted' : 'text-faint'}`}>
      <Art weather={weather} size={12} />
      {short ? <>{'\u00a0'}{solid(short)}</> : <span className="sr-only"> {weatherTitle(weather)}</span>}
    </span>
  )
}

/** On his card: the forecast for his game, and what weather like it has done to his position. */
export function WeatherReport({ weather, pos, taken }: { weather: GameWeather; pos: string; /** What his projection lost to it, in points and as a share. */ taken?: { points: number; share: number } }) {
  const hurts = weatherHurts(weather, pos)
  const cost = weatherCost(weather, pos)
  const group = groupName(pos)
  const Group = group && group[0].toUpperCase() + group.slice(1)
  return (
    <>
      <div className={`flex items-center gap-2 text-[15px] font-semibold ${hurts ? 'text-down' : ''}`}>
        <Art weather={weather} size={20} />
        {weatherTitle(weather)}
      </div>
      {weather.sky && (
        <div className="mt-3 rounded-xl bg-panel px-1 py-2.5">
          <Columns items={skyFacts(weather.sky).map((f) => ({ key: f.label, ...f }))} />
        </div>
      )}
      {cost === null || !group ? (
        <p className="mt-2.5 text-[13px] leading-relaxed text-pretty text-muted">{weatherMeans(weather, pos)}</p>
      ) : (
        <>
          <div className="mt-3">
            <Lines>
              <Line label={`${Group} have scored`} value={cost ? `${cost}% fewer points` : 'About the same'} tone={cost ? 'text-down' : ''} />
              {hurts && <Line label={'Taken off his projection'} value={taken ? `${percentOf(taken.share)} (${signed(taken.points, 1)})` : 'Nothing'} />}
            </Lines>
          </div>
          <More label="How we know">
            <p>{weatherMeans(weather, pos)}</p>
            {taken && <p>About half the usual drop is taken off, since forecasts can be wrong.</p>}
          </More>
        </>
      )}
    </>
  )
}
