import type { WorkoutType } from '../core/types'
import { structureOf, type Effort, type Step } from '../core/workouts'

/**
 * Pace for each effort as a share of the runner's own easy pace, fastest first. These are working
 * assumptions, recorded with their limits in docs/running-training-references.md. Effort stays the
 * main guide; the pace only shows roughly what that effort looks like on a watch.
 */
const EFFORT_SHARE: Record<Effort, readonly [number, number]> = {
  'very-easy': [1.05, 1.12],
  easy: [0.97, 1.05],
  'comfortably-hard': [0.8, 0.84],
  hard: [0.73, 0.77],
}
const PACE_STEP_SEC = 5

/** Fastest and slowest pace for an effort, in seconds per kilometre. */
export function paceRange(effort: Effort, easySec: number): [number, number] {
  const [fast, slow] = EFFORT_SHARE[effort]
  const round = (sec: number) => Math.round(sec / PACE_STEP_SEC) * PACE_STEP_SEC
  return [round(easySec * fast), round(easySec * slow)]
}

function stepKm(step: Step, easySec: number): number {
  const pace = (effort: Effort) => { const [fast, slow] = paceRange(effort, easySec); return (fast + slow) / 2 }
  if (!step.reps) return step.minutes * 60 / pace(step.effort)
  const { count, hardMin, easyMin } = step.reps
  return count * (hardMin * 60 / pace('hard') + easyMin * 60 / pace('very-easy'))
}

/** Roughly how far a workout goes at the runner's paces, to one decimal place. */
export function estimateKm(type: WorkoutType, durationMin: number, easySec: number): number {
  const km = structureOf(type, durationMin).reduce((sum, step) => sum + stepKm(step, easySec), 0)
  return Math.round(km * 10) / 10
}

/** The effort of the part that defines the workout. */
export function mainEffort(type: WorkoutType, durationMin: number): Effort {
  const steps = structureOf(type, durationMin)
  return (steps.find((step) => step.kind === 'main' || step.kind === 'repeats') ?? steps[0]!).effort
}
