import { useState } from 'react'
import { plannedWorkout } from '../../core/checkIn'
import type { Ui } from '../App'
import { CheckInForm } from './CheckInCard'
import { fmtDay, fmtTime } from '../text/i18n'
import type { HistoryEntry } from '../state/workspace'

export function WorkoutHistory({ ui, empty = false, entries: archive }: { ui: Ui; empty?: boolean; entries?: HistoryEntry[] }) {
  const { lang, t } = ui
  const [editing, setEditing] = useState<string>()
  const entries = archive ?? ui.history()
  if (entries.length === 0 && !empty) return null
  const copy = t.checkIn
  return (
    <section className="card" aria-labelledby="history-title">
      <h2 id="history-title">{copy.history}</h2>
      {entries.length ? <ul className="plain workout-history">
        {entries.map((row) => {
          const { log: entry, zone, scenarioId } = row
          const key = `${scenarioId}:${entry.workoutId}`
          return <li key={key}>
            <p><strong>{t.workout[entry.workoutType]}</strong> <span className="pill">{copy.outcome[entry.outcome]}</span>
              {entry.fileImport?.provider === 'garmin-tcx' && <span className="pill">Garmin TCX</span>}</p>
            <p className="muted small">{fmtDay(entry.dayId, lang)} {fmtTime(entry.start, zone)}</p>
            <p>
              {entry.outcome === 'skipped' ? copy.reason[entry.reason] : `${t.min(entry.actualMin)} · ${copy.effortValue(entry.effort)}`}
            </p>
            {entry.outcome === 'shortened' && <p className="muted small">{copy.actualHint(t.min(entry.plannedMin))}</p>}
            {entry.note && <p className="history-note">{entry.note}</p>}
            {!archive && (editing === key ? <>
              <CheckInForm ui={ui} workout={plannedWorkout(entry)} record={row} onFinish={() => setEditing(undefined)} />
              <button type="button" className="link" onClick={() => setEditing(undefined)}>{lang === 'ko' ? '정정 취소' : 'Cancel correction'}</button>
            </> : <button type="button" className="link" onClick={() => setEditing(key)}>{lang === 'ko' ? '기록 정정' : 'Correct check-in'}</button>)}
          </li>
        })}
      </ul> : <p className="muted">{lang === 'ko' ? '아직 기록한 운동이 없어요.' : 'Your logged workouts will appear here.'}</p>}
    </section>
  )
}
