import { needsRecovery, RECOVERY_LOOKAHEAD } from './checkIn'
import type { AppState } from './engine'
import { sameWorkout } from './planner'
import { minimumRunMin, spikeLimitMin, validatePlan } from './rules'
import { findPlacements, maxDurationOn, todayIndex } from './slots'
import { addDays, MIN, minutesOfDay, type Interval } from './time'
import type { PlanContext, Workout, WorkoutType } from './types'
import { isHard, workoutBlock } from './workouts'

/** The run the runner picked from the suggestions for the time they have now. */
export interface QuickChoice { workoutType: WorkoutType; durationMin: number }
/** A recovery jog suggested after a hard effort stays this short. */
export const RECOVERY_CAP_MIN = 30

export type RunnerIntent = { kind: 'quick'; window: Interval; version: number } | { kind: 'restore'; decisionId: string; version: number }
export const MAX_QUICK_MIN = 240

export function runnerContext(ctx: PlanContext, intent?: RunnerIntent): PlanContext {
  if (intent?.kind !== 'quick') return ctx
  const now = Math.max(ctx.now, intent.window.start)
  return { ...ctx, now, answers: { ...ctx.answers, ranges: [...ctx.answers.ranges, { interval: intent.window, free: true }] } }
}

export function recovering(state: AppState, dayId: string): boolean {
  return state.history.some((log) => log.dayId <= dayId && addDays(log.dayId, RECOVERY_LOOKAHEAD) >= dayId && needsRecovery(log, log.workoutType)) ||
    Boolean((state.trainingRevision?.basis ?? state.scenario.trainingBasis)?.recover && state.scenario.days.slice(0, RECOVERY_LOOKAHEAD + 1).some((day) => day.id === dayId))
}

export function withinRunnerIntent(state: AppState, ctx: PlanContext, workout: Workout, intent: RunnerIntent): boolean {
  if (workout.status === 'dropped') return true
  const block = workoutBlock(workout, ctx.settings)
  if (!block || !workout.dayId || (isHard(workout.type) && recovering(state, workout.dayId))) return false
  return intent.kind !== 'quick' || (block.start >= intent.window.start && block.end <= intent.window.end)
}

/** The run the runner planned for today, or `moveId` from later in the week, when it can still be changed. */
export function quickTarget(state: AppState, ctx: PlanContext, moveId?: string): { moving?: Workout; blocked: boolean } {
  const day = ctx.days[todayIndex(ctx)]
  const base = state.plan.workouts
  const onDay = day && base.find((workout) => workout.dayId === day.id && workout.status !== 'dropped')
  const moving = moveId ? base.find((run) => run.id === moveId) : onDay
  const blocked = Boolean((moveId && !moving) || (onDay && moving !== onDay) || (moving && (moving.status !== 'planned' ||
    (workoutBlock(moving, ctx.settings)?.start ?? -Infinity) < ctx.now || state.history.some((log) => log.workoutId === moving.id))))
  return { moving, blocked }
}

/** The longest gentle run that may be added or swapped in today. */
export function gentleCapMin(state: AppState, ctx: PlanContext, dayId: string, moving?: Workout): number {
  return Math.min(ctx.profile.typicalEasyMin, spikeLimitMin(ctx, state.plan.workouts), moving?.durationMin ?? Infinity,
    recovering(state, dayId) ? RECOVERY_CAP_MIN : Infinity)
}

/**
 * A run inside `window`. Without a `choice` it keeps the planned run when that fits and otherwise
 * falls back to the longest easy run. A `choice` asks for one exact run: the planned run as it is
 * or shorter, or a gentle run. It never makes a run harder than planned.
 */
export function quickWorkout(state: AppState, ctx: PlanContext, window: Interval, moveId?: string, choice?: QuickChoice): Workout | undefined {
  const day = ctx.days[todayIndex(ctx)]
  if (!day || window.end <= ctx.now || window.end - window.start > MAX_QUICK_MIN * MIN) return
  const base = state.plan.workouts
  const { moving, blocked } = quickTarget(state, ctx, moveId)
  if (blocked) return

  const options = { within: window, ignoreIds: moving ? [moving.id] : [] }
  const hardAllowed = !recovering(state, day.id)
  const normalType = moving?.type ?? 'easy'
  const mayKeep = moving && (hardAllowed || !isHard(normalType))
  const id = moving?.id ?? `quick-${state.seq + 1}`
  function placement(type: Workout['type'], durationMin: number) {
    return findPlacements(ctx, day!, base, durationMin, options).map((slot): Workout => ({
      id, status: 'planned', dayId: day!.id, start: slot.start, type, durationMin,
      homeDayId: moving?.homeDayId ?? day!.id, usualStartMin: moving?.usualStartMin ?? minutesOfDay(slot.start, day!.zone),
      plannedType: type, plannedDurationMin: durationMin,
    })).find((run) => {
      const plan = moving ? base.map((old) => old.id === moving.id ? run : old) : [...base, run]
      return !validatePlan(ctx, plan, base, 'engine').some((v) => v.severity === 'block' && (v.workoutId === id || v.otherId === id))
    })
  }
  const cap = gentleCapMin(state, ctx, day.id, moving)
  if (choice) {
    const { workoutType: type, durationMin } = choice
    if (!Number.isInteger(durationMin) || durationMin < minimumRunMin(ctx.profile, type)) return
    const planned = moving?.type === type
    // A long run cut short is no longer a long run, so it is swapped for an easy run instead.
    const allowed = planned ? mayKeep && durationMin <= moving.durationMin && (type !== 'long' || durationMin === moving.durationMin)
      : (type === 'recovery' || (type === 'easy' && hardAllowed)) && durationMin <= cap
    const run = allowed ? placement(type, durationMin) : undefined
    return run && (!moving || !sameWorkout(run, moving)) ? run : undefined
  }
  if (mayKeep) {
    const same = placement(normalType, moving.durationMin)
    if (same && !sameWorkout(same, moving)) return same
  }
  const type = hardAllowed ? 'easy' : 'recovery'
  const duration = maxDurationOn(ctx, day, base, { ...options, cap })
  if (duration >= minimumRunMin(ctx.profile, type)) {
    const easy = placement(type, duration)
    if (easy && (!moving || !sameWorkout(easy, moving))) return easy
  }
}
