import { useId, useState, type FormEvent } from 'react'
import { canCheckIn, MAX_ACTUAL_MIN, MAX_NOTE_LENGTH, SKIP_REASONS } from '../../core/checkIn'
import { checkInTasks, contextOf } from '../../core/engine'
import type { CheckInInput, SkipReason, TaskResult, Workout } from '../../core/types'
import type { Ui } from '../App'
import { workoutWhen } from '../text/describe'
import { FieldRow } from './ScreenLayout'
import { WorkoutEffort } from './WorkoutEffort'
import type { HistoryEntry } from '../state/workspace'

const OUTCOMES = ['completed', 'shortened', 'skipped'] as const

export function CheckInCard({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const [selection, setSelection] = useState('')
  const ctx = contextOf(state)
  const eligible = state.plan.workouts.filter((w) => canCheckIn(ctx, w)).sort((a, b) => b.start! - a.start!)
  const workout = eligible.find((w) => w.id === selection) ?? eligible[0]
  if (!workout) return <p className="card muted">{lang === 'ko' ? '지금 기록할 운동이 없어요.' : 'There are no workouts to log right now.'}</p>

  return (
    <section className="card checkin-card" aria-labelledby="checkin-card-title">
      <h2 className="visually-hidden" id="checkin-card-title">{t.checkIn.title}</h2>
      {eligible.length > 1 ? (
        <label className="field">
          <span>{t.checkIn.workout}</span>
          <select value={workout.id} onChange={(event) => setSelection(event.target.value)}>
            {eligible.map((w) => <option key={w.id} value={w.id}>{t.workout[w.type]} · {workoutWhen(state, lang, w)}</option>)}
          </select>
        </label>
      ) : <p className="row-copy checkin-workout"><strong>{t.workout[workout.type]}</strong><small>{workoutWhen(state, lang, workout)}</small></p>}
      <CheckInForm key={workout.id} ui={ui} workout={workout} />
    </section>
  )
}

export function CheckInForm({ ui, workout, record, onFinish }: { ui: Ui; workout: Workout; record?: HistoryEntry; onFinish?: () => void }) {
  const { state, dispatch, t } = ui
  const copy = t.checkIn
  const id = useId()
  const previous = record?.log
  const actualLog = previous?.outcome === 'skipped' ? undefined : previous
  const [outcome, setOutcome] = useState<CheckInInput['outcome']>(previous?.outcome ?? 'completed')
  const [actual, setActual] = useState(String(actualLog?.actualMin ?? workout.durationMin))
  const [effort, setEffort] = useState(actualLog ? String(actualLog.effort) : '')
  const [reason, setReason] = useState<SkipReason | ''>(previous?.outcome === 'skipped' ? previous.reason : '')
  const [note, setNote] = useState(previous?.note ?? '')
  const [taskResults, setTaskResults] = useState<Record<string, TaskResult | ''>>(actualLog?.taskResults ?? {})
  const tasks = (record ? previous?.preparation?.tasks ?? [] : checkInTasks(state, workout)).filter((task) => task.minDurationMin <= Number(actual))
  const tracked = record ? Boolean(previous?.preparation) : Boolean(state.preparation)

  function save(input: CheckInInput) {
    dispatch(record ? { type: 'correct-workout-record', scenarioId: record.scenarioId, workoutId: workout.id, input }
      : { type: 'check-in', workoutId: workout.id, input })
    onFinish?.()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (outcome === 'skipped') {
      if (reason) save({ outcome, reason, note })
      return
    }
    if (!effort) return
    const results: Record<string, TaskResult> = {}
    for (const task of tasks) {
      const result = taskResults[task.id]
      if (result) results[task.id] = result
    }
    save({ outcome, actualMin: Number(actual), effort: Number(effort), note, taskResults: results })
  }

  return (
    <form className="checkin-form" onSubmit={submit}>
      <fieldset className="form-section checkin-outcomes">
        <legend className="form-label">{copy.outcomeLabel}</legend>
        <div className="segmented">{OUTCOMES.map((option) => <label key={option}>
          <input type="radio" className="visually-hidden" name={`${id}-outcome`} value={option} checked={outcome === option} onChange={() => {
            setOutcome(option)
            setActual(String(option === 'shortened' ? Math.max(1, workout.durationMin - 5) : workout.durationMin))
          }} /><span>{copy.outcome[option]}</span>
        </label>)}</div>
      </fieldset>
      {outcome === 'skipped' ? (
        <div className="field-group"><FieldRow label={copy.skipReason} htmlFor={`${id}-reason`}>
          <select id={`${id}-reason`} required value={reason} onChange={(event) => setReason(event.target.value as SkipReason)}>
            <option value="">{copy.choose}</option>
            {SKIP_REASONS.map((option) => <option key={option} value={option}>{copy.reason[option]}</option>)}
          </select>
        </FieldRow></div>
      ) : (
        <>
          <div className="field-group"><FieldRow label={copy.actual} hint={copy.actualHint(t.min(workout.durationMin))} htmlFor={`${id}-actual`}>
            <span className="unit-input"><input id={`${id}-actual`} type="number" inputMode="numeric" required value={actual} onChange={(event) => setActual(event.target.value)}
              min={outcome === 'shortened' ? 1 : workout.durationMin} max={outcome === 'shortened' ? workout.durationMin - 1 : MAX_ACTUAL_MIN} />
              <span aria-hidden="true">{ui.lang === 'ko' ? '분' : 'min'}</span></span>
          </FieldRow></div>
          <label className="field effort-field">
            <span>{copy.effort}</span><strong aria-hidden="true">{effort ? `${effort} / 10` : '–'}</strong>
            <input type="range" min="0" max="10" step="1" value={effort || '0'}
              aria-valuetext={effort ? copy.effortValue(Number(effort)) : copy.choose} aria-describedby={`${id}-effort`}
              onChange={(event) => setEffort(event.target.value === '0' ? '' : event.target.value)} />
            <span className="effort-scale" aria-hidden="true"><span>{ui.lang === 'ko' ? '아주 편함' : 'Very easy'}</span><span>{ui.lang === 'ko' ? '최대로 힘듦' : 'Hardest'}</span></span>
            <small id={`${id}-effort`} className="visually-hidden">{copy.effortHint}</small>
          </label>
          <p className="note"><span><WorkoutEffort type={workout.type} lang={ui.lang} /></span></p>
          {tasks.length > 0 && (
            <fieldset className="form-section">
              <legend className="form-label">{copy.taskResults}</legend>
              <div className="field-group">{tasks.map((task) => (
                tracked ? <label key={task.id} className="prep-choice">
                  <input type="checkbox" checked={taskResults[task.id] === 'done'} onChange={(event) => (
                    setTaskResults({ ...taskResults, [task.id]: event.target.checked ? 'done' : '' })
                  )} />
                  <span>{t.tasks.kind[task.kind]}</span>
                </label> : <FieldRow key={task.id} label={t.tasks.kind[task.kind]} htmlFor={`${id}-${task.id}`}>
                  <select id={`${id}-${task.id}`} value={taskResults[task.id] ?? ''} onChange={(event) => (
                    setTaskResults({ ...taskResults, [task.id]: event.target.value as TaskResult | '' })
                  )}>
                    <option value="">{copy.taskLater}</option>
                    <option value="done">{copy.taskDone}</option>
                    <option value="not-done">{copy.taskOpen}</option>
                  </select>
                </FieldRow>
              ))}</div>
              {tracked && <p className="muted small">{ui.lang === 'ko' ? '실제로 완료한 과제만 체크해 주세요.' : 'Select the tasks you actually completed.'}</p>}
            </fieldset>
          )}
        </>
      )}
      <label className="field">
        <span>{copy.note}</span>
        <textarea rows={2} maxLength={MAX_NOTE_LENGTH} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      {outcome !== 'skipped' && !effort && <p className="muted small form-hint">{ui.lang === 'ko' ? '체감 강도를 고르면 기록을 남길 수 있어요.' : 'Choose an effort level to save your workout.'}</p>}
      <button type="submit" className="primary" disabled={outcome === 'skipped' ? !reason : !effort}>{copy.save}</button>
    </form>
  )
}
