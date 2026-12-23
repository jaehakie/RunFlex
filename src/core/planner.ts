import { MIN_LONG_MIN, hardNeighbour, minimumRunMin, validatePlan } from './rules'
import {
  GRID_MIN,
  classifyBlock,
  dayIndex,
  findPlacements,
  isBlocking,
  isUncertain,
  maxDurationOn,
  raceLimit,
  todayIndex,
  type Placement,
} from './slots'
import { taskStatus } from './tasks'
import { minutesOfDay, overlaps, type Interval } from './time'
import type { PlanContext, PrepTask, Workout } from './types'
import { isHard, workoutBlock } from './workouts'

/** Why a workout changed. The UI turns the code into a sentence in the runner's language. */
export interface Reason {
  code: 'conflict' | 'race-date' | 'swap' | 'filler' | 'opportunity' | 'user-edit' | 'rest-chosen' | 'high-effort' | 'fatigue' | 'preferences' | 'quick-time' | 'restore-plan'
  /** The calendar event that caused a conflict. */
  eventId?: string
  /** The workout this one made room for, or stands in for. */
  withWorkoutId?: string
  effort?: number
}

/** Asked when a proposed run sits in time the runner has not confirmed. */
export type Question =
  | { id: string; kind: 'tentative-event'; eventId: string; workoutId: string; dayId: string; block: Interval }
  | { id: string; kind: 'outside-preferred'; workoutId: string; dayId: string; block: Interval }

export interface Draft {
  workouts: Workout[]
  reasons: Record<string, Reason>
  questions: Question[]
}

export interface Conflict {
  workoutId: string
  eventId: string
}

/** Derive confirmation questions from the final buffered times and the latest answers. */
export function questionsForPlan(ctx: PlanContext, workouts: Workout[], base: Workout[]): Question[] {
  const questions: Question[] = []
  const askedEvents = new Set<string>()
  for (const w of workouts) {
    if (w.status !== 'planned' || w.start === null || w.start < ctx.now || w.dayId === null) continue
    const day = ctx.days.find((d) => d.id === w.dayId)!
    const block = workoutBlock(w, ctx.settings)!
    const uncertain = ctx.events.filter((e) => isUncertain(ctx, e) && overlaps(e, block))
    for (const event of uncertain) {
      if (askedEvents.has(event.id)) continue
      askedEvents.add(event.id)
      questions.push({ id: `event:${event.id}`, kind: 'tentative-event', eventId: event.id, workoutId: w.id, dayId: day.id, block })
    }
    const before = base.find((x) => x.id === w.id)
    if (uncertain.length || (before && sameWorkout(before, w))) continue
    if (classifyBlock(ctx, day, block).level === 'candidate') {
      questions.push({ id: `range:${w.id}:${block.start}:${block.end}`, kind: 'outside-preferred', workoutId: w.id, dayId: day.id, block })
    }
  }
  return questions
}

/** Upcoming planned runs whose time, including the buffer, a busy event now overlaps. */
export function findConflicts(ctx: PlanContext, workouts: Workout[]): Conflict[] {
  const conflicts: Conflict[] = []
  for (const w of workouts) {
    if (w.status !== 'planned' || w.start === null || w.start < ctx.now) continue
    const block = workoutBlock(w, ctx.settings)!
    const clash = ctx.events.filter((e) => isBlocking(ctx, e) && overlaps(e, block)).sort((a, b) => a.start - b.start)[0]
    if (clash) conflicts.push({ workoutId: w.id, eventId: clash.id })
  }
  return conflicts
}

interface Request {
  id: string
  reason: Reason
  /** Day the workout should try first: where it was, or where its swap partner came from. */
  preferDayIdx: number | null
  /** For an open prep task, only move its workout if it can carry at least one open task. */
  minTaskDuration?: number
}

interface Option {
  placement: Placement
  dayIdx: number
  swap?: Workout
}

const confirmed = (p: Placement) => p.certainty.level === 'confirmed'
const typeRank = (w: Workout) => (w.plannedType === 'long' ? 0 : isHard(w.plannedType) ? 1 : 2)

/**
 * Works out how the accepted plan should change for the current calendar. Returns null when the
 * plan still holds and no open task can be rescheduled.
 *
 * Hard sessions are placed first: full length on the nearest eligible day, in confirmed time when
 * there is any. A long run that fits nowhere at full length is shortened, then dropped; a tempo
 * or interval session becomes an easy run in the time left, then is dropped. Easy runs stay on
 * their day, shortened if needed, or become a rest day.
 */
export function planChanges(ctx: PlanContext, base: Workout[], tasks: PrepTask[], recheckPreferred = false): Draft | null {
  const today = todayIndex(ctx)
  const work = base.map((w) => ({ ...w }))
  const reasons: Record<string, Reason> = {}
  /** Workouts placed in this round. They are not moved again to make room for another. */
  const settled = new Set<string>()
  const byId = (id: string) => work.find((w) => w.id === id)

  const queue: Request[] = []
  for (const c of findConflicts(ctx, base)) {
    const w = byId(c.workoutId)!
    queue.push({ id: w.id, reason: { code: 'conflict', eventId: c.eventId }, preferDayIdx: dayIndex(ctx, w.dayId!) })
    w.start = null
    w.dayId = null
  }
  for (const w of work) {
    if (w.status !== 'planned' || w.start === null || w.start < ctx.now || !w.dayId || !raceLimit(ctx.profile, w.dayId, w.type)) continue
    queue.push({ id: w.id, reason: { code: 'race-date' }, preferDayIdx: dayIndex(ctx, w.dayId) })
    w.start = null
    w.dayId = null
  }
  if (recheckPreferred) for (const w of work) {
    if (w.status !== 'planned' || !w.dayId || w.start === null || w.start < ctx.now) continue
    const index = dayIndex(ctx, w.dayId)
    const block = workoutBlock(w, ctx.settings)!
    if (block.start < ctx.now || classifyBlock(ctx, ctx.days[index]!, block).level === 'confirmed') continue
    queue.push({ id: w.id, reason: { code: 'preferences' }, preferDayIdx: index })
    w.start = null
    w.dayId = null
  }
  for (const task of tasks) {
    if (taskStatus(task, base) !== 'open') continue
    const carrier = byId(task.workoutId)
    if (!carrier || carrier.status === 'completed' || carrier.plannedType !== 'long') continue
    if (carrier.start !== null && carrier.start < ctx.now) continue
    const request = queue.find((q) => q.id === carrier.id)
    if (!request) {
      queue.push({ id: carrier.id, reason: { code: 'opportunity' }, preferDayIdx: null, minTaskDuration: task.minDurationMin })
    } else if (request.minTaskDuration !== undefined) {
      request.minTaskDuration = Math.min(request.minTaskDuration, task.minDurationMin)
    }
  }
  const homeIdx = (w: Workout) => dayIndex(ctx, w.homeDayId)
  queue.sort((a, b) => {
    const wa = byId(a.id)!
    const wb = byId(b.id)!
    return typeRank(wa) - typeRank(wb) || homeIdx(wa) - homeIdx(wb)
  })

  const place = (w: Workout, p: Placement, type: Workout['type'], reason: Reason) => {
    w.type = type
    w.durationMin = p.durationMin
    w.start = p.start
    w.dayId = p.dayId
    w.status = 'planned'
    settled.add(w.id)
    reasons[w.id] = reason
  }

  const drop = (w: Workout, reason: Reason) => {
    w.status = 'dropped'
    w.start = null
    w.dayId = null
    reasons[w.id] = reason
  }

  /** Days from today on where a hard session may go, with the easy run it would displace. */
  const eligibleDays = (w: Workout): { dayIdx: number; swap?: Workout; ignoreIds: string[] }[] => {
    const days = []
    for (let dayIdx = Math.max(0, today); dayIdx < ctx.days.length; dayIdx++) {
      const dayId = ctx.days[dayIdx]!.id
      if (raceLimit(ctx.profile, dayId, w.plannedType)) continue
      const others = work.filter((o) => o.id !== w.id && o.status !== 'dropped' && o.dayId === dayId)
      if (others.length > 1) continue
      const other = others[0]
      if (other) {
        const movable =
          other.status === 'planned' && !isHard(other.type) && !settled.has(other.id) && other.start !== null && other.start >= ctx.now
        if (!movable) continue
      }
      const ignoreIds = other ? [w.id, other.id] : [w.id]
      if (hardNeighbour(ctx, work, dayIdx, ignoreIds)) continue
      days.push({ dayIdx, swap: other, ignoreIds })
    }
    return days
  }

  const placeHard = (w: Workout, req: Request): void => {
    const originIdx = req.preferDayIdx ?? homeIdx(w)
    const targetMin = w.usualStartMin
    const days = eligibleDays(w)
    const rankOf = (o: Option) => [confirmed(o.placement) ? 0 : 1, o.swap ? 1 : 0, Math.abs(o.dayIdx - originIdx)]
    const better = (a: Option, b: Option) => {
      const ra = rankOf(a)
      const rb = rankOf(b)
      return ra[0]! - rb[0]! || ra[1]! - rb[1]! || ra[2]! - rb[2]! || a.placement.start - b.placement.start
    }
    const optionsFor = (durationOn: (d: (typeof days)[number]) => number): Option[] =>
      days.flatMap((d) => {
        const durationMin = durationOn(d)
        if (durationMin <= 0) return []
        const placement = findPlacements(ctx, ctx.days[d.dayIdx]!, work, durationMin, { ignoreIds: d.ignoreIds, targetMin })
          .find((candidate) => req.reason.code !== 'preferences' || confirmed(candidate))
        return placement ? [{ placement, dayIdx: d.dayIdx, swap: d.swap }] : []
      })

    const commit = (o: Option) => {
      if (o.swap) {
        o.swap.start = null
        o.swap.dayId = null
        queue.push({
          id: o.swap.id,
          reason: { code: 'swap', withWorkoutId: w.id },
          preferDayIdx: originIdx >= today ? originIdx : null,
        })
      }
      place(w, o.placement, w.plannedType, req.reason)
    }

    const minTaskDuration = req.minTaskDuration ?? 0
    const full = w.plannedDurationMin >= minTaskDuration ? optionsFor(() => w.plannedDurationMin).sort(better)[0] : undefined
    if (full) {
      const unchanged = full.placement.start === w.start && w.durationMin === w.plannedDurationMin && w.type === w.plannedType
      if (!unchanged) commit(full)
      return
    }
    if (w.plannedType === 'long') {
      const minimum = Math.max(MIN_LONG_MIN, minTaskDuration)
      const shorter = optionsFor((d) => {
        const max = maxDurationOn(ctx, ctx.days[d.dayIdx]!, work, { ignoreIds: d.ignoreIds, cap: w.plannedDurationMin - GRID_MIN,
          confirmedOnly: req.reason.code === 'preferences' })
        return max >= minimum ? max : 0
      }).sort((a, b) => b.placement.durationMin - a.placement.durationMin || better(a, b))[0]
      if (shorter) return commit(shorter)
      if (req.minTaskDuration !== undefined) return
      return drop(w, req.reason)
    }
    if (req.minTaskDuration !== undefined) return

    // A tempo or interval session that cannot move keeps the habit as an easy run on its day.
    const day = ctx.days[originIdx]
    const dayIsEmpty = day && !work.some((o) => o.id !== w.id && o.status !== 'dropped' && o.dayId === day.id)
    if (day && originIdx >= today && dayIsEmpty) {
      const opts = { ignoreIds: [w.id], targetMin }
      const max = maxDurationOn(ctx, day, work, { ...opts, cap: ctx.profile.typicalEasyMin, confirmedOnly: true })
      const placement = max >= minimumRunMin(ctx.profile, 'easy') ? findPlacements(ctx, day, work, max, opts).find(confirmed) : undefined
      if (placement) return place(w, placement, 'easy', req.reason)
    }
    drop(w, req.reason)
  }

  const placeEasy = (w: Workout, req: Request): void => {
    if (req.reason.code === 'preferences') {
      const origin = req.preferDayIdx ?? today
      const days = ctx.days.slice(today).sort((a, b) => Math.abs(dayIndex(ctx, a.id) - origin) - Math.abs(dayIndex(ctx, b.id) - origin))
      for (const day of days) {
        if (work.some((other) => other.id !== w.id && other.status !== 'dropped' && other.dayId === day.id)) continue
        const opts = { ignoreIds: [w.id], targetMin: w.usualStartMin }
        const fit = maxDurationOn(ctx, day, work, { ...opts, cap: w.plannedDurationMin, confirmedOnly: true })
        if (fit < minimumRunMin(ctx.profile, w.plannedType)) continue
        const slot = findPlacements(ctx, day, work, fit, opts).find(confirmed)
        if (slot) return place(w, slot, w.plannedType, req.reason)
      }
      return drop(w, req.reason)
    }
    const day = req.preferDayIdx !== null && req.preferDayIdx >= today ? ctx.days[req.preferDayIdx] : undefined
    const dayIsEmpty = day && !work.some((o) => o.id !== w.id && o.status !== 'dropped' && o.dayId === day.id)
    if (!day || !dayIsEmpty) return drop(w, req.reason)

    const opts = { ignoreIds: [w.id], targetMin: w.usualStartMin }
    const full = findPlacements(ctx, day, work, w.plannedDurationMin, opts)
    const fullConfirmed = full.find(confirmed)
    if (fullConfirmed) return place(w, fullConfirmed, w.plannedType, req.reason)

    const max = maxDurationOn(ctx, day, work, { ...opts, cap: w.plannedDurationMin - GRID_MIN, confirmedOnly: true })
    const shorter = max >= minimumRunMin(ctx.profile, w.plannedType) ? findPlacements(ctx, day, work, max, opts).find(confirmed) : undefined
    if (shorter) return place(w, shorter, w.plannedType, req.reason)

    if (full[0]) return place(w, full[0], w.plannedType, req.reason)
    drop(w, req.reason)
  }

  while (queue.length > 0) {
    const req = queue.shift()!
    const w = byId(req.id)!
    if (isHard(w.plannedType)) placeHard(w, req)
    else placeEasy(w, req)
  }

  addFillerToday(ctx, base, work, reasons, today)

  // Last line of defence: a change that still breaks a rule is withdrawn instead of shown.
  for (const v of validatePlan(ctx, work, base, 'engine')) {
    const w = byId(v.workoutId)
    if (v.severity === 'block' && w && w.status === 'planned' && reasons[w.id]) drop(w, reasons[w.id]!)
  }

  const changed = work.length !== base.length || work.some((w, i) => !sameWorkout(w, base[i]!))
  const questions = questionsForPlan(ctx, work, base)
  return changed || questions.length ? { workouts: work, reasons, questions } : null
}

/**
 * When today's hard session moved away or was dropped and nothing replaced it, suggest a short
 * easy run in whatever confirmed time is left today.
 */
function addFillerToday(ctx: PlanContext, base: Workout[], work: Workout[], reasons: Record<string, Reason>, today: number): void {
  const day = ctx.days[today]
  if (!day) return
  const lost = base.find(
    (w) => w.dayId === day.id && w.status === 'planned' && isHard(w.type) && w.start !== null && w.start >= ctx.now,
  )
  if (!lost || reasons[lost.id]?.code !== 'conflict') return
  if (work.some((w) => w.status !== 'dropped' && w.dayId === day.id)) return

  const max = maxDurationOn(ctx, day, work, { cap: ctx.profile.typicalEasyMin, confirmedOnly: true })
  const placement = max >= minimumRunMin(ctx.profile, 'easy') ? findPlacements(ctx, day, work, max).find(confirmed) : undefined
  if (!placement) return

  const id = `filler-${day.id}`
  const filler: Workout = {
    id,
    type: 'easy',
    durationMin: placement.durationMin,
    plannedType: 'easy',
    plannedDurationMin: placement.durationMin,
    homeDayId: day.id,
    usualStartMin: minutesOfDay(placement.start, day.zone),
    dayId: day.id,
    start: placement.start,
    status: 'planned',
  }
  const existing = work.findIndex((w) => w.id === id)
  if (existing >= 0) work[existing] = filler
  else work.push(filler)
  reasons[id] = { code: 'filler', withWorkoutId: lost.id }
}

export function sameWorkout(a: Workout, b: Workout): boolean {
  return (
    a.id === b.id &&
    a.type === b.type &&
    a.durationMin === b.durationMin &&
    a.dayId === b.dayId &&
    a.start === b.start &&
    a.status === b.status
  )
}
