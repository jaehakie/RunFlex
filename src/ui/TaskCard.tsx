import { Activity, Droplet, Flag } from 'lucide-react'
import { taskStatus } from '../core/tasks'
import type { PrepTask, Workout } from '../core/types'
import type { Ui } from './App'
import { workoutWhen } from './describe'

export function TaskCard({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  if (state.tasks.length === 0) return null

  const describe = (task: PrepTask, workouts: Workout[]) => {
    const status = taskStatus(task, workouts)
    const carrier = workouts.find((w) => w.id === task.workoutId)
    const text = status === 'open' && task.result === 'not-done'
      ? t.tasks.notDone
      : t.tasks.status[status](carrier ? workoutWhen(state, lang, carrier, ui.destination?.zone) : '')
    return { status, text }
  }

  return (
    <section className="card" aria-labelledby="tasks-title">
      <div className="section-heading">
        <div className="section-icon peach"><Flag size={20} aria-hidden="true" /></div>
        <h2 id="tasks-title">{t.tasks.title}</h2>
      </div>
      <ul className="tasks">
        {state.tasks.map((task) => {
          const accepted = describe(task, state.plan.workouts)
          const proposed = state.pending ? describe(task, state.pending.workouts) : null
          const changed = proposed && proposed.text !== accepted.text
          const canRecord = accepted.status === 'ran' || task.result === 'not-done'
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
