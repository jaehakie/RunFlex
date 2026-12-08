import { dayIndex, todayIndex } from './slots'
import { workoutBlock, isHard } from './workouts'
import type { CheckInInput, PlanContext, PrepTask, RaceGoal, SkipReason, Workout, WorkoutLog, WorkoutType } from './types'

export const SKIP_REASONS: SkipReason[] = ['assignment', 'schedule', 'fatigue', 'other']
export const MAX_NOTE_LENGTH = 300
export const MAX_ACTUAL_MIN = 1440

// Sample targets follow the effort ranges and two-day lookahead from PR #1.
const upperEffort: Record<WorkoutType, number> = { recovery: 3, easy: 4, long: 5, tempo: 7, intervals: 8 }
const RECOVERY_LOOKAHEAD = 2

export function canCheckIn(ctx: PlanContext, workout: Workout): boolean {
  const index = workout.dayId === null ? -1 : dayIndex(ctx, workout.dayId)
  return workout.status === 'planned' && workout.start !== null && index >= 0 && index <= todayIndex(ctx)
}

export function makeWorkoutLog(
  ctx: PlanContext,
  workout: Workout,
  workouts: Workout[],
  tasks: PrepTask[],
  input: CheckInInput,
): WorkoutLog | null {
  if (!canCheckIn(ctx, workout)) return null
  const { outcome, note } = input
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH)) return null
  if (outcome === 'skipped') {
    if (!SKIP_REASONS.includes(input.reason)) return null
  } else {
    if (outcome !== 'completed' && outcome !== 'shortened') return null
    if (!Number.isInteger(input.effort) || input.effort < 1 || input.effort > 10) return null
    if (!Number.isInteger(input.actualMin) || input.actualMin < 1 || input.actualMin > MAX_ACTUAL_MIN) return null
    if (outcome === 'shortened' ? input.actualMin >= workout.durationMin : input.actualMin < workout.durationMin) return null
    if (input.taskResults && Object.entries(input.taskResults).some(([id, result]) => (
      (result !== 'done' && result !== 'not-done') || !tasks.some((t) => (
        t.id === id && t.workoutId === workout.id && t.result !== 'done' && t.minDurationMin <= input.actualMin
      ))
    ))) return null
  }

  const needsRecovery = outcome === 'skipped' ? input.reason === 'fatigue' : input.effort >= upperEffort[workout.type] + 2
  let recoveryTargetId: string | undefined
  if (needsRecovery) {
    const workoutDay = dayIndex(ctx, workout.dayId!)
    const targetDays = ctx.days.slice(workoutDay, workoutDay + RECOVERY_LOOKAHEAD + 1).map((day) => day.id)
    recoveryTargetId = workouts
      .filter((w) => w.id !== workout.id && w.status === 'planned' && isHard(w.type) && w.dayId !== null && (
        targetDays.includes(w.dayId) && (workoutBlock(w, ctx.settings)?.start ?? -Infinity) >= ctx.now
      ))
      .sort((a, b) => a.start! - b.start!)[0]?.id
  }

  return {
    ...input,
    note: note?.trim() || undefined,
    workoutId: workout.id,
    workoutType: workout.type,
    plannedMin: workout.durationMin,
    dayId: workout.dayId!,
    start: workout.start!,
    recoveryTargetId,
  }
}

export function isRaceGoal(value: unknown): value is RaceGoal {
  if (!value || typeof value !== 'object') return false
  const goal = value as Partial<RaceGoal>
  if (goal.goal !== 'finish' || !goal.name || !(['en', 'ko'] as const).every((lang) => {
    const name = goal.name?.[lang]
    return typeof name === 'string' && Boolean(name.trim()) && name.length <= 80
  })) return false
  if (typeof goal.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(goal.date)) return false
  const date = new Date(goal.date + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(goal.date)
}
