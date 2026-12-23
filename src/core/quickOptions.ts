import { contextOf, type AppState } from './engine'
import { hardNeighbour, minimumRunMin } from './rules'
import { gentleCapMin, quickTarget, quickWorkout, recovering, runnerContext, type QuickChoice } from './runnerProposal'
import { freeIntervals, GRID_MIN, isBlocking, maxDurationOn, raceLimit, todayIndex } from './slots'
import { lengthMin, overlaps, zonedToInstant, type Interval } from './time'
import type { CalendarEvent, Workout } from './types'
import { isHard, workoutBlock } from './workouts'

/**
 * `planned`: today's run as planned. `shorter`: the same kind of run, cut to fit. `gentler`: an
 * easier run in its place. `pull`: a run from later this week done today. `extra`: one more easy
 * run. `extra-short`: a shorter version of that.
 */
export type QuickKind = 'planned' | 'shorter' | 'gentler' | 'pull' | 'extra' | 'extra-short'
export type QuickBlocker = 'week-over' | 'race' | 'ran-today' | 'under-way' | 'already-set' | 'too-short' | 'day-window' | 'busy' | 'no-fit'

export interface QuickOption {
  kind: QuickKind
  /** The run as it would be proposed. */
  workout: Workout
  /** The planned run this changes. */
  from?: Workout
  moveId?: string
  choice: QuickChoice
}

export interface QuickAdvice {
  /** Runs that fit, the recommended one first. */
  options: QuickOption[]
  /** Why nothing fits. */
  blocker?: QuickBlocker
  /** The calendar event in the way when the blocker is `busy`. */
  event?: CalendarEvent
  /** Minutes the shortest run needs, with preparation and cleanup. */
  shortestMin: number
  recovering: boolean
  /** A hard session on the day before or after today. */
  hardNear?: Workout
  /** Planned minutes that were not run so far this week. */
  missedMin: number
}

/** A tempo or interval session cut below this keeps too little of its main part to be worth it. */
const MIN_QUALITY_MIN = 30
/** Share of the planned length at which a shortened hard session is still the better choice. */
const QUALITY_SHARE = 0.6
/** Missed minutes from which an extra run counts as making up for them. */
export const MAKE_UP_MIN = 15
const MAX_OPTIONS = 3

/** Planned minutes that were not run so far this week: dropped runs and the part cut from shortened ones. */
export function missedMinutes(state: AppState): number {
  return state.plan.workouts.reduce((sum, workout) => {
    const log = state.history.find((entry) => entry.workoutId === workout.id)
    if (workout.status === 'dropped') return sum + (log?.plannedMin ?? workout.plannedDurationMin)
    return sum + (log?.outcome === 'shortened' ? Math.max(0, log.plannedMin - log.actualMin) : 0)
  }, 0)
}

/**
 * What the runner could do in the time they have now, best first. Every option has passed the same
 * checks a proposal goes through, so choosing one always yields a proposal.
 */
export function quickOptions(state: AppState, window: Interval): QuickAdvice {
  const ctx = runnerContext(contextOf(state), { kind: 'quick', window, version: state.plan.version })
  const index = todayIndex(ctx)
  const day = ctx.days[index]
  const base = state.plan.workouts
  const shortest = minimumRunMin(ctx.profile, 'easy')
  const advice: QuickAdvice = { options: [], shortestMin: shortest + ctx.settings.bufferMin, recovering: false, missedMin: missedMinutes(state) }
  if (!day) return { ...advice, blocker: 'week-over' }
  advice.recovering = recovering(state, day.id)
  advice.hardNear = hardNeighbour(ctx, base, index)
  if (raceLimit(ctx.profile, day.id, 'easy')) return { ...advice, blocker: 'race' }

  const { moving: today, blocked } = quickTarget(state, ctx)
  if (today && blocked) return { ...advice, blocker: today.status === 'planned' && !state.history.some((log) => log.workoutId === today.id) ? 'under-way' : 'ran-today' }

  const option = (kind: QuickKind, choice: QuickChoice, from?: Workout, moveId?: string): QuickOption[] => {
    const workout = quickWorkout(state, ctx, window, moveId, choice)
    return workout ? [{ kind, workout, from, moveId, choice }] : []
  }
  const longest = (cap: number, ignore?: Workout) => maxDurationOn(ctx, day, base, { within: window, ignoreIds: ignore ? [ignore.id] : [], cap })

  let options: QuickOption[]
  if (today) {
    const planned = option('planned', { workoutType: today.type, durationMin: today.durationMin }, today)
    const block = workoutBlock(today, ctx.settings)!
    if (!planned.length && block.start >= window.start && block.end <= window.end) return { ...advice, blocker: 'already-set' }

    const gentleType = advice.recovering || today.type === 'recovery' ? 'recovery' : 'easy'
    const gentleMin = longest(gentleCapMin(state, ctx, day.id, today), today)
    const gentle = gentleMin >= minimumRunMin(ctx.profile, gentleType) && (today.type !== gentleType || gentleMin < today.durationMin)
      ? option(today.type === gentleType ? 'shorter' : 'gentler', { workoutType: gentleType, durationMin: gentleMin }, today) : []
    const quality = isHard(today.type) && today.type !== 'long' && !advice.recovering
    const sameMin = quality ? longest(today.durationMin, today) : 0
    const shorter = sameMin >= MIN_QUALITY_MIN && sameMin < today.durationMin
      ? option('shorter', { workoutType: today.type, durationMin: sameMin }, today) : []
    options = planned.length ? [...planned, ...(isHard(today.type) ? gentle : [])]
      : sameMin >= today.durationMin * QUALITY_SHARE ? [...shorter, ...gentle] : [...gentle, ...shorter]
  } else {
    const later = base.filter((run) => run.status === 'planned' && run.start !== null && ctx.days.slice(index + 1).some((d) => d.id === run.dayId) &&
      !state.history.some((log) => log.workoutId === run.id)).sort((a, b) => a.start! - b.start!)
    let pull: QuickOption[] = []
    for (const run of later.slice(0, MAX_OPTIONS)) {
      pull = option('pull', { workoutType: run.type, durationMin: run.durationMin }, run, run.id)
      if (pull.length) break
    }
    const type = advice.recovering ? 'recovery' : 'easy'
    const extraMin = longest(gentleCapMin(state, ctx, day.id))
    const extra = extraMin >= shortest ? option('extra', { workoutType: type, durationMin: extraMin }) : []
    const shortMin = Math.max(shortest, Math.floor(extraMin * QUALITY_SHARE / GRID_MIN) * GRID_MIN)
    const short = extra.length && extraMin - shortMin >= 10 ? option('extra-short', { workoutType: type, durationMin: shortMin }) : []
    options = advice.recovering ? [...extra, ...short, ...pull]
      : advice.missedMin >= MAKE_UP_MIN ? [...extra, ...pull, ...short] : [...pull, ...extra, ...short]
  }
  if (options.length) return { ...advice, options: options.slice(0, MAX_OPTIONS) }

  const from = Math.max(window.start, ctx.now)
  const clip = (i: Interval): Interval => ({ start: Math.max(i.start, from), end: Math.min(i.end, window.end) })
  const fits = (i: Interval) => i.end > i.start && lengthMin(i) >= advice.shortestMin
  if (!fits(clip(window))) return { ...advice, blocker: 'too-short' }
  const dayWindow = { start: zonedToInstant(day.id, ctx.profile.dayWindow.startMin, day.zone), end: zonedToInstant(day.id, ctx.profile.dayWindow.endMin, day.zone) }
  if (!fits(clip(dayWindow))) return { ...advice, blocker: 'day-window' }
  if (!freeIntervals(ctx, day, base, today ? [today.id] : []).some((free) => fits(clip(free)))) {
    const event = ctx.events.filter((entry) => isBlocking(ctx, entry) && overlaps(entry, clip(window))).sort((a, b) => a.start - b.start)[0]
    return { ...advice, blocker: 'busy', event }
  }
  return { ...advice, blocker: 'no-fit' }
}
