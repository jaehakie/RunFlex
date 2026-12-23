import type { WorkoutType } from '../core/types'
import { isHard } from '../core/workouts'

/** The forecast over one run, as the travel server reports it. */
export interface Weather {
  temperature: number
  /** Highest chance of rain during the run, in percent. */
  rain: number
  /** Strongest gusts during the run, in km/h. */
  gusts: number
  thunderstorm: boolean
  snow?: boolean
  feelsLike?: number
  snowDepthCm?: number
}

export type WeatherCode = 'thunderstorm' | 'ice' | 'heat-high' | 'heat' | 'cold-high' | 'cold' | 'wind-high' | 'wind' | 'rain'

/** `hold`: do not run outside. `ease`: run, but gently. `note`: something to prepare for. */
export interface WeatherAdvice { code: WeatherCode; level: 'hold' | 'ease' | 'note' }

// The thresholds are working assumptions for a recreational runner, recorded in
// docs/running-training-references.md. They only shape advice; they never change the plan by themselves.
const HEAT_NOTE = 27
const HEAT_EASE = 32
const COLD_NOTE = -5
const COLD_EASE = -15
const GUST_NOTE = 35
const GUST_EASE = 50
const RAIN_NOTE = 70

/** What the forecast means for the run, most serious first. */
export function weatherAdvice(weather: Weather): WeatherAdvice[] {
  const feels = weather.feelsLike ?? weather.temperature
  const advice: WeatherAdvice[] = []
  if (weather.thunderstorm) advice.push({ code: 'thunderstorm', level: 'hold' })
  if (weather.snow || ((weather.snowDepthCm ?? 0) >= 1 && weather.temperature <= 1)) advice.push({ code: 'ice', level: 'ease' })
  if (feels >= HEAT_EASE) advice.push({ code: 'heat-high', level: 'ease' })
  else if (feels >= HEAT_NOTE) advice.push({ code: 'heat', level: 'note' })
  if (feels <= COLD_EASE) advice.push({ code: 'cold-high', level: 'ease' })
  else if (feels <= COLD_NOTE) advice.push({ code: 'cold', level: 'note' })
  if (weather.gusts >= GUST_EASE) advice.push({ code: 'wind-high', level: 'ease' })
  else if (weather.gusts >= GUST_NOTE) advice.push({ code: 'wind', level: 'note' })
  if (weather.rain >= RAIN_NOTE && !weather.thunderstorm) advice.push({ code: 'rain', level: 'note' })
  const order = { hold: 0, ease: 1, note: 2 }
  return advice.sort((a, b) => order[a.level] - order[b.level])
}

/** True when a hard session should become an easy run in this weather. */
export function shouldEase(weather: Weather | null | undefined, type: WorkoutType): boolean {
  return Boolean(weather && isHard(type) && type !== 'long' && weatherAdvice(weather).some((item) => item.level !== 'note'))
}
