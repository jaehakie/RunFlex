import { contextOf, type AppState } from './engine'
import { minimumRunMin, validatePlan } from './rules'
import { classifyBlock, findPlacements, maxDurationOn, todayIndex } from './slots'
import type { Workout } from './types'
import { workoutBlock } from './workouts'

export interface WorkoutAlternative {
  kind: 'keep' | 'short' | 'move' | 'rest'
  workout: Workout
  confirm?: boolean
}

export function workoutAlternatives(state: AppState, workout: Workout): WorkoutAlternative[] {
  const ctx = contextOf(state)
  const day = ctx.days.find((value) => value.id === workout.dayId)
  if (!day || workout.status !== 'planned' || (workoutBlock(workout, ctx.settings)?.start ?? 0) < state.now) return []
  const plan = state.plan.workouts
  const options = { ignoreIds: [workout.id], targetMin: workout.usualStartMin }
  const alternatives: WorkoutAlternative[] = []
  const valid = (alternative: Workout) => !validatePlan(ctx, plan.map((run) => run.id === workout.id ? alternative : run), plan, 'engine')
    .some((issue) => issue.severity === 'block' && (issue.workoutId === workout.id || issue.otherId === workout.id))

  if (valid(workout)) alternatives.push({ kind: 'keep', workout, confirm: classifyBlock(ctx, day, workoutBlock(workout, ctx.settings)!).level === 'candidate' })
  const short = maxDurationOn(ctx, day, plan, { ...options, cap: Math.min(30, ctx.profile.typicalEasyMin, workout.durationMin - 5), confirmedOnly: true })
  if (short >= minimumRunMin(ctx.profile, 'easy')) {
    const candidate = findPlacements(ctx, day, plan, short, options).find((slot) => slot.certainty.level === 'confirmed')
    if (candidate) {
      const run = { ...workout, type: 'easy' as const, durationMin: short, start: candidate.start }
      if (valid(run)) alternatives.push({ kind: 'short', workout: run })
    }
  }

  const later = ctx.days.slice(todayIndex(ctx)).filter((value) => value.id !== day.id)
  const moved = later.flatMap((value) => findPlacements(ctx, value, plan, workout.durationMin, options)).map((slot) => ({
    kind: 'move' as const, workout: { ...workout, dayId: slot.dayId, start: slot.start }, confirm: slot.certainty.level === 'candidate',
  })).filter((item) => valid(item.workout)).sort((a, b) => Number(a.confirm) - Number(b.confirm) || a.workout.start - b.workout.start)[0]
  if (moved) alternatives.push(moved)
  return [...alternatives, { kind: 'rest', workout: { ...workout, status: 'dropped', dayId: null, start: null } }]
}
