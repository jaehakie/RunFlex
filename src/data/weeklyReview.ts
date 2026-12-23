import type { AppState } from '../core/engine'
import { taskStatus } from '../core/tasks'
import { MIN } from '../core/time'

export function weeklyReview(state: AppState) {
  const logged = new Map(state.history.map((record) => [record.workoutId, record]))
  const outcomes = { completed: 0, shortened: 0, skipped: 0 }
  let plannedMin = 0
  let actualMin = 0
  let missing = 0
  for (const workout of state.plan.workouts) {
    const record = logged.get(workout.id)
    if (record) {
      outcomes[record.outcome]++
      plannedMin += record.plannedMin
      if (record.outcome !== 'skipped') actualMin += record.actualMin
    } else if (workout.status !== 'dropped') {
      plannedMin += workout.durationMin
      // A run that is already done without a check-in of its own, as in the sample weeks, counts as run to plan.
      if (workout.status === 'completed') { outcomes.completed++; actualMin += workout.durationMin }
      else if (workout.status === 'planned' && workout.start !== null && workout.start + workout.durationMin * MIN <= state.now) missing++
    }
  }
  const tasks = state.tasks.map((task) => ({ id: task.id, kind: task.kind, status: taskStatus(task, state.plan.workouts, state.now) }))
  return { outcomes, plannedMin, actualMin, missing, tasks }
}
