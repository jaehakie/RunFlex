import { contextOf, type AppState } from './engine'
import { findConflicts, type Conflict } from './planner'
import { classifyBlock, freeIntervals, todayIndex, type Certainty } from './slots'
import { taskStatus } from './tasks'
import { contains, localDate, type Interval } from './time'
import type { PlanDay, PrepTask, TaskStatus, Workout } from './types'
import { blockOf, structureOf, type Step } from './workouts'

export interface TodayRun {
  workout: Workout
  steps: Step[]
  /** Run plus preparation and cleanup. */
  block: Interval
  /** The free time the block sits in, or null when the calendar no longer leaves room. */
  window: Interval | null
  certainty: Certainty
  conflict?: Conflict
  tasks: PrepTask[]
}

export interface Briefing {
  day: PlanDay | null
  /** `run`: a run is ahead today. `conflict`: today's run collides with the calendar. */
  status: 'run' | 'conflict' | 'done' | 'rest' | 'check-in'
  today: TodayRun | null
  /** The next planned run after today. */
  next: Workout | null
  daysToRace: number
  week: { doneMin: number; totalMin: number; doneCount: number; totalCount: number }
  tasks: { task: PrepTask; status: TaskStatus; workout: Workout | undefined }[]
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** Brief the accepted plan by default, or an explicitly selected preview. */
export function briefingOf(s: AppState, workouts = s.plan.workouts, displayZone?: string): Briefing {
  const ctx = contextOf(s)
  const idx = todayIndex(ctx)
  const day = displayZone ? { id: localDate(s.now, displayZone), zone: displayZone } : ctx.days[idx] ?? null
  const conflicts = workouts === s.plan.workouts ? s.conflicts : findConflicts(ctx, workouts)
  const active = workouts.filter((w) => w.status !== 'dropped')
  const done = active.filter((w) => w.status === 'completed')

  const displayDay = (w: Workout) => displayZone && w.start !== null ? localDate(w.start, displayZone) : w.dayId
  const todays = day ? active.filter((w) => displayDay(w) === day.id) : []
  const upcomingToday = todays.filter((w) => w.status === 'planned' && w.start !== null && w.start >= s.now)
    .sort((a, b) => a.start! - b.start!)[0]
  const laterDays = ctx.days.slice(idx + 1).map((d) => d.id)
  const next =
    active
      .filter((w) => w.status === 'planned' && (displayZone && day ? (displayDay(w) ?? '') > day.id : w.dayId !== null && laterDays.includes(w.dayId)))
      .sort((a, b) => a.start! - b.start!)[0] ?? null

  let today: TodayRun | null = null
  if (upcomingToday) today = runBriefing(s, upcomingToday, workouts, conflicts)

  const status: Briefing['status'] = today
    ? today.conflict
      ? 'conflict'
      : 'run'
    : todays.some((w) => w.status === 'planned')
      ? 'check-in'
      : todays.some((w) => w.status === 'completed')
        ? 'done'
        : 'rest'

  return {
    day,
    status,
    today,
    next,
    daysToRace: day ? daysBetween(day.id, s.race.date) : 0,
    week: {
      doneMin: done.reduce((sum, w) => sum + w.durationMin, 0),
      totalMin: active.reduce((sum, w) => sum + w.durationMin, 0),
      doneCount: done.length,
      totalCount: active.length,
    },
    tasks: s.tasks.map((task) => ({
      task,
      status: taskStatus(task, workouts),
      workout: workouts.find((w) => w.id === task.workoutId),
    })),
  }
}

/** Validate the reserved buffer using the plan's own day and answers even in another display zone. */
export function runBriefing(s: AppState, workout: Workout, workouts = s.plan.workouts, conflicts = s.conflicts): TodayRun | null {
  const ctx = contextOf(s)
  const day = ctx.days.find((d) => d.id === workout.dayId)
  if (!day || workout.status !== 'planned' || workout.start === null || workout.start < s.now) return null
  const block = blockOf(workout.start, workout.durationMin, s.settings)
  return {
    workout,
    steps: structureOf(workout.type, workout.durationMin),
    block,
    window: freeIntervals(ctx, day, workouts, [workout.id]).find((f) => contains(f, block)) ?? null,
    certainty: classifyBlock(ctx, day, block),
    conflict: conflicts.find((c) => c.workoutId === workout.id),
    tasks: s.tasks.filter((t) => t.workoutId === workout.id && taskStatus(t, workouts) === 'scheduled'),
  }
}
