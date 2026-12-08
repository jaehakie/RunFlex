import { ClipboardCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { canCheckIn, MAX_ACTUAL_MIN, MAX_NOTE_LENGTH, SKIP_REASONS } from '../core/checkIn'
import { contextOf } from '../core/engine'
import type { CheckInInput, SkipReason, TaskResult, Workout } from '../core/types'
import type { Ui } from './App'
import { workoutWhen } from './describe'

const OUTCOMES = ['completed', 'shortened', 'skipped'] as const
const EFFORT = Array.from({ length: 10 }, (_, index) => index + 1)

export function CheckInCard({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const [selection, setSelection] = useState('')
  const ctx = contextOf(state)
  const eligible = state.plan.workouts.filter((w) => canCheckIn(ctx, w)).sort((a, b) => b.start! - a.start!)
  const workout = eligible.find((w) => w.id === selection) ?? eligible[0]
  if (!workout) return null

  return (
    <details id="check-in" className="card workout-details checkin-card" open={state.history.length === 0 && Boolean(state.scenario.awaitingCheckIn)}>
      <summary>
        <span className="section-heading"><ClipboardCheck size={20} aria-hidden="true" />{t.checkIn.title}</span>
      </summary>
      {eligible.length > 1 ? (
        <label className="field">
          <span>{t.checkIn.workout}</span>
          <select value={workout.id} onChange={(event) => setSelection(event.target.value)}>
            {eligible.map((w) => <option key={w.id} value={w.id}>{t.workout[w.type]} · {workoutWhen(state, lang, w)}</option>)}
          </select>
        </label>
      ) : <p className="muted small">{t.workout[workout.type]} · {workoutWhen(state, lang, workout)}</p>}
      <CheckInForm key={workout.id} ui={ui} workout={workout} />
    </details>
  )
}

function CheckInForm({ ui, workout }: { ui: Ui; workout: Workout }) {
  const { state, dispatch, t } = ui
  const copy = t.checkIn
  const [outcome, setOutcome] = useState<CheckInInput['outcome']>('completed')
  const [actual, setActual] = useState(String(workout.durationMin))
  const [effort, setEffort] = useState('')
  const [reason, setReason] = useState<SkipReason | ''>('')
  const [note, setNote] = useState('')
  const [taskResults, setTaskResults] = useState<Record<string, TaskResult | ''>>({})
  const tasks = state.tasks.filter((task) => (
    task.workoutId === workout.id && task.result !== 'done' && task.minDurationMin <= Number(actual)
  ))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (outcome === 'skipped') {
      if (reason) dispatch({ type: 'check-in', workoutId: workout.id, input: { outcome, reason, note } })
      return
    }
    const results: Record<string, TaskResult> = {}
    for (const task of tasks) {
      const result = taskResults[task.id]
      if (result) results[task.id] = result
    }
    dispatch({ type: 'check-in', workoutId: workout.id, input: { outcome, actualMin: Number(actual), effort: Number(effort), note, taskResults: results } })
  }

  return (
    <form className="checkin-form" onSubmit={submit}>
      <label className="field">
        <span>{copy.outcomeLabel}</span>
        <select value={outcome} onChange={(event) => {
          const next = event.target.value as CheckInInput['outcome']
          setOutcome(next)
          setActual(String(next === 'shortened' ? Math.max(1, workout.durationMin - 5) : workout.durationMin))
        }}>
          {OUTCOMES.map((option) => <option key={option} value={option}>{copy.outcome[option]}</option>)}
        </select>
      </label>
      {outcome === 'skipped' ? (
        <label className="field">
          <span>{copy.skipReason}</span>
          <select required value={reason} onChange={(event) => setReason(event.target.value as SkipReason)}>
            <option value="">{copy.choose}</option>
            {SKIP_REASONS.map((option) => <option key={option} value={option}>{copy.reason[option]}</option>)}
          </select>
        </label>
      ) : (
        <>
          <label className="field">
            <span>{copy.actual}</span>
            <input type="number" inputMode="numeric" required value={actual} onChange={(event) => setActual(event.target.value)}
              min={outcome === 'shortened' ? 1 : workout.durationMin} max={outcome === 'shortened' ? workout.durationMin - 1 : MAX_ACTUAL_MIN} />
            <small className="muted">{copy.actualHint(t.min(workout.durationMin))}</small>
          </label>
          <label className="field">
            <span>{copy.effort}</span>
            <select value={effort} onChange={(event) => setEffort(event.target.value)} required>
              <option value="">{copy.choose}</option>
              {EFFORT.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
            <small className="muted">{copy.effortHint}</small>
          </label>
          {tasks.length > 0 && (
            <fieldset className="checkin-tasks">
              <legend>{copy.taskResults}</legend>
              {tasks.map((task) => (
                <label key={task.id} className="field">
                  <span>{t.tasks.kind[task.kind]}</span>
                  <select value={taskResults[task.id] ?? ''} onChange={(event) => (
                    setTaskResults({ ...taskResults, [task.id]: event.target.value as TaskResult | '' })
                  )}>
                    <option value="">{copy.taskLater}</option>
                    <option value="done">{copy.taskDone}</option>
                    <option value="not-done">{copy.taskOpen}</option>
                  </select>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      <label className="field">
        <span>{copy.note}</span>
        <textarea rows={2} maxLength={MAX_NOTE_LENGTH} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <button type="submit" className="primary">{copy.save}</button>
    </form>
  )
}
