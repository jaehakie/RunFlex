import { Activity, Droplet, Flag } from 'lucide-react'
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
      <div className="section-heading">
        <div className="section-icon peach"><Flag size={20} aria-hidden="true" /></div>
        <h2 id="tasks-title">{t.tasks.title}</h2>
      </div>
      <ul className="tasks">
        {state.tasks.map((task) => {
          const accepted = describe(task, state.plan.workouts)
          const proposed = state.pending ? describe(task, state.pending.workouts) : null
          const changed = proposed && proposed.text !== accepted.text
          const Icon = task.kind === 'fueling-rehearsal' ? Droplet : Activity
          return (
            <li key={task.id} className={`task task-${accepted.status}`}>
              <div className="section-icon sage"><Icon size={17} aria-hidden="true" /></div>
              <div>
                <strong>{t.tasks.kind[task.kind]}</strong>
                <p className="muted small">{t.tasks.detail[task.kind]} {t.tasks.needs(task.minDurationMin)}</p>
                <p className="task-status">{changed && <strong>{t.tasks.accepted} · </strong>}{accepted.text}</p>
                {changed && <p className="task-status is-proposed"><strong>{t.tasks.proposed} · </strong>{proposed.text}</p>}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
