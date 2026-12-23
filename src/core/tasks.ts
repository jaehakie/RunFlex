import { MIN } from './time'
import type { PrepTask, PrepTaskKind, RaceGoal, TaskStatus, Workout } from './types'

export const preparationTasks: PrepTask[] = [
  { id: 'starter-late-check', kind: 'late-run-check', workoutId: 'starter-long', minDurationMin: 75 },
  { id: 'starter-fueling', kind: 'fueling-rehearsal', workoutId: 'starter-long', minDurationMin: 90 },
]

export const raceKey = (race: RaceGoal) => race.id ?? JSON.stringify([race.goal, race.date, race.name.en, race.name.ko])

export const prepKinds: PrepTaskKind[] = preparationTasks.map((task) => task.kind)

/** A preview may introduce a different carrier before the confirmed plan is rebound. */
export function taskWorkout(task: PrepTask, workouts: Workout[], now?: number): Workout | undefined {
  const linked = workouts.find((w) => w.id === task.workoutId)
  if (!task.tracked || (linked?.type === 'long' && linked.status === 'planned')) return linked
  return workouts.find((w) => w.type === 'long' && w.status === 'planned' && w.start !== null &&
    (now === undefined || w.start + w.durationMin * MIN > now)) ?? linked
}

/**
 * A task's status follows the workout that carries it, so a task can never drift out of sync
 * with the plan: it is scheduled only while that workout is planned and long enough.
 */
export function taskStatus(task: PrepTask, workouts: Workout[], now?: number): TaskStatus {
  if (task.result === 'done') return 'done'
  const carrier = taskWorkout(task, workouts, now)
  if (!carrier || carrier.status === 'dropped') return 'open'
  if (carrier.type !== 'long' || carrier.durationMin < task.minDurationMin) return 'open'
  if (task.tracked && (carrier.status === 'completed' || (now !== undefined && carrier.start !== null && carrier.start + carrier.durationMin * MIN <= now))) return 'open'
  if (carrier.status !== 'completed') return 'scheduled'
  return task.result === 'not-done' ? 'open' : 'ran'
}
