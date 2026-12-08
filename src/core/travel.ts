import { validatePlan } from './rules'
import { findPlacements } from './slots'
import { contains, localDate, zonedToInstant, type Interval } from './time'
import type { PlanContext, Profile, Workout } from './types'
import { workoutBlock } from './workouts'

function hours(date: string, zone: string, window: Profile['dayWindow']): Interval {
  return { start: zonedToInstant(date, window.startMin, zone), end: zonedToInstant(date, window.endMin, zone) }
}

export function fitsLocalHours(block: Interval, zone: string, dayWindow: Profile['dayWindow']): boolean {
  return contains(hours(localDate(block.start, zone), zone, dayWindow), block)
}

/** Find a local-time adjustment while retaining the workout's duration, week and preparation tasks. */
export function travelPlacement(ctx: PlanContext, workouts: Workout[], workoutId: string, zone: string) {
  const w = workouts.find((workout) => workout.id === workoutId)
  const day = ctx.days.find((d) => d.id === w?.dayId)
  if (!w || !day || w.status !== 'planned' || w.start === null || w.start < ctx.now) return undefined
  try {
    if (fitsLocalHours(workoutBlock(w, ctx.settings)!, zone, ctx.profile.dayWindow)) return undefined
    const localDay = localDate(w.start, zone)
    return findPlacements(ctx, day, workouts, w.durationMin, {
      ignoreIds: [w.id], targetMin: w.usualStartMin, within: hours(localDay, zone, ctx.profile.dayWindow),
    }).find(({ start }) => !validatePlan(ctx, workouts.map((item) => item.id === w.id ? { ...w, start } : item), workouts, 'engine').length)
  } catch {
    return undefined
  }
}
