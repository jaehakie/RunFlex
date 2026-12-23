import { CalendarDays } from 'lucide-react'
import { useState } from 'react'
import type { Ui } from '../App'
import { calendarProblemText } from '../state/calendar'

export function CalendarSettings({ ui }: { ui: Ui }) {
  const { t, lang, calendar, dispatch } = ui
  const ko = lang === 'ko'
  const copy = t.calendar
  const { status, active, syncing, switching, lastSync, problemDetail, mismatched, freshness, calendars, selectedCalendars } = calendar
  const connected = Boolean(status?.calendarConnected)
  const account = status?.calendarKey
  const [choices, setChoices] = useState<{ account: string | undefined; keys: string[] }>()
  const current = choices?.account === account && choices ? choices.keys : selectedCalendars
  const available = current.filter((key) => calendars?.some((entry) => entry.key === key))
  const changed = [...available].sort().join() !== selectedCalendars.join()
  const busy = syncing || switching
  const needsEntry = connected && (!active || mismatched)
  const statusText = {
    offline: ko ? '오프라인' : 'Offline',
    switching: ko ? '계정 전환 중' : 'Switching accounts',
    checking: ko ? '일정 확인 중' : 'Checking the calendar',
    stale: ko ? '최신 일정 확인 필요' : 'Needs a new check',
    unverified: ko ? '확인한 일정 없음' : 'Calendar not checked',
    current: ko ? '최신 일정 확인됨' : 'Calendar checked',
  }
  return (
    <section className="card" aria-labelledby="calendar-title">
      <div className="section-heading calendar-card-heading">
        <div className="section-icon sage"><CalendarDays size={20} aria-hidden="true" /></div>
        <h2 id="calendar-title">{copy.title}</h2>
        {status && <span className={`pill ${connected ? 'accent' : 'warn'}`}>{ko ? (connected ? '연결됨' : '연결 안 됨') : (connected ? 'Connected' : 'Disconnected')}</span>}
      </div>
      <p className="muted small">{copy.scope}</p>
      <p className="muted small">{copy.samsung}</p>
      {(connected || active) && <div className="small muted" role="status">
        <p>{statusText[freshness]}</p>
        {lastSync !== null && <p>{ko ? '마지막으로 일정을 확인한 시각' : 'Last successful calendar check'}{' '}
          <time dateTime={new Date(lastSync).toISOString()}>{new Intl.DateTimeFormat(ko ? 'ko-KR' : 'en-GB', {
            dateStyle: 'short', timeStyle: 'short',
          }).format(lastSync)}</time>
        </p>}
      </div>}
      {problemDetail && <p className="alert" role="alert">{calendarProblemText(problemDetail, lang)}</p>}
      {connected && status?.calendarSelectionAvailable && <div>
        {calendars && <fieldset className="checkin-tasks" disabled={busy}>
          <legend>{ko ? '일정에 반영할 캘린더' : 'Calendars to include'}</legend>
          {calendars.map(({ key, label, primary }) => <label className="prep-choice" key={key}>
            <input type="checkbox" checked={current.includes(key)} onChange={(event) => setChoices({ account,
              keys: event.target.checked ? [...current, key] : current.filter((value) => value !== key),
            })} />
            <span>{label}{primary && (ko ? ' · 기본' : ' · Primary')}</span>
          </label>)}
          {!calendars.length && <p className="muted small">{ko ? '선택할 수 있는 캘린더가 없어요.' : 'There are no calendars available to select.'}</p>}
          {calendars.length > 0 && !available.length && <p className="muted small">{ko ? '일정을 확인할 캘린더를 한 개 이상 골라 주세요.' : 'Choose at least one calendar to check.'}</p>}
          {available.length > 20 && <p className="alert">{ko ? '캘린더는 최대 20개까지 선택할 수 있어요.' : 'Select up to 20 calendars.'}</p>}
          {current.some((key) => !available.includes(key)) && <p className="muted small">{ko ? '목록에 없는 캘린더가 있어요. 사용할 캘린더를 다시 확인해 주세요.' : 'A selected calendar is missing. Check the calendars you want to use.'}</p>}
          <div className="actions">
            <button type="button" className="primary" disabled={!changed || !available.length || available.length > 20 || busy || !ui.online}
              onClick={() => { void calendar.selectCalendars(available).then((updated) => { if (updated) setChoices(undefined) }) }}>
              {ko ? '선택한 캘린더 적용' : 'Use selected calendars'}
            </button>
          </div>
        </fieldset>}
        {calendar.catalogProblem && <p className="alert">{calendarProblemText(calendar.catalogProblem, lang)}</p>}
        <button type="button" className="link" disabled={busy || calendar.catalogBusy || !ui.online} onClick={() => { void calendar.refreshCalendars(true) }}>
          {calendar.catalogBusy ? (ko ? '캘린더 목록 불러오는 중' : 'Loading calendar list') : (ko ? '캘린더 목록 새로고침' : 'Refresh calendar list')}
        </button>
      </div>}
      {connected && !status?.calendarSelectionAvailable && <>
        <p className="muted small">{ko ? '이 연결은 기본 캘린더를 읽을 수 있어요. 다른 캘린더도 읽으려면 Google에 다시 연결해 주세요.'
          : 'This connection can read your primary calendar. Reconnect Google to use other calendars.'}</p>
        {selectedCalendars.some((key) => key !== 'primary') && <button type="button" disabled={busy || !ui.online}
          onClick={() => { void calendar.selectCalendars(['primary']) }}>{ko ? '기본 캘린더만 사용' : 'Use only the primary calendar'}</button>}
      </>}
      {needsEntry && ui.hasPersonalPlan && <p className="muted small">{ko
        ? '이 계정의 저장된 계획을 먼저 찾아요. 처음 연결하는 계정에는 이 기기의 목표와 러닝 설정을 가져오거나 새로 정할 수 있어요.'
        : 'RunFlex looks for this account’s saved plan first. For a new account, you can use your local goals and preferences or set up a new plan.'}</p>}
      <div className="actions simulation-controls">
        {connected ? (
          <>
            <button type="button" className="primary" disabled={busy || !ui.online} onClick={() => { void calendar.sync(needsEntry, true) }}>
              {syncing ? copy.syncing : needsEntry && ui.hasPersonalPlan ? (ko ? '계정 계획 열기 또는 로컬 설정 가져오기' : 'Open account plan or use local preferences') : active && !mismatched ? copy.refresh : copy.useCalendar}
            </button>
            {needsEntry && ui.onCalendarSetup && <button type="button" className="secondary" disabled={busy || !ui.online}
              onClick={() => { void calendar.preview().then((fresh) => { if (fresh) ui.onCalendarSetup?.() }) }}>
              {ko ? '러닝 설정 새로 정하기' : 'Set up new running preferences'}
            </button>}
            {active && <button type="button" className="secondary" onClick={() => dispatch({ type: 'leave-calendar' })}>{ui.hasPersonalPlan
              ? (ko ? '내 러닝 계획으로 돌아가기' : 'Return to my running plan') : copy.useSample}</button>}
            <button type="button" className="link center" disabled={switching || !ui.online} onClick={() => { void calendar.connect(true) }}>
              {!status?.calendarSelectionAvailable ? (ko ? 'Google 다시 연결' : 'Reconnect Google Calendar') : (ko ? 'Google 계정 전환' : 'Switch Google account')}
            </button>
            <button type="button" className="link center" disabled={switching || !ui.online} onClick={() => { void calendar.disconnect() }}>{copy.disconnect}</button>
          </>
        ) : status?.calendarConfigured ? (
          <button type="button" className="primary" disabled={switching || !ui.online} onClick={() => { void calendar.connect() }}>{copy.connect}</button>
        ) : problemDetail ? <button type="button" disabled={!ui.online} onClick={() => { void calendar.retryConnection() }}>{copy.refresh}</button>
          : <p className="muted small">{status ? copy.notConfigured : copy.loading}</p>}
      </div>
    </section>
  )
}
