import { ClipboardList } from 'lucide-react'
import type { Ui } from './App'
import { when } from './describe'

export function WorkoutHistory({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  if (state.history.length === 0) return null
  const copy = t.checkIn
  const entries = [...state.history].sort((a, b) => b.start - a.start)
  return (
    <section className="card" aria-labelledby="history-title">
      <div className="section-heading">
        <div className="section-icon sage"><ClipboardList size={20} aria-hidden="true" /></div>
        <h2 id="history-title">{copy.history}</h2>
      </div>
      <ul className="plain workout-history">
        {entries.map((entry) => (
          <li key={entry.workoutId}>
            <p><strong>{t.workout[entry.workoutType]}</strong> <span className="pill">{copy.outcome[entry.outcome]}</span></p>
            <p className="muted small">{when(state, lang, entry.dayId, entry.start)}</p>
            <p>
              {entry.outcome === 'skipped' ? copy.reason[entry.reason] : `${t.min(entry.actualMin)} · ${copy.effortValue(entry.effort)}`}
            </p>
            {entry.outcome === 'shortened' && <p className="muted small">{copy.actualHint(t.min(entry.plannedMin))}</p>}
            {entry.note && <p className="history-note">{entry.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}
