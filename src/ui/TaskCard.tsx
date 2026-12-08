import { taskStatus } from '../core/tasks'
import type { PrepTask, Workout } from '../core/types'
import type { Ui } from './App'
import { workoutWhen } from './describe'

export function TaskCard({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  if (state.tasks.length === 0) return null

  const describe = (task: PrepTask, workouts: Workout[]) => {
    const status = taskStatus(task, workouts)
    const carrier = workouts.find((w) => w.id === task.workoutId)
    return { status, text: t.tasks.status[status](carrier ? workoutWhen(state, lang, carrier) : '') }
  }

  return (
    <section className="card" aria-labelledby="tasks-title">
      <h2 id="tasks-title">{t.tasks.title}</h2>
      <ul className="tasks">
        {state.tasks.map((task) => {
          const accepted = describe(task, state.plan.workouts)
          const proposed = state.pending ? describe(task, state.pending.workouts) : null
          const changed = proposed && proposed.text !== accepted.text
          return (
            <li key={task.id} className={`task task-${accepted.status}`}>
              <strong>{t.tasks.kind[task.kind]}</strong>
              <p className="muted small">{t.tasks.detail[task.kind]} {t.tasks.needs(task.minDurationMin)}</p>
              <p>{changed && <strong>{t.tasks.accepted} · </strong>}{accepted.text}</p>
              {changed && <p><strong>{t.tasks.proposed} · </strong>{proposed.text}</p>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
