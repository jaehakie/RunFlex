import type { PrepTask, TaskStatus, Workout } from './types'

/**
 * A task's status follows the workout that carries it, so a task can never drift out of sync
 * with the plan: it is scheduled only while that workout is planned and long enough.
 */
export function taskStatus(task: PrepTask, workouts: Workout[]): TaskStatus {
  if (task.result === 'done') return 'done'
  const carrier = workouts.find((w) => w.id === task.workoutId)
  if (!carrier || carrier.status === 'dropped') return 'open'
  if (carrier.durationMin < task.minDurationMin) return 'open'
  if (carrier.status !== 'completed') return 'scheduled'
  return task.result === 'not-done' ? 'open' : 'ran'
}
