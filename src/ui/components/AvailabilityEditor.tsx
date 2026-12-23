import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { isAvailability } from '../../core/availability'
import { addDays, formatHM, localDate, parseHM } from '../../core/time'
import type { Availability, Lang, LocalWindow } from '../../core/types'
import { trainingPreferences } from '../../data/trainingSetup'
import type { Ui } from '../App'

function WindowFields({ lang, windows, baseline, set }: { lang: Lang; windows: LocalWindow[]; baseline: LocalWindow; set: (windows: LocalWindow[]) => void }) {
  const ko = lang === 'ko'
  const time = (value: number) => formatHM(Math.min(value, 1439))
  return <div className="stack">
    {windows.map((window, index) => <div className="actions" key={index}>
      <label className="field"><span>{ko ? '시작' : 'Start'} {index + 1}</span><input type="time" required value={time(window.startMin)} onChange={(event) => {
        const startMin = parseHM(event.currentTarget.value)
        if (Number.isFinite(startMin)) set(windows.map((item, pos) => pos === index ? { ...item, startMin } : item))
      }} /></label>
      <label className="field"><span>{ko ? '끝' : 'End'} {index + 1}</span><input type="time" required value={time(window.endMin)} onChange={(event) => {
        const endMin = parseHM(event.currentTarget.value)
        if (Number.isFinite(endMin)) set(windows.map((item, pos) => pos === index ? { ...item, endMin } : item))
      }} /></label>
      <button type="button" onClick={() => set(windows.filter((_, position) => position !== index))}>{ko ? '시간 삭제' : 'Remove window'} {index + 1}</button>
    </div>)}
    {windows.length < 8 && <button type="button" className="link" onClick={() => set([...windows, baseline])}>{ko ? '시간 추가' : 'Add a time window'}</button>}
  </div>
}

export function AvailabilityEditor({ ui }: { ui: Ui }) {
  const { upcomingSetup: setup, lang, dispatch, state, navigate } = ui
  const [availability, setAvailability] = useState<Availability>(() => setup?.availability ?? { weekdays: {}, exceptions: [] })
  const [day, setDay] = useState(1)
  const [saved, setSaved] = useState(false)
  if (!setup) return null

  const ko = lang === 'ko'
  const label = ko ? '요일별 운동 가능 시간' : 'Availability by weekday'
  const baseline = trainingPreferences(setup).preferred.weekday[0]!
  const weekdays = new Intl.DateTimeFormat(ko ? 'ko-KR' : 'en', { weekday: 'long', timeZone: 'UTC' })
  const today = localDate(state.now, state.scenario.profile.homeZone)
  function save(thisWeek: boolean) {
    if (!isAvailability(availability) || !setup) return
    dispatch({ type: 'set-training', setup: { ...setup, availability }, thisWeek })
    if (thisWeek) navigate('coach')
    else setSaved(true)
  }

  return <details className="card workout-details">
    <summary><span className="row-copy"><strong>{label}</strong><small>{ko ? '요일마다 달릴 수 있는 시간을 직접 정해요' : 'Set your own running windows for each weekday'}</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
    <div className="checkin-form">
      <label className="field"><span>{ko ? '요일' : 'Weekday'}</span>
        <select value={day} onChange={(event) => setDay(Number(event.currentTarget.value))}>
          {Array.from({ length: 7 }, (_, i) => <option key={i} value={i}>{weekdays.format(Date.UTC(2026, 0, 4 + i))}</option>)}
        </select>
      </label>
      <p className="muted small">{ko ? '시간을 추가하면 선택한 요일의 기본 시간을 대체해요. 기간 예외는 해당 날짜에 우선 적용돼요.' : 'Custom windows replace the selected weekday’s defaults. A date override takes priority on the dates it covers.'}</p>
      <WindowFields lang={lang} baseline={baseline} windows={availability.weekdays[day] ?? []} set={(windows) => {
        setSaved(false)
        setAvailability({ ...availability, weekdays: { ...availability.weekdays, [day]: windows } })
      }} />
      {availability.weekdays[day] && <button type="button" className="link" onClick={() => {
        const weekdays = { ...availability.weekdays }
        delete weekdays[day]
        setAvailability({ ...availability, weekdays })
      }}>{ko ? '이 요일 기본값 사용' : 'Use defaults for this weekday'}</button>}
      {availability.exceptions.map((exception, index) => {
        const set = (item: typeof exception) => setAvailability({ ...availability,
          exceptions: availability.exceptions.map((value, pos) => pos === index ? item : value) })
        return <fieldset className="checkin-tasks" key={index}>
          <legend>{ko ? '기간 예외' : 'Date override'} {index + 1}</legend>
          <label className="field"><span>{ko ? '시작 날짜' : 'From'}</span><input type="date" value={exception.from} onChange={(e) => set({ ...exception, from: e.currentTarget.value })} /></label>
          <label className="field"><span>{ko ? '끝 날짜' : 'Through'}</span><input type="date" value={exception.to} onChange={(e) => set({ ...exception, to: e.currentTarget.value })} /></label>
          <WindowFields lang={lang} baseline={baseline} windows={exception.windows} set={(windows) => set({ ...exception, windows })} />
          {exception.windows.length === 0 && <p className="muted small">{ko ? '이 기간엔 선호 시간이 없어요.' : 'This period has no preferred times.'}</p>}
          <button type="button" className="link" onClick={() => setAvailability({ ...availability, exceptions: availability.exceptions.filter((_, pos) => pos !== index) })}>
            {ko ? '예외 삭제' : 'Remove override'}
          </button>
        </fieldset>
      })}
      {availability.exceptions.length < 16 && <button type="button" className="link" onClick={() => setAvailability({ ...availability,
        exceptions: [...availability.exceptions, { from: today, to: addDays(today, 6), windows: [] }] })}>{ko ? '시험·여행 기간 예외 추가' : 'Add an exam or travel override'}</button>}
      {!isAvailability(availability) && <p role="alert" className="alert">{ko ? '날짜와 시간의 끝이 시작보다 빠르지 않은지 확인해 주세요.' : 'Check that each date range and time window ends after it starts.'}</p>}
      <div className="actions">
        <button type="button" className="primary" disabled={!isAvailability(availability)} onClick={() => save(false)}>{ko ? '다음 주부터 적용' : 'Use starting next week'}</button>
        <button type="button" disabled={!isAvailability(availability)} onClick={() => save(true)}>{ko ? '이번 주 변경안 보기' : 'Review this week’s changes'}</button>
      </div>
      {saved && <p role="status">{ko ? '다음 주 운동 가능 시간을 저장했어요.' : 'Saved your availability for next week.'}</p>}
    </div>
  </details>
}
