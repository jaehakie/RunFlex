import { Activity, Droplet } from 'lucide-react'
import { taskStatus, taskWorkout } from '../../core/tasks'
import type { PrepTask, Workout } from '../../core/types'
import type { Ui } from '../App'
import { workoutWhen } from '../text/describe'
import { travelZone } from '../state/travel'

export function TaskCard({ ui, showProgress = false, compare = true }: { ui: Ui; showProgress?: boolean; compare?: boolean }) {
  const { state, dispatch, lang, t } = ui
  if (state.tasks.length === 0) return showProgress ? <p className="card muted">{lang === 'ko' ? '이번 주에 추적할 준비 과제가 없어요.' : 'There are no race preparation tasks this week.'}</p> : null
  const done = state.tasks.filter((task) => taskStatus(task, state.plan.workouts, state.now) === 'done').length

  const describe = (task: PrepTask, workouts: Workout[]) => {
    const status = taskStatus(task, workouts, state.now)
    const carrier = taskWorkout(task, workouts, state.now)
    const text = status === 'open' && task.result === 'not-done'
      ? t.tasks.notDone
      : t.tasks.status[status](carrier ? workoutWhen(state, lang, carrier, travelZone(ui.trips, ui.destination, carrier.start)) : '')
    return { status, text }
  }

  return (
    <section className="card" aria-labelledby="tasks-title">
      <div className="section-heading">
        <h2 id="tasks-title">{t.tasks.title}</h2>
        {showProgress && <span className="pill accent">{done} / {state.tasks.length}</span>}
      </div>
      {showProgress && <progress value={done} max={state.tasks.length} aria-label={t.tasks.title} />}
      <ul className="tasks">
        {state.tasks.map((task) => {
          const accepted = describe(task, state.plan.workouts)
          const proposed = compare && state.pending ? describe(task, state.pending.workouts) : null
          const changed = proposed && proposed.text !== accepted.text
          const canRecord = !state.preparation && (accepted.status === 'ran' || task.result === 'not-done')
          const Icon = task.kind === 'fueling-rehearsal' ? Droplet : Activity
          return (
            <li key={task.id} className={`task task-${accepted.status}`}>
              <div className="section-icon sage"><Icon size={17} aria-hidden="true" /></div>
              <div>
                <strong>{t.tasks.kind[task.kind]}</strong>
                <p className="muted small">{t.tasks.detail[task.kind]} {t.tasks.needs(task.minDurationMin)}</p>
                <p className="task-status">{changed && <strong>{t.tasks.accepted} · </strong>}{accepted.text}</p>
                {changed && <p className="task-status is-proposed"><strong>{t.tasks.proposed} · </strong>{proposed.text}</p>}
                {canRecord && (
                  <div className="task-results actions" role="group" aria-label={t.tasks.kind[task.kind]}>
                    <button type="button" onClick={() => dispatch({ type: 'set-task-result', taskId: task.id, result: 'done' })}>{t.tasks.result.done}</button>
                    {accepted.status === 'ran' && <button type="button" onClick={() => dispatch({ type: 'set-task-result', taskId: task.id, result: 'not-done' })}>{t.tasks.result['not-done']}</button>}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
