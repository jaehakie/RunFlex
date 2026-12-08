import { ChevronDown, MapPin } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { runBriefing } from '../core/briefing'
import { contextOf } from '../core/engine'
import { sameWorkout } from '../core/planner'
import { fitsLocalHours, travelPlacement } from '../core/travel'
import type { Lang, Workout } from '../core/types'
import type { Ui } from './App'
import { integrationJson } from './calendar'
import { workoutWhen } from './describe'
import { destinationName, type CourseResult, type Destination } from './travel'

const TravelMap = lazy(() => import('./TravelMap'))

const copy = {
  ko: {
    title: '여행 모드', city: '여행지 도시', search: '검색', example: '예: 시드니', searching: '도시를 찾고 있어요.',
    noPlaces: '일치하는 도시가 없어요.', lookupFailed: '도시를 불러오지 못했어요. 잠시 후 다시 검색해 주세요.',
    exit: '여행 모드 끄기', useLocation: '내 위치를 출발점으로', locating: '현재 위치를 확인하고 있어요.',
    locationFailed: '현재 위치를 확인할 수 없어요. 여행지 도시를 검색해 주세요.', myLocation: '현재 위치',
    center: '도시를 선택하면 도심에서 출발해요. 현지에 있다면 현재 위치로 바꿀 수 있어요.',
    lookup: '코스와 날씨 보기', workout: '현지에서 할 운동', empty: '코스를 찾을 예정 운동이 없어요.',
    pending: '이 운동의 변경안을 확인하고 적용한 다음 코스를 볼 수 있어요.',
    blocked: '준비·정리 시간까지 확보된 운동에 코스를 제안해요.',
    localHours: '준비·정리 시간이 현지 훈련 가능 시간대를 벗어나요.',
    move: '현지 시간에 맞춰 조정하기',
    sync: '캘린더를 새로 고친 뒤 코스를 확인해 주세요.', pace: '예상 페이스 (분/km)',
    loading: '예보와 보행 경로를 확인하고 있어요.', failed: '코스 정보를 불러오지 못했어요. 다시 시도해 주세요.',
    noWeather: '운동 시간대 예보를 확인할 수 없어요.', thunderstorm: '운동 시간대에 뇌우가 예보되어 야외 코스 제안을 보류했어요.',
    noLoop: '운동 시간 안에 다녀올 수 있는 순환 코스를 찾지 못했어요.',
    mapUnavailable: '지도 서비스에서 코스를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
    forecast: '운동 시간대 예보', rain: '최대 강수 확률', gusts: '최대 돌풍', map: '랜드마크 순환 코스 지도',
    startFinish: '출발지에서 시작해 랜드마크를 지나 같은 곳으로 돌아와요.', estimate: '예상',
  },
  en: {
    title: 'Travel mode', city: 'Destination city', search: 'Search', example: 'e.g. Sydney', searching: 'Searching for cities…',
    noPlaces: 'No matching cities found.', lookupFailed: 'Could not look up cities. Try again shortly.',
    exit: 'Turn off travel mode', useLocation: 'Start from my location', locating: 'Finding your location…',
    locationFailed: 'Could not find your location. Search for the destination city.', myLocation: 'Current location',
    center: 'Choose a city to start downtown, or use your current location when you are there.',
    lookup: 'Find a route and forecast', workout: 'Workout at your destination', empty: 'There are no upcoming workouts to route.',
    pending: 'Review and apply changes to this workout to see its route.',
    blocked: 'A route requires enough confirmed time for the run, prep, and cleanup.',
    localHours: 'The workout buffer falls outside your local training hours.',
    move: 'Suggest a local workout time',
    sync: 'Refresh your calendar to check the route.', pace: 'Expected pace (min/km)',
    loading: 'Checking weather and pedestrian routes…', failed: 'Could not load route details. Try again.',
    noWeather: 'A forecast is unavailable for the workout time.', thunderstorm: 'Thunderstorms are forecast during the workout, so the outdoor route is on hold.',
    noLoop: 'No landmark loop fits within the workout duration.',
    mapUnavailable: 'The map service could not return a route. Try again shortly.',
    forecast: 'Forecast during the workout', rain: 'Peak chance of rain', gusts: 'Peak gusts', map: 'Landmark loop map',
    startFinish: 'Start here, run past the landmarks, and return to the same place.', estimate: 'Estimated',
  },
}

export function TravelCard({ ui }: { ui: Ui }) {
  const { state, lang, t, calendar, destination, setDestination } = ui
  const words = copy[lang]
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Destination[]>([])
  const [status, setStatus] = useState<'searching' | 'noPlaces' | 'lookupFailed' | 'locating' | 'locationFailed' | null>(null)
  const [selection, setSelection] = useState<string>()
  const search = useRef<AbortController | null>(null)
  const locationAttempt = useRef(0)
  useEffect(() => () => { search.current?.abort(); locationAttempt.current++ }, [])

  function choose(place: Destination | null) {
    search.current?.abort()
    locationAttempt.current++
    setStatus(null)
    setPlaces([])
    setDestination(place)
  }

  async function findPlaces(event: FormEvent) {
    event.preventDefault()
    if (query.trim().length < 2) return
    search.current?.abort()
    locationAttempt.current++
    const request = new AbortController()
    search.current = request
    setPlaces([])
    setStatus('searching')
    try {
      const qs = new URLSearchParams({ q: query.trim(), lang })
      const result = await integrationJson<{ places: Destination[] }>(`/api/travel/places?${qs}`, { signal: request.signal })
      if (request.signal.aborted) return
      setPlaces(result.places)
      setStatus(result.places.length ? null : 'noPlaces')
    } catch { if (!request.signal.aborted) setStatus('lookupFailed') }
  }

  function locate() {
    search.current?.abort()
    setPlaces([])
    if (!navigator.geolocation) { setStatus('locationFailed'); return }
    const attempt = ++locationAttempt.current
    setStatus('locating')
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (attempt !== locationAttempt.current) return
      choose({ id: 'current-location', name: '', region: '',
        point: [Number(coords.latitude.toFixed(4)), Number(coords.longitude.toFixed(4))],
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' })
    }, () => { if (attempt === locationAttempt.current) setStatus('locationFailed') }, { maximumAge: 60_000, timeout: 10_000 })
  }

  const upcoming = state.plan.workouts.filter((w) => w.status === 'planned' && w.start !== null && w.start >= state.now)
    .sort((a, b) => a.start! - b.start!)
  const workout = upcoming.find((w) => w.id === selection) ?? upcoming[0]
  const run = workout && runBriefing(state, workout)
  const proposed = state.pending?.workouts.find((w) => w.id === workout?.id)
  const changing = workout && state.pending && (!proposed || !sameWorkout(workout, proposed))
  const outsideLocalHours = destination && run && !fitsLocalHours(run.block, destination.zone, state.scenario.profile.dayWindow)
  const canMove = outsideLocalHours && workout && !state.pending && travelPlacement(contextOf(state), state.plan.workouts, workout.id, destination.zone)
  const blocked = changing ? words.pending : !run || !run.window || run.conflict || run.certainty.level !== 'confirmed' ? words.blocked
    : outsideLocalHours ? words.localHours
    : state.scenario.source === 'google' && (calendar.problem || !calendar.lastSync) ? words.sync : null

  return (
    <details className="card workout-details travel-card" open={destination ? true : undefined}>
      <summary><span><MapPin size={17} aria-hidden="true" />{words.title}</span><ChevronDown size={17} aria-hidden="true" /></summary>
      <div className="travel-content">
        {destination && <h2>{destinationName(destination, lang)}</h2>}
        <form className="travel-search" onSubmit={findPlaces}>
          <label>{words.city}<input type="search" value={query} maxLength={80} placeholder={words.example} onChange={(event) => setQuery(event.target.value)} /></label>
          <button type="submit" disabled={query.trim().length < 2 || status === 'searching'}>{words.search}</button>
        </form>
        <p className="muted small">{words.center}</p>
        <div className="travel-actions">
          <button type="button" onClick={locate} disabled={status === 'locating'}>{words.useLocation}</button>
          {destination && <button type="button" onClick={() => choose(null)}>{words.exit}</button>}
        </div>
        {status && <p role="status">{words[status]}</p>}
        {!!places.length && <ul className="plain travel-results">{places.map((p) => (
          <li key={p.id}><button type="button" onClick={() => choose(p)}>{[p.name, p.region].filter(Boolean).join(' · ')}</button></li>
        ))}</ul>}
        {destination && (workout ? (
          <>
            <label>{words.workout}
              <select value={workout.id} onChange={(event) => setSelection(event.target.value)}>
                {upcoming.map((w) => <option key={w.id} value={w.id}>{t.workout[w.type]} · {workoutWhen(state, lang, w, destination.zone)}</option>)}
              </select>
            </label>
            {blocked ? <p className="muted">{blocked}</p> : (
              <CoursePanel key={`${state.scenario.id}:${workout.id}:${workout.start}:${workout.durationMin}:${destination.point}:${destination.zone}`} lang={lang} workout={workout} destination={destination} />
            )}
            {canMove && <button type="button" onClick={() => ui.dispatch({ type: 'travel-reschedule', workoutId: workout.id, zone: destination.zone })}>{words.move}</button>}
          </>
        ) : <p className="muted">{words.empty}</p>)}
      </div>
    </details>
  )
}

function CoursePanel({ lang, workout, destination }: { lang: Lang; workout: Workout; destination: Destination }) {
  const words = copy[lang]
  const [pace, setPace] = useState('7')
  const [result, setResult] = useState<CourseResult | null>(null)
  const [status, setStatus] = useState<'loading' | 'failed' | null>(null)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  async function findCourse(event: FormEvent) {
    event.preventDefault()
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setResult(null)
    setStatus('loading')
    const [lat, lon] = destination.point
    const params = new URLSearchParams({ lat: String(lat), lon: String(lon), start: String(workout.start), duration: String(workout.durationMin), pace })
    try {
      const route = await integrationJson<CourseResult>(`/api/travel/course?${params}`, { signal: request.signal })
      if (!request.signal.aborted) { setResult(route); setStatus(null) }
    } catch { if (!request.signal.aborted) setStatus('failed') }
  }

  const { course, weather, reason } = result ?? {}
  return (
    <>
      <form className="travel-search" onSubmit={findCourse}>
        <label>{words.pace}<input type="number" value={pace} min="3" max="15" step="0.1" required onChange={(event) => {
          pending.current?.abort()
          setPace(event.target.value)
          setResult(null)
          setStatus(null)
        }} /></label>
        <button type="submit" className="primary" disabled={status === 'loading'}>{words.lookup}</button>
      </form>
      {status && <p role="status">{words[status]}</p>}
      {result && <div role="status" className="travel-summary">
        <p>{weather ? `${words.forecast} · ${weather.temperature} °C · ${words.rain} ${weather.rain}% · ${words.gusts} ${weather.gusts} km/h` : words.noWeather}</p>
        {reason && <p>{words[reason === 'no-loop' ? 'noLoop' : reason === 'map-unavailable' ? 'mapUnavailable' : 'thunderstorm']}</p>}
      </div>}
      {course && (
        <div className="travel-course">
          <h3>{words.map} · {course.distanceKm.toLocaleString(lang)} km</h3>
          <p>{words.estimate} {course.minutes}{lang === 'ko' ? '분' : ' min'} · {words.startFinish}</p>
          <ol>{course.landmarks.map((stop, i) => <li key={i}>{stop.name}</li>)}</ol>
          <Suspense fallback={<p role="status">{words.loading}</p>}><TravelMap course={course} label={words.map} /></Suspense>
        </div>
      )}
      {result && <p className="muted small"><a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://valhalla.github.io/valhalla/">Valhalla</a></p>}
    </>
  )
}
