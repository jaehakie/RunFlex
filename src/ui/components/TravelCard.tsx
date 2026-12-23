import { ArrowLeft, Bookmark, BookmarkCheck, CalendarDays, CloudSun, ExternalLink, MapPin, Navigation, Plane, Route, Thermometer } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { runBriefing } from '../../core/briefing'
import { contextOf } from '../../core/engine'
import { sameWorkout } from '../../core/planner'
import { fitsLocalHours, travelPlacement } from '../../core/travel'
import type { Lang, Workout } from '../../core/types'
import { tripCities, type TripCity, type TripStart } from '../../data/tripCities'
import { shouldEase, weatherAdvice, type Weather } from '../../data/weatherAdvice'
import type { Ui } from '../App'
import { integrationJson } from '../state/calendar'
import { workoutWhen } from '../text/describe'
import { fmtDay, fmtTime } from '../text/i18n'
import { ceilTo, formatHM, localDate, MIN, parseHM, zonedToInstant } from '../../core/time'
import { EaseButton } from './RunCare'
import { courseId, courseToSave, DEFAULT_PACE_SEC, fmtPace, paceChoices, withCourse, withoutCourse } from '../state/runnerPrefs'
import { Chips, FeatureLink, FieldRow, Note, PageIntro } from './ScreenLayout'
import { adviceText } from '../text/weatherText'
import { courseName, destinationName, inTrip, mapsUrl, orderedTrips, tripKey, tripRange, validTripDates, type Course, type CourseResult, type CourseShape, type Destination, type Trip } from '../state/travel'

const TravelMap = lazy(() => import('./TravelMap'))
const FREE = 'free'
const timeZones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []

const copy = {
  ko: {
    title: '여행 모드', city: '도시, 동네, 숙소나 명소 이름', search: '검색', example: '예: 시드니, 도톤보리', searching: '찾고 있어요.',
    noPlaces: '일치하는 곳이 없어요. 숙소나 역은 영어 이름으로도 찾아보세요.', lookupFailed: '검색 결과를 불러오지 못했어요. 잠시 후 다시 검색해 주세요.',
    exit: '여행 모드 끄기', useLocation: '내 위치를 출발점으로', locating: '현재 위치를 확인하고 있어요.',
    locationFailed: '현재 위치를 확인할 수 없어요. 여행지를 검색해 주세요.', myLocation: '현재 위치',
    center: '고른 곳에서 출발해 주변 명소를 지나는 코스를 추천해요.',
    lookup: '코스와 날씨 보기', workout: '달릴 운동', free: '시간만 정해서 찾기',
    pending: '이 운동에 확인할 변경안이 있어요. 적용한 뒤 코스를 찾을 수 있어요.',
    conflict: '이 운동이 일정과 겹쳐요. 시간을 먼저 조정해 주세요.',
    localHours: '이 운동은 현지 시간으로 너무 이르거나 늦어요.',
    move: '현지 시간에 맞춰 조정하기', pace: '편하게 달리는 페이스',
    loading: '예보와 보행 경로를 확인하고 있어요.', failed: '코스 정보를 불러오지 못했어요.',
    noWeather: '이 시간의 예보는 아직 없어요.', thunderstorm: '뇌우가 예보되어 야외 코스를 권하지 않아요.',
    noLoop: '이 시간에 맞는 코스를 찾지 못했어요.',
    mapUnavailable: '지도 서비스가 응답하지 않아요.',
    forecast: '운동 시간대 예보', rain: '강수', gusts: '돌풍', map: '코스 지도',
    startFinish: '출발지에서 시작해 같은 곳으로 돌아와요.', estimate: '예상',
  },
  en: {
    title: 'Travel mode', city: 'City, district, hotel or sight', search: 'Search', example: 'e.g. Sydney, Dotonbori', searching: 'Searching…',
    noPlaces: 'Nothing matched. Try the name of the hotel or station in English.', lookupFailed: 'Could not load search results. Try again shortly.',
    exit: 'Turn off travel mode', useLocation: 'Start from my location', locating: 'Finding your location…',
    locationFailed: 'Could not find your location. Search for your destination.', myLocation: 'Current location',
    center: 'Routes start from the place you pick and pass the sights around it.',
    lookup: 'Find a route and forecast', workout: 'Run', free: 'Just pick a duration',
    pending: 'This workout has a change waiting. Apply it, then look for a route.',
    conflict: 'This workout overlaps your calendar. Adjust its time first.',
    localHours: 'This workout is too early or too late in local time.',
    move: 'Suggest a local workout time', pace: 'Easy pace',
    loading: 'Checking weather and pedestrian routes…', failed: 'Could not load route details.',
    noWeather: 'There is no forecast for this time yet.', thunderstorm: 'Thunderstorms are forecast, so an outdoor route is not advised.',
    noLoop: 'No route fits this duration.',
    mapUnavailable: 'The map service is not responding.',
    forecast: 'Forecast during the run', rain: 'Rain', gusts: 'Gusts', map: 'Route map',
    startFinish: 'Start here and return to the same place.', estimate: 'Estimated',
  },
}

export function TravelCard({ ui, setup = false }: { ui: Ui; setup?: boolean }) {
  const { state, lang, t, destination, setDestination, trip, trips } = ui
  const ko = lang === 'ko'
  const words = copy[lang]
  const [draftDestination, setDraftDestination] = useState<Destination | null>(trip?.destination ?? null)
  const [from, setFrom] = useState(trip?.from ?? '')
  const [to, setTo] = useState(trip?.to ?? '')
  const [fromTime, setFromTime] = useState(trip?.fromMin === undefined ? '' : formatHM(trip.fromMin))
  const [toTime, setToTime] = useState(trip?.toMin === undefined ? '' : formatHM(trip.toMin))
  const [editingTrip, setEditingTrip] = useState(trip ? tripKey(trip) : '')
  const [tripNotice, setTripNotice] = useState<'invalid' | 'storage'>()
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Destination[]>([])
  const [status, setStatus] = useState<'searching' | 'noPlaces' | 'lookupFailed' | 'locating' | 'locationFailed' | null>(null)
  const [selection, setSelection] = useState<string>()
  const [cityId, setCityId] = useState<string>()
  const [freeMin, setFreeMin] = useState(30)
  const [viewing, setViewing] = useState<Course>()
  const search = useRef<AbortController | null>(null)
  const locationAttempt = useRef(0)
  useEffect(() => () => { search.current?.abort(); locationAttempt.current++ }, [])

  function editTrip(saved?: Trip) {
    setEditingTrip(saved ? tripKey(saved) : '')
    setDraftDestination(saved?.destination ?? null)
    setFrom(saved?.from ?? '')
    setTo(saved?.to ?? '')
    setFromTime(saved?.fromMin === undefined ? '' : formatHM(saved.fromMin))
    setToTime(saved?.toMin === undefined ? '' : formatHM(saved.toMin))
    setTripNotice(undefined)
  }

  function choose(place: Destination | null) {
    search.current?.abort()
    locationAttempt.current++
    setStatus(null)
    setPlaces([])
    if (setup) setDraftDestination(place)
    else setDestination(place)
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
      const word = query.trim().toLowerCase()
      const known = tripCities.filter((item) => item.name.ko === word || item.name.en.toLowerCase() === word).flatMap((item) => item.starts.map((start): Destination => (
        { id: `${item.id}-${start.id}`, name: `${item.name[lang]} · ${start.name[lang]}`, region: '', point: start.point, zone: item.zone })))
      const found = [...known, ...result.places].slice(0, 8)
      setPlaces(found)
      setStatus(found.length ? null : 'noPlaces')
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

  const scheduledTrip = trip && destination?.id === trip.destination.id ? trip : null
  const upcoming = state.plan.workouts.filter((w) => w.status === 'planned' && w.start !== null && w.start >= state.now &&
      (!scheduledTrip || inTrip(scheduledTrip, w.start)))
    .sort((a, b) => a.start! - b.start!)
  // A trip is often planned before any workout falls inside it, so a course can also be found for a chosen duration.
  const workout = selection === FREE ? undefined : upcoming.find((w) => w.id === selection) ?? upcoming[0]
  const run = workout && runBriefing(state, workout)
  const proposed = state.pending?.workouts.find((w) => w.id === workout?.id)
  const changing = workout && state.pending && (!proposed || !sameWorkout(workout, proposed))
  const outsideLocalHours = destination && run && !fitsLocalHours(run.block, destination.zone, state.scenario.profile.dayWindow)
  const canMove = outsideLocalHours && workout && !state.pending && travelPlacement(contextOf(state), state.plan.workouts, workout.id, destination.zone)
  const blocked = changing ? 'pending' : run?.conflict ? 'conflict' : outsideLocalHours ? 'localHours' : null
  const clock = state.scenario.source ? Math.max(state.now, Date.now()) : state.now
  const ahead = scheduledTrip && tripRange(scheduledTrip).start > clock
  const freeStart = ahead ? zonedToInstant(scheduledTrip.from, Math.max(7 * 60, scheduledTrip.fromMin ?? 0), scheduledTrip.destination.zone) : ceilTo(clock, 5)
  const city = tripCities.find((item) => item.id === cityId)
  const pickStart = (from: TripCity, start: TripStart) => {
    setCityId(undefined)
    choose({ id: `${from.id}-${start.id}`, name: `${from.name[lang]} · ${start.name[lang]}`, region: '', point: start.point, zone: from.zone })
  }
  const saved = ui.prefs.courses ?? []

  const searchCard = <div className="card travel-content">
    <h2>{!setup && destination ? (ko ? '여행지 바꾸기' : 'Change destination') : (ko ? '여행지 찾기' : 'Find a destination')}</h2>
    <form className="travel-search" onSubmit={findPlaces}>
      <label>{words.city}<input type="search" value={query} maxLength={80} placeholder={words.example} onChange={(event) => setQuery(event.target.value)} /></label>
      <button type="submit" className="secondary" disabled={query.trim().length < 2 || status === 'searching'}>{words.search}</button>
    </form>
    {status && <p role="status" className="muted small">{words[status]}</p>}
    {!!places.length && <ul className="plain travel-results">{places.map((p) => (
      <li key={p.id}><button type="button" onClick={() => choose(p)}><MapPin size={16} aria-hidden="true" />{[p.name, p.region].filter(Boolean).join(' · ')}</button></li>
    ))}</ul>}
    {!!places.length && <p className="muted small"><a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></p>}
    <Chips title={ko ? '자주 가는 여행 도시' : 'Trip cities'} values={tripCities.map((item) => item.id)} selected={cityId ? [cityId] : []}
      label={(id) => tripCities.find((item) => item.id === id)!.name[lang]} onSelect={(id) => {
        const next = tripCities.find((item) => item.id === id)!
        if (next.starts.length === 1) pickStart(next, next.starts[0]!)
        else setCityId(id === cityId ? undefined : id)
      }} />
    {city && <Chips title={ko ? `${city.name.ko}에서 출발할 곳` : `Where to start in ${city.name.en}`} values={city.starts.map((start) => start.id)} selected={[]}
      label={(id) => city.starts.find((start) => start.id === id)!.name[lang]} onSelect={(id) => pickStart(city, city.starts.find((start) => start.id === id)!)} />}
    <p className="muted small">{words.center}</p>
    <div className="travel-actions">
      <button type="button" onClick={locate} disabled={status === 'locating'}><Navigation size={16} aria-hidden="true" />{words.useLocation}</button>
      {!setup && destination && <button type="button" onClick={() => choose(null)}>{words.exit}</button>}
    </div>
  </div>

  return (
    <div className="stack travel-card">
      <PageIntro kicker={words.title} title={setup ? (ko ? '어디로 여행을 떠나나요?' : 'Where are you traveling?')
        : (ko ? '여행지에서도 달려요' : 'Run where you are traveling')}>
        {setup ? (ko ? '여행 기간에는 현지 시간에 맞춰 계획을 보여드려요.' : 'During the trip, your plan follows local time.')
          : (ko ? '현지 시간과 날씨에 맞는 코스를 찾아드려요.' : 'Find a route that fits local time and weather.')}
      </PageIntro>
      {setup && <section className="card">
        <h2>{ko ? '저장한 여행 구간' : 'Saved travel segments'}</h2>
        <ul className="plain week-archive-list">{trips.map((saved) => <li key={tripKey(saved)}>
          <div><strong>{destinationName(saved.destination, lang)}</strong><p className="muted small">{fmtDay(saved.from, lang)}
            {saved.fromMin !== undefined && ` ${formatHM(saved.fromMin)}`} – {fmtDay(saved.to, lang)}
            {saved.toMin !== undefined && ` ${formatHM(saved.toMin)}`} · {saved.destination.zone}</p></div>
          <button type="button" className="link" aria-pressed={editingTrip === tripKey(saved)} onClick={() => editTrip(saved)}>{ko ? '수정' : 'Edit'}</button>
        </li>)}</ul>
        <button type="button" className="link" onClick={() => editTrip()}>{ko ? '여행 구간 추가' : 'Add travel segment'}</button>
      </section>}
      {!setup && trips.length > 1 && <label className="card field">{ko ? '볼 여행 구간' : 'Travel segment to view'}
        <select value={trip && destination === trip.destination ? tripKey(trip) : ''} onChange={(event) => {
          const selected = trips.find((item) => tripKey(item) === event.target.value)
          if (selected) { ui.selectTrip(selected); setSelection(undefined) }
        }}>
          {destination !== trip?.destination && <option value="" disabled>{ko ? '장소 검색 결과' : 'Searched location'}</option>}
          {trips.map((segment) => <option value={tripKey(segment)} key={tripKey(segment)}>
            {destinationName(segment.destination, lang)} · {fmtDay(segment.from, lang)}{segment.fromMin !== undefined && ` ${formatHM(segment.fromMin)}`}
          </option>)}
        </select>
      </label>}
      {!setup && destination && <section className="card travel-location">
        <div><p className="eyebrow">{fmtDay(localDate(state.now, destination.zone), lang)}</p>
          <h2>{destinationName(destination, lang)} <span>{fmtTime(state.now, destination.zone)}</span></h2></div>
        <Plane size={27} aria-hidden="true" />
      </section>}
      {(setup || !destination) && searchCard}
      {setup && <form className="card journey-trip-form" onSubmit={(event) => {
        event.preventDefault()
        if (!draftDestination || !validTripDates(from, to)) return
        const updated = orderedTrips([...trips.filter((saved) => tripKey(saved) !== editingTrip), { destination: draftDestination, from, to,
          fromMin: fromTime ? parseHM(fromTime) : undefined, toMin: toTime ? parseHM(toTime) : undefined }])
        if (!updated) { setTripNotice('invalid'); return }
        if (ui.setTrips(updated)) ui.navigate('travel')
        else setTripNotice('storage')
      }}>
        <h2>{ko ? '여행 일정' : 'Trip dates'}</h2>
        {draftDestination ? <div className="goal-summary trip-destination"><strong>{destinationName(draftDestination, lang)}</strong>
          <label className="field">{ko ? '현지 시간대' : 'Local time zone'}
            <select value={draftDestination.zone} onChange={(event) => setDraftDestination({ ...draftDestination, zone: event.target.value })}>
              {[...new Set([draftDestination.zone, ...timeZones])].sort().map((zone) => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </label>
        </div>
          : <p className="muted">{ko ? '검색 결과에서 여행지를 선택해 주세요.' : 'Select a destination from the search results.'}</p>}
        <div className="journey-date-fields">
          <label className="field">{ko ? '출발일' : 'Departure date'}<input type="date" required value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label className="field">{ko ? '돌아오는 날' : 'Return date'}<input type="date" required min={from} value={to} onChange={(event) => setTo(event.target.value)} /></label>
          <label className="field">{ko ? '현지 시작 시각 (선택)' : 'Local start time (optional)'}
            <input type="time" value={fromTime} onChange={(event) => setFromTime(event.target.value)} /></label>
          <label className="field">{ko ? '현지 종료 시각 (선택)' : 'Local end time (optional)'}
            <input type="time" value={toTime} onChange={(event) => setToTime(event.target.value)} /></label>
        </div>
        {tripNotice && <p className="alert" role="alert">{tripNotice === 'invalid'
          ? (ko ? '끝나는 시각과 다른 여행 구간이 겹치는지 확인해 주세요.' : 'Check the end time and any overlap with another travel segment.')
          : (ko ? '이 브라우저에 여행을 저장하지 못했어요.' : 'Could not save this trip in the browser.')}</p>}
        <div className="actions">
          <button className="primary" type="submit" disabled={!draftDestination || !validTripDates(from, to)}>{ko ? '여행 설정 저장하기' : 'Save trip'}</button>
          {editingTrip && <button type="button" className="link center" onClick={() => {
            if (ui.setTrips(trips.filter((saved) => tripKey(saved) !== editingTrip))) editTrip()
            else setTripNotice('storage')
          }}>{ko ? '이 여행 구간 지우기' : 'Remove this travel segment'}</button>}
        </div>
      </form>}
      {!setup && destination && <section className="card travel-content" aria-labelledby="course-title">
        <h2 id="course-title">{ko ? '코스 찾기' : 'Find a route'}</h2>
        {upcoming.length > 0 && <label>{words.workout}
          <select value={workout?.id ?? FREE} onChange={(event) => setSelection(event.target.value)}>
            {upcoming.map((w) => <option key={w.id} value={w.id}>{t.workout[w.type]} · {workoutWhen(state, lang, w, destination.zone)}</option>)}
            <option value={FREE}>{words.free}</option>
          </select>
        </label>}
        {!workout && <Chips title={ko ? '달릴 시간' : 'How long'} variant="even" values={[20, 30, 45, 60, 90]} selected={[freeMin]} onSelect={setFreeMin} label={(value) => t.min(value)} />}
        {workout && blocked ? <>
          <Note warm>{words[blocked]}</Note>
          {blocked === 'localHours' ? canMove && <button type="button" className="secondary" onClick={() => ui.dispatch({ type: 'travel-reschedule', workoutId: workout.id, zone: destination.zone })}>{words.move}</button>
            : <button type="button" className="secondary" onClick={() => { if (!state.pending) ui.dispatch({ type: 'review' }); ui.navigate('travel-plan') }}>{ko ? '변경안 확인하기' : 'Review the change'}</button>}
          <button type="button" className="link center" onClick={() => setSelection(FREE)}>{words.free}</button>
        </> : <CoursePanel key={`${state.scenario.id}:${workout?.id}:${workout?.start ?? freeStart}:${workout?.durationMin ?? freeMin}:${destination.point}:${destination.zone}`}
          ui={ui} workout={workout} start={workout?.start ?? freeStart} durationMin={workout?.durationMin ?? freeMin} destination={destination} onView={setViewing} />}
      </section>}
      {!setup && saved.length > 0 && <section className="card" aria-labelledby="saved-courses">
        <h2 id="saved-courses">{ko ? '저장한 코스' : 'Saved routes'}</h2>
        <ul className="plain week-archive-list">{saved.map((entry) => <li key={entry.id}>
          <div><strong>{courseName(entry.course, lang)}</strong>
            <p className="muted small">{entry.place} · {entry.course.distanceKm.toLocaleString(lang)} km</p></div>
          <button type="button" className="link" onClick={() => setViewing(entry.course)}>{ko ? '지도 보기' : 'View map'}</button>
        </li>)}</ul>
      </section>}
      {viewing && <RouteDialog ui={ui} course={viewing} place={destination ? destinationName(destination, lang) : saved.find((entry) => entry.id === courseId(viewing))?.place ?? ''}
        onClose={() => setViewing(undefined)} />}
      {!setup && <section className="card feature-menu" aria-label={ko ? '여행 설정' : 'Trip settings'}>
        {destination && <FeatureLink icon={CalendarDays} title={ko ? '여행 중 훈련 계획' : 'Training while traveling'} description={ko ? '현지 시간으로 보는 운동 계획' : 'Your plan in local time'} onClick={() => ui.navigate('travel-plan')} />}
        <FeatureLink icon={Plane} title={ko ? '여행지와 기간 설정' : 'Set destination and dates'}
          description={trip ? `${fmtDay(trip.from, lang)} – ${fmtDay(trip.to, lang)}` : (ko ? '기간을 저장하면 그때 자동으로 여행 모드가 돼요' : 'Save dates to switch automatically')} onClick={() => ui.navigate('travel-setup')} />
      </section>}
      {!setup && destination && searchCard}
    </div>
  )
}

/** The forecast for one run and what it means for it. */
export function WeatherSummary({ weather, lang, title }: { weather: Weather; lang: Lang; title: string }) {
  const ko = lang === 'ko'
  const advice = weatherAdvice(weather).slice(0, 2)
  return <div className="weather-block">
    <div className="travel-summary travel-location">
      <div><p className="eyebrow">{title}</p>
        <p><strong className="weather-temperature">{weather.temperature} °C</strong>
          {weather.feelsLike !== undefined && weather.feelsLike !== weather.temperature && <span className="muted small"> {ko ? `체감 ${weather.feelsLike} °C` : `feels like ${weather.feelsLike} °C`}</span>}</p>
        <p className="small">{[`${ko ? '강수' : 'Rain'} ${weather.rain}%`, `${ko ? '돌풍' : 'Gusts'} ${weather.gusts} km/h`,
          ...(weather.snowDepthCm ? [`${ko ? '쌓인 눈' : 'Snow'} ${weather.snowDepthCm} cm`] : [])].join(' · ')}</p>
      </div><Thermometer size={22} aria-hidden="true" />
    </div>
    {advice.map((item) => <Note key={item.code} icon={CloudSun} warm={item.level !== 'note'}>{adviceText[item.code][lang]}</Note>)}
  </div>
}

function RouteDialog({ ui, course, place, weather, onClose, children }: { ui: Ui; course: Course; place: string; weather?: Weather | null; onClose: () => void; children?: ReactNode }) {
  const { lang } = ui
  const ko = lang === 'ko'
  const words = copy[lang]
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal() }, [])
  const id = courseId(course)
  const kept = (ui.prefs.courses ?? []).some((entry) => entry.id === id)
  return <dialog ref={dialog} className="route-dialog" aria-labelledby="route-title" onClose={onClose}>
    <div className="detail-bar"><button className="icon-button" type="button" onClick={() => dialog.current?.close()} aria-label={ko ? '여행 화면으로 돌아가기' : 'Back to travel'}><ArrowLeft size={20} aria-hidden="true" /></button><span>{words.map}</span></div>
    <section className="travel-course">
      <h2 id="route-title">{courseName(course, lang)}</h2>
      <p className="muted small">{place && `${place} · `}{course.kind === 'out-back' ? (ko ? '같은 길로 돌아와요.' : 'Out and back the same way.') : words.startFinish}</p>
      <div className="route-map-panel">
        <Suspense fallback={<p role="status">{words.loading}</p>}><TravelMap course={course} label={words.map} /></Suspense>
        <div className="route-metrics"><div><span>{ko ? '거리' : 'Distance'}</span><strong>{course.distanceKm.toLocaleString(lang)} km</strong></div>
          <div><span>{ko ? '예상 시간' : 'Estimated time'}</span><strong>{ui.t.min(course.minutes)}</strong></div>
          {weather && <div><span>{ko ? '예보 기온' : 'Forecast temperature'}</span><strong>{weather.temperature} °C</strong></div>}</div>
      </div>
      {course.landmarks.length > 0 && <ol className="landmarks">{course.landmarks.map((stop, i) => <li key={i}>{stop.name}</li>)}</ol>}
      <div className="actions">
        <button type="button" className="secondary" onClick={() => window.open(mapsUrl(course), '_blank', 'noopener')}><ExternalLink size={16} aria-hidden="true" />{ko ? '지도 앱에서 열기' : 'Open in a map app'}</button>
        <button type="button" className="secondary" aria-pressed={kept} onClick={() => ui.setPrefs(kept ? withoutCourse(ui.prefs, id) : withCourse(ui.prefs, courseToSave(course, place, Date.now())))}>
          {kept ? <BookmarkCheck size={16} aria-hidden="true" /> : <Bookmark size={16} aria-hidden="true" />}{kept ? (ko ? '저장됨' : 'Saved') : (ko ? '코스 저장' : 'Save route')}</button>
      </div>
      {children}
    </section>
  </dialog>
}

function CoursePanel({ ui, workout, start, durationMin, destination, onView }: {
  ui: Ui; workout?: Workout; start: number; durationMin: number; destination: Destination; onView: (course: Course) => void
}) {
  const { lang, state, t } = ui
  const words = copy[lang]
  const ko = lang === 'ko'
  const paceSec = ui.prefs.paceSec ?? DEFAULT_PACE_SEC
  const [shape, setShape] = useState<CourseShape>('loop')
  const [result, setResult] = useState<CourseResult | null>(null)
  const [status, setStatus] = useState<'loading' | 'failed' | null>(null)
  const [courseIndex, selectCourse] = useState(0)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  function clear() {
    pending.current?.abort()
    setResult(null)
    setStatus(null)
  }

  async function findCourse(event?: FormEvent, as: CourseShape = shape) {
    event?.preventDefault()
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setResult(null)
    selectCourse(0)
    setStatus('loading')
    const [lat, lon] = destination.point
    const params = new URLSearchParams({ lat: String(lat), lon: String(lon), start: String(start), duration: String(durationMin),
      pace: String(paceSec / 60), options: '3', shape: as, lang })
    try {
      const route = await integrationJson<CourseResult>(`/api/travel/course?${params}`, { signal: request.signal })
      if (!request.signal.aborted) { setResult(route); setStatus(null) }
    } catch { if (!request.signal.aborted) setStatus('failed') }
  }

  const { weather, reason } = result ?? {}
  const options = result?.courses?.length ? result.courses : result?.course ? [result.course] : []
  const course = options[courseIndex]
  const easy = workout && !state.pending && shouldEase(weather, workout.type)
  const tooFar = !weather && start > Date.now() + 14 * 1440 * MIN
  return (
    <>
      <form className="course-search" onSubmit={findCourse}>
        <div className="field-group">
          <div className="field-row"><div className="field-row-label"><span id="course-shape">{ko ? '코스 모양' : 'Route shape'}</span></div>
            <div className="segmented" role="group" aria-labelledby="course-shape">
              {(['loop', 'out-back'] as const).map((value) => <button key={value} type="button" aria-pressed={shape === value} onClick={() => { setShape(value); clear() }}>
                {value === 'loop' ? (ko ? '순환' : 'Loop') : (ko ? '왕복' : 'Out & back')}</button>)}
            </div></div>
          <FieldRow label={words.pace} hint={ko ? '1km를 달리는 시간' : 'Time per kilometre'} htmlFor="travel-pace">
            <select id="travel-pace" value={paceSec} onChange={(event) => { ui.setPrefs({ ...ui.prefs, paceSec: Number(event.target.value) }); clear() }}>
              {paceChoices.map((sec) => <option key={sec} value={sec}>{fmtPace(sec)} /km</option>)}
            </select>
          </FieldRow>
        </div>
        <button type="submit" className="primary" disabled={status === 'loading'}>{words.lookup}</button>
      </form>
      {status && <p role="status" className="muted small">{words[status]}</p>}
      {status === 'failed' && <div className="actions">
        <button type="button" className="secondary" onClick={() => { void findCourse() }}>{ko ? '다시 시도하기' : 'Try again'}</button>
        <button type="button" className="link" onClick={() => ui.navigate('connection')}>{ko ? '연결 상태 확인' : 'Check connection status'}</button>
      </div>}
      {result && <div role="status" className="course-result">
        {weather ? <WeatherSummary weather={weather} lang={lang} title={words.forecast} />
          : <p className="muted small">{tooFar ? (ko ? '예보는 2주 안의 날짜만 볼 수 있어요.' : 'Forecasts cover the next two weeks.') : words.noWeather}</p>}
        {reason && <Note warm>{words[reason === 'no-loop' ? 'noLoop' : reason === 'map-unavailable' ? 'mapUnavailable' : 'thunderstorm']}{' '}
          {reason !== 'thunderstorm' && (ko ? `코스 없이도 ${t.min(durationMin)} 동안 출발점 주변을 달릴 수 있어요.` : `You can still run near the start for ${t.min(durationMin)}.`)}</Note>}
      </div>}
      {reason === 'map-unavailable' && <button type="button" className="secondary" onClick={() => { void findCourse() }}>{ko ? '다시 시도하기' : 'Try again'}</button>}
      {reason === 'no-loop' && <button type="button" className="secondary" onClick={() => { const next = shape === 'loop' ? 'out-back' : 'loop'; setShape(next); void findCourse(undefined, next) }}>
        {shape === 'loop' ? (ko ? '왕복 코스로 찾아보기' : 'Try an out-and-back route') : (ko ? '순환 코스로 찾아보기' : 'Try a loop')}</button>}
      {easy && workout && <EaseButton ui={ui} workout={workout} />}
      {options.length > 0 && <fieldset className="checkin-tasks">
        <legend>{options.length > 1 ? (ko ? '코스 고르기' : 'Choose a route') : (ko ? '추천 코스' : 'Suggested route')}</legend>
        {options.map((option, index) => <label key={courseId(option)} className="prep-choice">
          <input type="radio" name="travel-course" checked={index === courseIndex} onChange={() => selectCourse(index)} />
          <span>{courseName(option, lang)} <small>{option.distanceKm.toLocaleString(lang)} km · {words.estimate} {t.min(option.minutes)}</small></span>
        </label>)}
      </fieldset>}
      {course && <>
        {course.minutes <= durationMin - 8 && <p className="muted small">{ko ? `남은 ${t.min(durationMin - course.minutes)}은 출발점 주변에서 채워요.` : `Fill the remaining ${t.min(durationMin - course.minutes)} near the start.`}</p>}
        <FeatureLink icon={Route} title={words.map} description={`${course.distanceKm.toLocaleString(lang)} km · ${words.estimate} ${t.min(course.minutes)}`} onClick={() => onView(course)} />
      </>}
      {result && <p className="muted small"><a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://valhalla.github.io/valhalla/">Valhalla</a> · <a href="https://www.wikidata.org/">Wikidata</a></p>}
    </>
  )
}
