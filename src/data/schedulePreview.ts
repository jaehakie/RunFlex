import { contextOf, previewCalendarPlan, type AppState } from '../core/engine'
import { planChanges, sameWorkout, type Draft } from '../core/planner'
import { taskStatus } from '../core/tasks'
import { addDays, dayRange, daysBetween, localDate, overlaps } from '../core/time'
import type { CalendarEvent, PrepTaskKind, TaskStatus, Workout, WorkoutLog } from '../core/types'
import { starterScenario, trainingBasis, trainingRecoveryUntil, type TrainingSetup } from './trainingSetup'

export interface ScheduleInput { kind: 'exam' | 'travel'; from: string; to: string; zone: string }

export interface ScheduleWeek {
  from: string
  to: string
  estimated: boolean
  beforeMinutes: number
  afterMinutes: number
  changes: { before: Workout | null; after: Workout }[]
  preparation: { kind: PrepTaskKind; before: TaskStatus; after: TaskStatus }[]
  questions: number
}

const dateValid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const minutes = (workouts: Workout[]) => workouts.reduce((sum, workout) => sum + (workout.status === 'dropped' ? 0 : workout.durationMin), 0)

export function previewSchedule(state: AppState, input: ScheduleInput, setup?: TrainingSetup, history: WorkoutLog[] = [], additional: CalendarEvent[] = []):
  { weeks: ScheduleWeek[]; error?: 'dates' | 'zone' | 'past' | 'window' | 'settings' } {
  if (!dateValid(input.from) || !dateValid(input.to) || input.from > input.to) return { weeks: [], error: 'dates' }
  if (daysBetween(input.from, input.to) > 366) return { weeks: [], error: 'window' }
  const home = state.scenario.profile.homeZone
  const zone = input.kind === 'travel' ? input.zone : home
  try { new Intl.DateTimeFormat('en', { timeZone: zone }) } catch { return { weeks: [], error: 'zone' } }
  const from = dayRange(input.from, zone).start
  const end = dayRange(input.to, zone).end
  if (end <= state.now) return { weeks: [], error: 'past' }
  const firstDay = state.scenario.days[0]
  const lastDay = state.scenario.days.at(-1)
  if (!firstDay || !lastDay) return { weeks: [], error: 'settings' }
  const earliest = dayRange(firstDay.id, firstDay.zone).start
  const final = dayRange(lastDay.id, lastDay.zone).end
  if (end <= earliest || (!setup && from >= final)) return { weeks: [], error: 'settings' }
  const event: CalendarEvent = { id: 'preview-unavailable', start: Math.max(state.now, from), end, status: 'busy',
    title: input.kind === 'exam' ? { ko: '시험 기간', en: 'Exam period' } : { ko: '여행 기간', en: 'Travel period' } }
  const current = contextOf(state)
  const weeks: ScheduleWeek[] = []
  const toWeek = (ctx: ReturnType<typeof contextOf>, base: Workout[], tasks: AppState['tasks'], estimated: boolean, draft: Draft | null) => {
    const after = draft?.workouts ?? base
    return { from: ctx.days[0]!.id, to: ctx.days.at(-1)!.id, estimated, beforeMinutes: minutes(base), afterMinutes: minutes(after),
      changes: after.flatMap<ScheduleWeek['changes'][number]>((workout) => {
        const before = base.find((old) => old.id === workout.id) ?? null
        return before ? (sameWorkout(before, workout) ? [] : [{ before, after: workout }])
          : workout.status === 'dropped' ? [] : [{ before, after: workout }]
      }),
      preparation: tasks.map((task) => ({ kind: task.kind, before: taskStatus(task, base, ctx.now), after: taskStatus(task, after, ctx.now) })),
      questions: draft?.questions.length ?? 0,
    }
  }
  if (event.start < final) weeks.push(toWeek(current, state.plan.workouts, state.tasks, false, previewCalendarPlan(state, event)))
  if (end <= final || !setup) return { weeks, ...(end > final && { error: 'settings' as const }) }

  const firstFuture = addDays(lastDay.id, 1)
  const beginAfter = Math.max(0, Math.floor(daysBetween(firstFuture, localDate(Math.max(from, final), home)) / 7))
  const basis = trainingBasis(setup, history, state.now)
  const recoveryUntil = trainingRecoveryUntil(history, state.now) ?? -Infinity
  const known = [...new Map([...state.events, ...additional].map((entry) => [entry.id, entry])).values()]
  for (let weekStart = addDays(firstFuture, 7 * beginAfter); dayRange(weekStart, home).start < end; weekStart = addDays(weekStart, 7)) {
    const span = { start: dayRange(weekStart, home).start, end: dayRange(addDays(weekStart, 6), home).end }
    if (!overlaps(event, span)) continue
    const events = known.filter((entry) => overlaps(entry, span))
    const projected = starterScenario({ zone: home, startedAt: span.start, setup: { ...setup, bufferMin: state.settings.bufferMin },
      events, race: state.race, training: { ...basis, recover: recoveryUntil >= span.start }, policy: 'race-aware' })
    const tasks = state.tasks.map((task) => ({ ...task, workoutId: 'starter-long' }))
    const context = { now: span.start, days: projected.days, events, profile: projected.profile, settings: state.settings,
      answers: { events: {}, ranges: [] } }
    const draft = planChanges({ ...context, events: [...events, event] }, projected.workouts, tasks)
    weeks.push(toWeek(context, projected.workouts, tasks, true, draft))
  }
  return { weeks }
}
