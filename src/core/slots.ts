import {
  MIN,
  addDays,
  ceilTo,
  dayRange,
  floorTo,
  isWeekend,
  lengthMin,
  minutesOfDay,
  overlaps,
  subtract,
  weekdayOf,
  zonedToInstant,
  type Instant,
  type Interval,
} from './time'
import type { CalendarEvent, PlanContext, PlanDay, Profile, Workout, WorkoutType } from './types'
import { blockOf, bufferSplit, workoutBlock } from './workouts'

/** Every suggested time sits on this grid. */
export const GRID_MIN = 5

export function raceLimit(profile: Profile, dayId: string, type: WorkoutType): 'race-date' | 'long-run-taper' | null {
  if (!profile.raceAwareScheduling || profile.race.goal !== 'finish') return null
  if (dayId >= profile.race.date) return 'race-date'
  if (type === 'long' && addDays(dayId, 7) > profile.race.date) return 'long-run-taper'
  return null
}

export function dayIndex(ctx: PlanContext, dayId: string): number {
  return ctx.days.findIndex((d) => d.id === dayId)
}

/** Index of the plan day that `now` falls on. Past the end of the week it returns `days.length`. */
export function todayIndex(ctx: PlanContext): number {
  const last = ctx.days.at(-1)
  if (!last || ctx.now >= dayRange(last.id, last.zone).end) return ctx.days.length
  // A travel day's local midnight can arrive while the previous zone is still on yesterday.
  return Math.max(0, ctx.days.findLastIndex((d) => ctx.now >= zonedToInstant(d.id, 0, d.zone)))
}

function localInterval(day: PlanDay, startMin: number, endMin: number): Interval {
  return { start: zonedToInstant(day.id, startMin, day.zone), end: zonedToInstant(day.id, endMin, day.zone) }
}

export function preferredWindows(ctx: PlanContext, day: PlanDay): Interval[] {
  const weekday = weekdayOf(day.id)
  const rules = ctx.profile.availability
  const exception = rules?.exceptions.findLast((item) => item.from <= day.id && day.id <= item.to)
  const override = exception?.windows ?? rules?.weekdays[weekday]
  if (override) {
    const merged: Interval[] = []
    for (const window of override.map((w) => localInterval(day, w.startMin, w.endMin)).sort((a, b) => a.start - b.start)) {
      const previous = merged.at(-1)
      if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end)
      else merged.push(window)
    }
    return merged
  }
  if (ctx.profile.preferredDays && !ctx.profile.preferredDays.includes(weekday)) return []
  const windows = isWeekend(day.id) ? ctx.profile.preferred.weekend : ctx.profile.preferred.weekday
  return windows.map((w) => localInterval(day, w.startMin, w.endMin))
}

/** The event takes the time for certain: busy, or tentative and the runner said it is happening. */
export function isBlocking(ctx: PlanContext, e: CalendarEvent): boolean {
  return e.status === 'busy' || ctx.answers.events[e.id] === 'busy'
}

/** Tentative and not yet resolved by the runner. */
export function isUncertain(ctx: PlanContext, e: CalendarEvent): boolean {
  return e.status === 'tentative' && ctx.answers.events[e.id] === undefined
}

/**
 * Time on `day` that a run could use: inside the day window, from now on, and clear of blocking
 * events, time the runner ruled out, and the blocks of other workouts on that day.
 */
export function freeIntervals(ctx: PlanContext, day: PlanDay, workouts: Workout[], ignoreIds: string[] = []): Interval[] {
  if (raceLimit(ctx.profile, day.id, 'easy')) return []
  const window = localInterval(day, ctx.profile.dayWindow.startMin, ctx.profile.dayWindow.endMin)
  const start = Math.max(window.start, ctx.now)
  if (start >= window.end) return []

  const cuts: Interval[] = [
    ...ctx.events.filter((e) => isBlocking(ctx, e)),
    ...ctx.answers.ranges.filter((r) => !r.free).map((r) => r.interval),
  ]
  for (const w of workouts) {
    if (w.dayId !== day.id || w.status === 'dropped' || ignoreIds.includes(w.id)) continue
    const block = workoutBlock(w, ctx.settings)
    if (block) cuts.push(block)
  }
  return subtract([{ start, end: window.end }], cuts)
}

export type Certainty =
  | { level: 'confirmed' }
  | { level: 'candidate'; why: 'tentative-event'; eventId: string }
  | { level: 'candidate'; why: 'outside-preferred' }

/**
 * A block is confirmed when it lies in the preferred training windows or in time the runner
 * approved, and no unresolved tentative event overlaps it. Otherwise it needs the runner's word.
 */
export function classifyBlock(ctx: PlanContext, day: PlanDay, block: Interval): Certainty {
  const tentative = ctx.events
    .filter((e) => isUncertain(ctx, e) && overlaps(e, block))
    .sort((a, b) => a.start - b.start)[0]
  if (tentative) return { level: 'candidate', why: 'tentative-event', eventId: tentative.id }

  const approved = ctx.answers.ranges.filter((r) => r.free).map((r) => r.interval)
  const uncovered = subtract([block], [...preferredWindows(ctx, day), ...approved])
  return uncovered.length === 0 ? { level: 'confirmed' } : { level: 'candidate', why: 'outside-preferred' }
}

export interface Placement {
  dayId: string
  /** Run start. */
  start: Instant
  durationMin: number
  /** Run plus preparation and cleanup. */
  block: Interval
  certainty: Certainty
  /** The free interval the block sits in. */
  window: Interval
}

export interface PlacementOptions {
  /** Workouts whose blocks should not count as taken, usually the one being placed. */
  ignoreIds?: string[]
  /** Preferred run start in minutes after local midnight. Placements closer to it rank higher. */
  targetMin?: number
  /** Optional additional window, such as training hours at the destination. */
  within?: Interval
}

/**
 * Ways to place a run of `durationMin` on `day`, best first. Confirmed time ranks ahead of
 * candidate time, then the placement closest to the target time of day, then the earliest.
 */
export function findPlacements(
  ctx: PlanContext,
  day: PlanDay,
  workouts: Workout[],
  durationMin: number,
  options: PlacementOptions = {},
): Placement[] {
  const { prepMin } = bufferSplit(ctx.settings.bufferMin)
  const blockMs = (durationMin + ctx.settings.bufferMin) * MIN
  const dayStart = zonedToInstant(day.id, 0, day.zone)
  const targetBlockStart = options.targetMin === undefined ? null : dayStart + (options.targetMin - prepMin) * MIN

  // Points worth trying besides the edges of each free interval: where confirmed time begins and
  // ends, and where an unresolved tentative event begins and ends.
  const anchors: Interval[] = [
    ...preferredWindows(ctx, day),
    ...ctx.answers.ranges.filter((r) => r.free).map((r) => r.interval),
    ...ctx.events.filter((e) => isUncertain(ctx, e)),
  ]

  const placements: Placement[] = []
  for (const free of freeIntervals(ctx, day, workouts, options.ignoreIds)) {
    const window = options.within ? { start: Math.max(free.start, options.within.start), end: Math.min(free.end, options.within.end) } : free
    const earliest = ceilTo(window.start, GRID_MIN)
    const latest = floorTo(window.end - blockMs, GRID_MIN)
    if (earliest > latest) continue
    const clamp = (t: Instant) => Math.min(latest, Math.max(earliest, t))

    const starts = new Set<Instant>([earliest, latest])
    if (targetBlockStart !== null) starts.add(clamp(floorTo(targetBlockStart, GRID_MIN)))
    for (const a of anchors) {
      const lo = ceilTo(a.start, GRID_MIN)
      const hi = floorTo(a.end - blockMs, GRID_MIN)
      for (const t of [lo, hi, ceilTo(a.end, GRID_MIN), floorTo(a.start - blockMs, GRID_MIN)]) {
        if (t >= earliest && t <= latest) starts.add(t)
      }
      // The spot inside this anchor that is closest to the usual time.
      if (targetBlockStart !== null && lo <= hi) {
        const t = Math.min(hi, Math.max(lo, floorTo(targetBlockStart, GRID_MIN)))
        if (t >= earliest && t <= latest) starts.add(t)
      }
    }

    for (const blockStart of starts) {
      const start = blockStart + prepMin * MIN
      const block = blockOf(start, durationMin, ctx.settings)
      placements.push({ dayId: day.id, start, durationMin, block, certainty: classifyBlock(ctx, day, block), window })
    }
  }

  const distance = (p: Placement) =>
    options.targetMin === undefined ? 0 : Math.abs(minutesOfDay(p.start, day.zone) - options.targetMin)
  const rank = (p: Placement) => (p.certainty.level === 'confirmed' ? 0 : 1)
  return placements.sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b) || a.start - b.start)
}

/** The longest run, on the grid and at most `cap` minutes, that fits on `day`. Zero when none fits. */
export function maxDurationOn(
  ctx: PlanContext,
  day: PlanDay,
  workouts: Workout[],
  options: PlacementOptions & { cap: number; confirmedOnly?: boolean },
): number {
  const windows = freeIntervals(ctx, day, workouts, options.ignoreIds)
  const longest = Math.max(0, ...windows.map((w) => lengthMin(w) - ctx.settings.bufferMin))
  for (let d = Math.floor(Math.min(options.cap, longest) / GRID_MIN) * GRID_MIN; d >= GRID_MIN; d -= GRID_MIN) {
    const fits = findPlacements(ctx, day, workouts, d, options).some(
      (p) => !options.confirmedOnly || p.certainty.level === 'confirmed',
    )
    if (fits) return d
  }
  return 0
}
