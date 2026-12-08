import { contextOf, type AppState } from './engine'
import { findConflicts, type Conflict } from './planner'
import { classifyBlock, freeIntervals, todayIndex, type Certainty } from './slots'
import { taskStatus } from './tasks'
import { contains, type Interval } from './time'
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
export function briefingOf(s: AppState, workouts = s.plan.workouts): Briefing {
  const ctx = contextOf(s)
  const idx = todayIndex(ctx)
  const day = ctx.days[idx] ?? null
  const conflicts = workouts === s.plan.workouts ? s.conflicts : findConflicts(ctx, workouts)
  const active = workouts.filter((w) => w.status !== 'dropped')
  const done = active.filter((w) => w.status === 'completed')

  const todays = day ? active.filter((w) => w.dayId === day.id) : []
  const upcomingToday = todays.find((w) => w.status === 'planned' && w.start !== null && w.start >= s.now)
  const laterDays = ctx.days.slice(idx + 1).map((d) => d.id)
  const next =
    active
      .filter((w) => w.status === 'planned' && w.dayId !== null && laterDays.includes(w.dayId))
      .sort((a, b) => a.start! - b.start!)[0] ?? null

  let today: TodayRun | null = null
  if (day && upcomingToday) {
    const block = blockOf(upcomingToday.start!, upcomingToday.durationMin, s.settings)
    const window = freeIntervals(ctx, day, workouts, [upcomingToday.id]).find((f) => contains(f, block)) ?? null
    today = {
      workout: upcomingToday,
      steps: structureOf(upcomingToday.type, upcomingToday.durationMin),
      block,
      window,
      certainty: classifyBlock(ctx, day, block),
      conflict: conflicts.find((c) => c.workoutId === upcomingToday.id),
      tasks: s.tasks.filter((t) => t.workoutId === upcomingToday.id && taskStatus(t, workouts) === 'scheduled'),
    }
  }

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
