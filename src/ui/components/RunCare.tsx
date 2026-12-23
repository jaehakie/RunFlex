import { CloudSun, Plane } from 'lucide-react'
import { useEffect, useState } from 'react'
import { contextOf } from '../../core/engine'
import { minimumRunMin } from '../../core/rules'
import { DAY_MIN, MIN } from '../../core/time'
import type { Workout } from '../../core/types'
import { travelCare } from '../../data/travelAdvice'
import { shouldEase, weatherAdvice, type Weather } from '../../data/weatherAdvice'
import type { Ui } from '../App'
import { integrationJson } from '../state/calendar'
import { Note } from './ScreenLayout'
import { tripAt, type Point } from '../state/travel'
import { adviceText } from '../text/weatherText'

const FORECAST_DAYS = 14

/** Length of the easy run a hard session is swapped for. */
function easyMinutes(ui: Ui, workout: Workout): number {
  const profile = contextOf(ui.state).profile
  return Math.max(minimumRunMin(profile, 'easy'), Math.min(workout.durationMin, profile.typicalEasyMin))
}

/** Opens a proposal that turns the workout into an easy run. Nothing changes until the runner applies it. */
export function EaseButton({ ui, workout }: { ui: Ui; workout: Workout }) {
  const { lang, t } = ui
  const minutes = easyMinutes(ui, workout)
  return <button type="button" className="secondary" onClick={() => {
    ui.dispatch({ type: 'open-workout-editor', workoutId: workout.id })
    ui.dispatch({ type: 'edit', workoutId: workout.id, workoutType: 'easy', durationMin: minutes })
    ui.navigate(ui.destination ? 'travel-plan' : 'coach')
  }}>{lang === 'ko' ? `${t.workout.easy} ${t.min(minutes)}으로 바꾸기` : `Switch to a ${t.min(minutes)} easy run`}</button>
}

const canChange = (ui: Ui, workout: Workout) => !ui.state.pending && workout.status === 'planned' && workout.start !== null && workout.start >= ui.state.now

/** Advice for a hard session on the day of arrival or while the body clock is still shifting. */
export function TravelCareNote({ ui, workout }: { ui: Ui; workout: Workout }) {
  const ko = ui.lang === 'ko'
  const care = travelCare(workout, ui.trips, ui.state.scenario.profile.homeZone)
  if (!care) return null
  const name = ui.t.workout[workout.type]
  return <>
    <Note icon={Plane} warm>{care === 'arrival'
      ? (ko ? `도착하는 날이에요. 이동으로 피곤할 수 있으니 ${name} 대신 가볍게 달리는 걸 권해요.` : `This is your arrival day. Travel is tiring, so an easy run is a better fit than the ${name.toLowerCase()}.`)
      : (ko ? `시차에 적응하는 중이에요. 도착 후 이틀은 ${name} 대신 가볍게 달리는 걸 권해요.` : `Your body clock is still adjusting. For two days after arriving, run easy instead of the ${name.toLowerCase()}.`)}</Note>
    {canChange(ui, workout) && <EaseButton ui={ui} workout={workout} />}
  </>
}

/** Where the run happens: the trip it falls in, the place being viewed, or the runner's home area. */
function runPoint(ui: Ui, workout: Workout): Point | undefined {
  const trip = workout.start === null ? undefined : tripAt(ui.trips, workout.start)
  return trip?.destination.point ?? ui.destination?.point ?? ui.prefs.home?.point
}

/**
 * The forecast for a run in one line. With `quiet` it stays hidden unless the weather calls for
 * something, so a mild day adds nothing to the screen.
 */
export function RunWeather({ ui, workout, quiet = false }: { ui: Ui; workout: Workout; quiet?: boolean }) {
  const { lang } = ui
  const ko = lang === 'ko'
  const point = runPoint(ui, workout)
  const start = workout.start
  const now = Date.now()
  const inRange = start !== null && start > now - DAY_MIN * MIN && start < now + FORECAST_DAYS * DAY_MIN * MIN
  const query = point && inRange && ui.online ? new URLSearchParams({ lat: String(point[0]), lon: String(point[1]), start: String(start), duration: String(workout.durationMin) }).toString() : ''
  const [found, setFound] = useState<{ query: string; weather: Weather | null }>()
  useEffect(() => {
    if (!query) return
    const request = new AbortController()
    integrationJson<{ weather: Weather | null }>(`/api/travel/weather?${query}`, { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setFound({ query, weather: result.weather }) })
      .catch(() => undefined)
    return () => request.abort()
  }, [query])

  const weather = found?.query === query ? found.weather : null
  if (!weather) return null
  const top = weatherAdvice(weather)[0]
  if (quiet && !top) return null
  const feels = weather.feelsLike !== undefined && weather.feelsLike !== weather.temperature ? (ko ? ` (체감 ${weather.feelsLike} °C)` : ` (feels like ${weather.feelsLike} °C)`) : ''
  return <>
    <Note icon={CloudSun} warm={Boolean(top && top.level !== 'note')}>
      {ko ? '달릴 때 예보' : 'Forecast for the run'} {weather.temperature} °C{feels} · {ko ? '강수' : 'rain'} {weather.rain}%{top && <> · {adviceText[top.code][lang]}</>}
    </Note>
    {shouldEase(weather, workout.type) && canChange(ui, workout) && <EaseButton ui={ui} workout={workout} />}
  </>
}
