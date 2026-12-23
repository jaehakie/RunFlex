import { dayIndex, todayIndex } from './slots'
import { workoutBlock, isHard } from './workouts'
import type { CheckInInput, PlanContext, PrepTask, RaceGoal, SkipReason, Workout, WorkoutLog, WorkoutType } from './types'

export const SKIP_REASONS: SkipReason[] = ['assignment', 'schedule', 'fatigue', 'other']
export const MAX_NOTE_LENGTH = 300
export const MAX_ACTUAL_MIN = 1440

// Sample targets follow the effort ranges and two-day lookahead from PR #1.
export const effortTargets: Record<WorkoutType, readonly [number, number]> = {
  recovery: [1, 3], easy: [2, 4], long: [3, 5], tempo: [6, 7], intervals: [7, 8],
}
export const RECOVERY_LOOKAHEAD = 2

export function needsRecovery(input: CheckInInput, type: WorkoutType): boolean {
  return input.outcome === 'skipped' ? input.reason === 'fatigue' : input.effort >= effortTargets[type][1] + 2
}

export function plannedWorkout(log: WorkoutLog): Workout {
  return {
    id: log.workoutId, type: log.workoutType, durationMin: log.plannedMin, plannedType: log.workoutType,
    plannedDurationMin: log.plannedMin, homeDayId: log.dayId, usualStartMin: 0,
    dayId: log.dayId, start: log.start, status: 'planned',
  }
}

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
  if (input.fileImport && (input.fileImport.provider !== 'garmin-tcx' || !Number.isSafeInteger(input.fileImport.start) ||
      input.fileImport.start <= 0 || input.fileImport.start > ctx.now)) return null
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

  let recoveryTargetId: string | undefined
  if (needsRecovery(input, workout.type)) {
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
  if (goal.id !== undefined && (typeof goal.id !== 'string' || !goal.id || goal.id.length > 1100)) return false
  if ((goal.goal !== 'finish' && goal.goal !== 'consistency') || !goal.name || !(['en', 'ko'] as const).every((lang) => {
    const name = goal.name?.[lang]
    return typeof name === 'string' && Boolean(name.trim()) && name.length <= 80
  })) return false
  if (goal.goal === 'consistency' && goal.date === '') return true
  if (typeof goal.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(goal.date)) return false
  const date = new Date(goal.date + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(goal.date)
}
