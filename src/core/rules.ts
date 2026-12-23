import { contains, overlaps, zonedToInstant } from './time'
import { dayIndex, isBlocking, raceLimit } from './slots'
import type { PlanContext, Profile, Workout, WorkoutType } from './types'
import { isHard, workoutBlock } from './workouts'

// Default training rules. docs/running-training-references.md and progress.md record where each
// one comes from and which are assumptions.

/** Below this an easy run is not worth the preparation; the coach suggests rest. */
export const MIN_RUN_MIN = 20
export const MIN_SHORT_EASY_MIN = 5
/** A long run shortened below this is dropped for the week. */
export const MIN_LONG_MIN = 60
/** A run more than 10% longer than the longest run of the past 30 days is a distance spike. */
export const SPIKE_RATIO = 1.1
/**
 * Under 50 minutes 10% is less than one 5-minute step, so a run may be one step longer instead. A RunFlex assumption.
 * It applies to weeks planned with it: `Profile.spikeStepMin`.
 */
export const SPIKE_STEP_MIN = 5
/** Guideline share of weekly running for the long run. Shown as a note and never enforced. */
export const LONG_SHARE_GUIDE = 0.3

export function minimumRunMin(profile: Profile, type: WorkoutType): number {
  return profile.shortEasyRuns && (type === 'easy' || type === 'recovery') ? MIN_SHORT_EASY_MIN : MIN_RUN_MIN
}

export type ViolationCode =
  | 'runner-intent'
  | 'in-past'
  | 'outside-day-window'
  | 'overlap-event'
  | 'unavailable-range'
  | 'too-short'
  | 'spike'
  | 'overlap-workout'
  | 'two-on-day'
  | 'hard-adjacent'
  | 'multiple-long'
  | 'completed-changed'
  | 'race-date'
  | 'long-run-taper'

export interface Violation {
  code: ViolationCode
  workoutId: string
  otherId?: string
  eventId?: string
  /** `block` stops a proposal from being shown or applied. `warn` is shown to the runner. */
  severity: 'block' | 'warn'
}

const active = (w: Workout) => w.status !== 'dropped'
const upcoming = (ctx: PlanContext, w: Workout) => w.status === 'planned' && w.start !== null && w.start >= ctx.now

function sameSchedule(a: Workout, b: Workout): boolean {
  return (
    a.type === b.type && a.durationMin === b.durationMin && a.dayId === b.dayId && a.start === b.start && a.status === b.status
  )
}

/** The longest run the runner has recently finished, counting runs completed this week. */
export function longestRecentRunMin(ctx: PlanContext, workouts: Workout[]): number {
  const completed = workouts.filter((w) => w.status === 'completed').map((w) => w.durationMin)
  return Math.max(ctx.profile.longestRunLast30dMin, ...completed)
}

/** How long a run may be before it counts as a distance spike, after a longest recent run of `longest` minutes. */
export function spikeAllowanceMin(longest: number, stepMin = SPIKE_STEP_MIN): number {
  return Math.max(longest * SPIKE_RATIO, longest + stepMin)
}

export function spikeLimitMin(ctx: PlanContext, workouts: Workout[]): number {
  return spikeAllowanceMin(longestRecentRunMin(ctx, workouts), ctx.profile.spikeStepMin ?? 0)
}

/** A hard workout on the day before or after `dayIdx`, ignoring the given workouts. */
export function hardNeighbour(ctx: PlanContext, workouts: Workout[], dayIdx: number, ignoreIds: string[] = []): Workout | undefined {
  return workouts.find((w) => {
    if (!active(w) || !isHard(w.type) || w.dayId === null || ignoreIds.includes(w.id)) return false
    return Math.abs(dayIndex(ctx, w.dayId) - dayIdx) === 1
  })
}

/**
 * Checks a plan against the calendar and the training rules. `base` is the accepted plan it
 * would replace. In `engine` mode a distance spike blocks the plan; in `edit` mode, where the
 * runner chose the length, it is only a warning.
 */
export function validatePlan(ctx: PlanContext, workouts: Workout[], base: Workout[], mode: 'engine' | 'edit'): Violation[] {
  const violations: Violation[] = []
  const baseById = new Map(base.map((w) => [w.id, w]))
  const spikeLimit = spikeLimitMin(ctx, workouts)

  for (const w of workouts) {
    if (w.status !== 'planned' || w.start === null || w.dayId === null) continue
    const block = workoutBlock(w, ctx.settings)!
    const before = baseById.get(w.id)
    const changed = !before || !sameSchedule(before, w)

    if (block.start < ctx.now) {
      // A run already under way or past is left alone unless this plan is what put it there.
      if (changed) violations.push({ code: 'in-past', workoutId: w.id, severity: 'block' })
      if (!upcoming(ctx, w)) continue
    }

    const day = ctx.days.find((d) => d.id === w.dayId)!
    const raceViolation = raceLimit(ctx.profile, day.id, w.type)
    if (raceViolation) violations.push({ code: raceViolation, workoutId: w.id, severity: 'block' })
    const window = {
      start: zonedToInstant(day.id, ctx.profile.dayWindow.startMin, day.zone),
      end: zonedToInstant(day.id, ctx.profile.dayWindow.endMin, day.zone),
    }
    if (!contains(window, block)) violations.push({ code: 'outside-day-window', workoutId: w.id, severity: 'block' })

    const clash = ctx.events.filter((e) => isBlocking(ctx, e) && overlaps(e, block)).sort((a, b) => a.start - b.start)[0]
    if (clash) violations.push({ code: 'overlap-event', workoutId: w.id, eventId: clash.id, severity: 'block' })
    if (ctx.answers.ranges.some((r) => !r.free && overlaps(r.interval, block))) {
      violations.push({ code: 'unavailable-range', workoutId: w.id, severity: 'block' })
    }

    if (w.durationMin < minimumRunMin(ctx.profile, w.type)) violations.push({ code: 'too-short', workoutId: w.id, severity: 'block' })
    if (w.durationMin > spikeLimit) {
      violations.push({ code: 'spike', workoutId: w.id, severity: mode === 'engine' ? 'block' : 'warn' })
    }
  }

  const planned = workouts.filter((w) => upcoming(ctx, w))
  for (let i = 0; i < planned.length; i++) {
    for (let j = i + 1; j < planned.length; j++) {
      const a = planned[i]!
      const b = planned[j]!
      if (overlaps(workoutBlock(a, ctx.settings)!, workoutBlock(b, ctx.settings)!)) {
        violations.push({ code: 'overlap-workout', workoutId: b.id, otherId: a.id, severity: 'block' })
      }
    }
  }

  for (const day of ctx.days) {
    const onDay = workouts.filter((w) => active(w) && w.dayId === day.id)
    const extra = onDay.length > 1 ? onDay.findLast((w) => upcoming(ctx, w)) : undefined
    if (extra) {
      const other = onDay.find((w) => w.id !== extra.id)!
      violations.push({ code: 'two-on-day', workoutId: extra.id, otherId: other.id, severity: 'block' })
    }
  }

  for (let i = 0; i + 1 < ctx.days.length; i++) {
    const earlier = workouts.find((w) => active(w) && isHard(w.type) && w.dayId === ctx.days[i]!.id)
    const later = workouts.find((w) => active(w) && isHard(w.type) && w.dayId === ctx.days[i + 1]!.id)
    if (!earlier || !later) continue
    if (upcoming(ctx, later)) {
      violations.push({ code: 'hard-adjacent', workoutId: later.id, otherId: earlier.id, severity: 'block' })
    } else if (upcoming(ctx, earlier)) {
      violations.push({ code: 'hard-adjacent', workoutId: earlier.id, otherId: later.id, severity: 'block' })
    }
  }

  const longRuns = workouts.filter((w) => active(w) && w.type === 'long')
  const extraLong = longRuns.length > 1 ? (longRuns.find((w) => upcoming(ctx, w)) ?? longRuns[1]!) : undefined
  if (extraLong) {
    const other = longRuns.find((w) => w.id !== extraLong.id)!
    violations.push({ code: 'multiple-long', workoutId: extraLong.id, otherId: other.id, severity: 'block' })
  }

  for (const before of base) {
    if (before.status !== 'completed') continue
    const after = workouts.find((w) => w.id === before.id)
    if (!after || !sameSchedule(before, after) || after.plannedDurationMin !== before.plannedDurationMin) {
      violations.push({ code: 'completed-changed', workoutId: before.id, severity: 'block' })
    }
  }

  return violations
}

/** The long run as a share of the week's running minutes, or null when there is no long run. */
export function longRunShare(workouts: Workout[]): number | null {
  const counted = workouts.filter(active)
  const long = counted.find((w) => w.type === 'long')
  if (!long) return null
  return long.durationMin / counted.reduce((sum, w) => sum + w.durationMin, 0)
}
