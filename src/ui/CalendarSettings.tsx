import { CalendarDays } from 'lucide-react'
import type { Ui } from './App'

export function CalendarSettings({ ui }: { ui: Ui }) {
  const { t, lang, calendar, dispatch } = ui
  const copy = t.calendar
  const { status, active, syncing, lastSync, problem } = calendar
  const connected = Boolean(status?.calendarConnected)
  return (
    <section className="card" aria-labelledby="calendar-title">
      <div className="section-heading">
        <div className="section-icon sage"><CalendarDays size={20} aria-hidden="true" /></div>
        <h2 id="calendar-title">{copy.title}</h2>
      </div>
      <p className="muted small">{copy.scope}</p>
      <p className="muted small">{copy.samsung}</p>
      {problem === 'connection' && <p className="alert" role="alert">{copy.connectionFailed}</p>}
      {problem === 'sync' && <p className="alert">{copy.syncFailed}</p>}
      {lastSync !== null && active && (
        <p className="small muted">{copy.synced(new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-GB', {
          hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }).format(lastSync))}</p>
      )}
      <div className="actions simulation-controls">
        {connected ? (
          <>
            <button type="button" className="primary" disabled={syncing} onClick={() => { void calendar.sync(!active, true) }}>
              {syncing ? copy.syncing : active ? copy.refresh : copy.useCalendar}
            </button>
            {active && <button type="button" onClick={() => dispatch({ type: 'leave-calendar' })}>{copy.useSample}</button>}
            <button type="button" onClick={() => { void calendar.disconnect() }}>{copy.disconnect}</button>
          </>
        ) : status?.calendarConfigured ? (
          <button type="button" className="primary" onClick={() => { void calendar.connect() }}>{copy.connect}</button>
        ) : <p className="muted small">{status ? copy.notConfigured : copy.loading}</p>}
      </div>
    </section>
  )
}
