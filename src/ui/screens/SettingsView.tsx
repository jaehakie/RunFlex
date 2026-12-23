import { Bell, BookOpen, CalendarDays, FlaskConical, Info, MapPin, Navigation, UserRound, Wifi } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { Lang } from '../../core/types'
import { isSetup, MAX_REPORTED_RUN_MIN, times, type TrainingSetup } from '../../data/trainingSetup'
import type { Ui } from '../App'
import { AvailabilityEditor } from '../components/AvailabilityEditor'
import { integrationJson } from '../state/calendar'
import { pick } from '../text/i18n'
import { DEFAULT_PACE_SEC, fmtPace, paceChoices } from '../state/runnerPrefs'
import type { Destination } from '../state/travel'
import { Chips, FeatureLink, FieldRow, Note, PageIntro } from '../components/ScreenLayout'

const BUFFERS = [0, 10, 15, 20, 30]

export function SettingsView({ ui, lang, setLang }: { ui: Ui; lang: Lang; setLang: (l: Lang) => void }) {
  const { state, dispatch, t } = ui
  return (
    <div className="stack">
      <PageIntro kicker="My RunFlex" title={lang === 'ko' ? '나에게 맞게 설정해요' : 'Make RunFlex work for you'} />
      <section className="card feature-menu" aria-label={t.settings.title}>
        <FeatureLink icon={CalendarDays} title={t.calendar.title} description={ui.calendar.status?.calendarConnected ? (lang === 'ko' ? '연결됨' : 'Connected') : (lang === 'ko' ? '읽기 전용으로 일정 가져오기' : 'Read-only access')} onClick={() => ui.navigate('calendar')} />
        <FeatureLink icon={BookOpen} title={lang === 'ko' ? '운동 기록과 목표' : 'History and goals'} description={lang === 'ko' ? '달린 기록과 대회 목표' : 'Your runs and race goal'} onClick={() => ui.navigate('history')} />
        <FeatureLink icon={UserRound} title={lang === 'ko' ? '프로필과 데이터' : 'Profile and data'} description={lang === 'ko' ? '계정, 내보내기와 삭제' : 'Account, export and deletion'} onClick={() => ui.navigate('profile')} />
        <FeatureLink icon={Bell} title={lang === 'ko' ? '알림' : 'Notifications'} description={lang === 'ko' ? '받고 싶은 소식 고르기' : 'Choose what to hear about'} onClick={() => ui.navigate('notifications')} />
        <FeatureLink icon={Wifi} title={lang === 'ko' ? '연결 상태' : 'Connection status'} description={ui.online ? (lang === 'ko' ? '온라인' : 'Online') : (lang === 'ko' ? '오프라인' : 'Offline')} onClick={() => ui.navigate('connection')} />
        <FeatureLink icon={FlaskConical} title={t.simulate.title} description={lang === 'ko' ? '샘플 일정으로 계획 변화 살펴보기' : 'See how plans adapt with sample schedules'} onClick={() => ui.navigate('simulate')} />
      </section>
      <section className="form-section preferences">
        <h2>{lang === 'ko' ? '앱 설정' : 'App settings'}</h2>
        <div className="field-group">
          <FieldRow label={t.settings.language} htmlFor="app-language">
            <select id="app-language" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              <option value="ko">한국어</option>
              <option value="en">English</option>
            </select>
          </FieldRow>
          <FieldRow label={t.settings.buffer} hint={t.settings.bufferHint} htmlFor="app-buffer">
            <select id="app-buffer" value={state.settings.bufferMin} onChange={(e) => dispatch({ type: 'set-buffer', bufferMin: Number(e.target.value) })}>
              {BUFFERS.map((b) => <option key={b} value={b}>{t.min(b)}</option>)}
            </select>
          </FieldRow>
          <FieldRow label={lang === 'ko' ? '편한 달리기 페이스' : 'Easy pace'} hint={lang === 'ko' ? '거리와 목표 페이스를 이 값으로 계산해요' : 'Used to estimate distance and target paces'} htmlFor="app-pace">
            <select id="app-pace" value={ui.prefs.paceSec ?? DEFAULT_PACE_SEC} onChange={(e) => ui.setPrefs({ ...ui.prefs, paceSec: Number(e.target.value) })}>
              {paceChoices.map((sec) => <option key={sec} value={sec}>{fmtPace(sec)} /km</option>)}
            </select>
          </FieldRow>
        </div>
      </section>
      <HomeArea ui={ui} />
      {ui.upcomingSetup && <TrainingPreferences ui={ui} setup={ui.upcomingSetup} />}
      <AvailabilityEditor ui={ui} />
      <Note icon={Info}><strong>{t.settings.about}</strong> · {t.settings.aboutText}</Note>
    </div>
  )
}

/** The area the runner usually runs in, kept on this device and used for the forecast of each run. */
function HomeArea({ ui }: { ui: Ui }) {
  const ko = ui.lang === 'ko'
  const home = ui.prefs.home
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Destination[]>([])
  const [status, setStatus] = useState<'searching' | 'none' | 'failed' | 'locating' | null>(null)
  const text = { searching: ko ? '찾는 중이에요.' : 'Searching…', none: ko ? '찾은 곳이 없어요. 다른 이름으로 찾아보세요.' : 'Nothing found. Try another name.',
    failed: ko ? '지금은 찾지 못했어요. 잠시 뒤 다시 시도해 주세요.' : 'Could not look that up. Try again shortly.', locating: ko ? '위치를 확인하는 중이에요.' : 'Finding your location…' }
  // About a kilometre of precision is enough for a forecast.
  const keep = (place: Destination) => {
    ui.setPrefs({ ...ui.prefs, home: { ...place, point: [Number(place.point[0].toFixed(2)), Number(place.point[1].toFixed(2))] } })
    setPlaces([]); setQuery(''); setStatus(null)
  }
  async function find(event: FormEvent) {
    event.preventDefault()
    if (query.trim().length < 2) return
    setPlaces([]); setStatus('searching')
    try {
      const result = await integrationJson<{ places: Destination[] }>(`/api/travel/places?${new URLSearchParams({ q: query.trim(), lang: ui.lang })}`)
      setPlaces(result.places); setStatus(result.places.length ? null : 'none')
    } catch { setStatus('failed') }
  }
  function locate() {
    if (!navigator.geolocation) { setStatus('failed'); return }
    setStatus('locating')
    navigator.geolocation.getCurrentPosition(({ coords }) => keep({ id: 'home', name: ko ? '현재 위치' : 'Current location', region: '',
      point: [coords.latitude, coords.longitude], zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }),
    () => setStatus('failed'), { maximumAge: 60_000, timeout: 10_000 })
  }
  return <section className="form-section">
    <h2>{ko ? '달리는 지역' : 'Where you run'}</h2>
    <div className="card travel-content">
      {home ? <div className="travel-summary travel-location">
        <div><p className="eyebrow">{ko ? '날씨를 확인하는 곳' : 'Forecast area'}</p><p><strong>{[home.name, home.region].filter(Boolean).join(' · ')}</strong></p></div>
        <button type="button" className="link" onClick={() => ui.setPrefs({ ...ui.prefs, home: undefined })}>{ko ? '지우기' : 'Remove'}</button>
      </div> : <p className="muted small">{ko ? '지역을 정하면 운동 시간의 날씨를 함께 알려드려요. 이 기기에만 저장해요.' : 'Set an area to see the forecast for each run. It stays on this device.'}</p>}
      <form className="travel-search" onSubmit={find}>
        <label>{ko ? '도시나 동네 이름' : 'City or district'}<input type="search" value={query} maxLength={80} placeholder={ko ? '예: 서울, 마포구' : 'e.g. Seoul, Mapo'} onChange={(event) => setQuery(event.target.value)} /></label>
        <button type="submit" className="secondary" disabled={query.trim().length < 2 || status === 'searching'}>{ko ? '찾기' : 'Search'}</button>
      </form>
      {status && <p role="status" className="muted small">{text[status]}</p>}
      {places.length > 0 && <ul className="plain travel-results">{places.map((place) => (
        <li key={place.id}><button type="button" onClick={() => keep(place)}><MapPin size={16} aria-hidden="true" />{[place.name, place.region].filter(Boolean).join(' · ')}</button></li>
      ))}</ul>}
      {places.length > 0 && <p className="muted small"><a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></p>}
      <div className="travel-actions"><button type="button" onClick={locate} disabled={status === 'locating'}><Navigation size={16} aria-hidden="true" />{ko ? '현재 위치 사용' : 'Use my location'}</button></div>
    </div>
  </section>
}

function TrainingPreferences({ ui, setup }: { ui: Ui; setup: TrainingSetup }) {
  const { lang, dispatch } = ui
  const [draft, setDraft] = useState(setup)
  const [saved, setSaved] = useState(false)
  const ko = lang === 'ko'
  const days = ko ? ['일', '월', '화', '수', '목', '금', '토'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const periods = ko ? ['아침', '낮', '저녁'] : ['Morning', 'Daytime', 'Evening']
  function change(fields: Partial<TrainingSetup>) {
    setDraft({ ...draft, ...fields })
    setSaved(false)
  }
  const upcoming = { ...draft, availability: setup.availability, bufferMin: ui.state.settings.bufferMin }
  return <section className="form-section">
    <div><h2>{ko ? '다음 계획의 러닝 설정' : 'Preferences for your next plan'}</h2>
      <p className="muted small">{ko ? '지금 계획은 유지하고, 새 주간 계획부터 이 설정을 반영해요.' : 'These preferences apply when your next weekly plan is created.'}</p></div>
    <form className="card checkin-form" onSubmit={(event) => {
      event.preventDefault()
      if (!isSetup(upcoming)) return
      const recentReportedAt = upcoming.recentLongestMin === undefined ? undefined : Date.now()
      dispatch({ type: 'set-training', setup: { ...upcoming, recentReportedAt } })
      setSaved(true)
    }}>
      <Chips title={ko ? '달리기 좋은 요일' : 'Preferred days'} variant="days" values={[1, 2, 3, 4, 5, 6, 0]} selected={draft.days} label={(day) => days[day]!}
        onSelect={(day) => change({ days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day] })} />
      <Chips title={ko ? '선호하는 시간대' : 'Preferred time of day'} values={times} selected={[draft.time]} label={(_, i) => periods[i]!}
        onSelect={(time) => change({ time })} />
      <Chips title={ko ? '주당 목표 횟수' : 'Runs per week'} values={[2, 3, 4] as const} selected={[draft.runs]}
        label={(runs) => ko ? `주 ${runs}회` : `${runs} per week`} onSelect={(runs) => change({ runs })} />
      <fieldset className="form-section">
        <legend className="form-label">{ko ? '최근 러닝' : 'Recent running'}<small>{ko ? '선택' : 'Optional'}</small></legend>
        <div className="field-group">
          <FieldRow label={ko ? '최근 30일 최장 러닝' : 'Longest run in the last 30 days'} htmlFor="pref-longest">
            <span className="unit-input"><input id="pref-longest" type="number" inputMode="numeric" min={0} max={MAX_REPORTED_RUN_MIN} step={1} value={draft.recentLongestMin ?? ''}
              onChange={(e) => change({ recentLongestMin: e.target.value === '' ? undefined : Number(e.target.value) })} /><span aria-hidden="true">{ko ? '분' : 'min'}</span></span>
          </FieldRow>
          <FieldRow label={ko ? '평소 편하게 달리는 시간' : 'Usual easy run'} htmlFor="pref-easy">
            <span className="unit-input"><input id="pref-easy" type="number" inputMode="numeric" min={0} max={MAX_REPORTED_RUN_MIN} step={1} value={draft.usualEasyMin ?? ''}
              onChange={(e) => change({ usualEasyMin: e.target.value === '' ? undefined : Number(e.target.value) })} /><span aria-hidden="true">{ko ? '분' : 'min'}</span></span>
          </FieldRow>
        </div>
      </fieldset>
      <button type="submit" className="primary" disabled={!isSetup(upcoming)}>{ko ? '러닝 설정 저장하기' : 'Save running preferences'}</button>
      {saved && <p role="status" className="note"><span>{ko ? '다음 계획에 적용할 설정을 저장했어요.' : 'Saved your preferences for the next plan.'}</span></p>}
    </form>
  </section>
}

export function RaceSettings({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const race = state.race
  const raceName = pick(race.name, lang)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('raceName') ?? '').trim()
    const date = String(fields.get('raceDate') ?? '')
    const newRace = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'new-race'
    if (newRace && !date) {
      const input = event.currentTarget.elements.namedItem('raceDate') as HTMLInputElement
      input.setCustomValidity(lang === 'ko' ? '새 대회 날짜를 입력해 주세요.' : 'Enter the date of your new race.')
      input.reportValidity()
      input.setCustomValidity('')
      return
    }
    dispatch({ type: 'set-goal', race: { ...race, name: name === raceName ? race.name : { ko: name, en: name }, date,
      ...(newRace ? { id: crypto.randomUUID(), goal: 'finish' } : {}) } })
  }

  return (
    <section className="card" aria-labelledby="race-settings-title">
      <h2 id="race-settings-title">{t.settings.race}</h2>
      <form className="checkin-form" onSubmit={submit}>
        <label className="field"><span>{t.settings.raceName}</span><input type="text" name="raceName" defaultValue={raceName} required maxLength={80} pattern=".*\S.*" /></label>
        <label className="field"><span>{race.goal === 'finish' ? t.settings.raceDate : lang === 'ko' ? '목표 날짜 (선택)' : 'Target date (optional)'}</span>
          <input type="date" name="raceDate" defaultValue={race.date} required={race.goal === 'finish'} /></label>
        {race.goal === 'finish' && <p className="muted small">{t.settings.finish}</p>}
        <button type="submit" className="primary">{t.settings.saveGoal}</button>
        {state.scenario.profile.raceAwareScheduling && <button type="submit" className="link center" value="new-race">{lang === 'ko' ? '새 대회로 시작하기' : 'Start a new race'}</button>}
      </form>
    </section>
  )
}
