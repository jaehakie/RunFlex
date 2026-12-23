import { isAvailability } from '../core/availability'
import { isRaceGoal, needsRecovery } from '../core/checkIn'
import type { Scenario } from '../core/engine'
import { MIN_LONG_MIN, MIN_RUN_MIN, MIN_SHORT_EASY_MIN, minimumRunMin, SPIKE_RATIO, SPIKE_STEP_MIN, spikeAllowanceMin, validatePlan } from '../core/rules'
import { findPlacements, maxDurationOn, preferredWindows, raceLimit } from '../core/slots'
import { preparationTasks } from '../core/tasks'
import { addDays, daysBetween, localDate, MIN, minutesOfDay, weekdayOf } from '../core/time'
import type { Availability, CalendarEvent, LocalWindow, PlanContext, PrepTask, RaceGoal, TrainingBasis, Workout, WorkoutLog, WorkoutType } from '../core/types'
import { calendarWeek } from './scenarios'

export const goals = ['marathon', 'half', 'habit'] as const
export const experiences = ['beginner', 'regular', 'experienced'] as const
export const times = ['morning', 'daytime', 'evening'] as const
export const buffers = [0, 10, 15, 20, 30] as const
export const MAX_REPORTED_RUN_MIN = 600

export interface TrainingSetup {
  goal: typeof goals[number]
  date: string
  experience: typeof experiences[number]
  runs: 2 | 3 | 4
  days: number[]
  time: typeof times[number]
  bufferMin: number
  recentLongestMin?: number
  recentReportedAt?: number
  usualEasyMin?: number
  availability?: Availability
}

export const defaultSetup: TrainingSetup = {
  goal: 'habit', date: '', experience: 'beginner', runs: 3, days: [2, 4, 0], time: 'morning', bufferMin: 15,
}

export const goalNames = {
  marathon: { ko: '첫 풀코스 완주', en: 'Finish my first marathon' },
  half: { ko: '하프 완주', en: 'Finish a half marathon' },
  habit: { ko: '꾸준히 달리기', en: 'Run consistently' },
}

export function raceFrom(setup: TrainingSetup): RaceGoal {
  return { name: goalNames[setup.goal], date: setup.date, goal: setup.goal === 'habit' ? 'consistency' : 'finish' }
}

export function isSetup(value: unknown): value is TrainingSetup {
  if (!value || typeof value !== 'object') return false
  const s = value as TrainingSetup
  return goals.includes(s.goal) && experiences.includes(s.experience) && [2, 3, 4].includes(s.runs) &&
    times.includes(s.time) && typeof s.bufferMin === 'number' && buffers.some((b) => b === s.bufferMin) &&
    isReportedRunMin(s.recentLongestMin) && isReportedRunMin(s.usualEasyMin) && (s.availability === undefined || isAvailability(s.availability)) &&
    (s.recentReportedAt === undefined || Number.isSafeInteger(s.recentReportedAt) && s.recentReportedAt > 0) &&
    Array.isArray(s.days) && s.days.length > 0 && new Set(s.days).size === s.days.length &&
    s.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && isRaceGoal(raceFrom(s))
}

export function isReportedRunMin(value: unknown): boolean {
  return value === undefined || typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_REPORTED_RUN_MIN
}

export interface PlanSeed {
  startedAt: number
  zone: string
  setup: TrainingSetup
  events: CalendarEvent[]
  key?: string
  // Saved with the seed so a checked or applied plan can be replayed exactly.
  training?: TrainingBasis
  race?: RaceGoal
  policy?: 'race-aware'
  carryPreparation?: boolean
}

const windows: Record<TrainingSetup['time'], LocalWindow> = {
  morning: { startMin: 6 * 60, endMin: 10 * 60 },
  daytime: { startMin: 12 * 60, endMin: 16 * 60 },
  evening: { startMin: 17 * 60, endMin: 21 * 60 + 30 },
}

const baseline = {
  beginner: { easy: 20, recent: 25 },
  regular: { easy: 30, recent: 55 },
  experienced: { easy: 40, recent: 85 },
}

const roundFive = (minutes: number) => Math.floor(minutes / 5) * 5

export function trainingPreferences(setup: TrainingSetup) {
  const window = windows[setup.time]
  return { preferred: { weekday: [window], weekend: [window] }, preferredDays: setup.days, availability: setup.availability }
}

/** Easy runs follow the longest run up to this share of it, one step at a time. A RunFlex starting assumption. */
export const EASY_SHARE = 0.5
const EASY_STEP_MIN = 5
/** Share of the usual easy run kept in the last six days before a race. https://doi.org/10.1371/journal.pone.0282838 */
export const RACE_WEEK_EASY_SHARE = 0.6

/**
 * The longest run a week may hold after a longest recent run of `longest` minutes: as long as the distance-spike rule
 * allows, on the 5-minute grid and within the goal's cap. From 60 minutes it is the week's long run. Below that it is
 * the one longer easy run of a runner still building up.
 */
export function longRunTarget(goal: TrainingSetup['goal'], longest: number): number {
  return roundFive(Math.min(spikeAllowanceMin(longest), goal === 'marathon' ? 120 : 95))
}

export function tempoTarget(setup: TrainingSetup, training: TrainingBasis, remaining: number): number {
  if (!training.evidence || training.recover || setup.goal === 'habit' || setup.experience !== 'experienced' ||
      training.evidence.easyRuns < 3 || setup.runs < 3 || remaining < 21 || remaining > (setup.goal === 'marathon' ? 63 : 49) || training.longest < 60) return 0
  return Math.max(20, Math.min(30, training.easy))
}

/** End of the recovery window from the most recent check-in, if it calls for recovery. */
function recentRecovery(history: readonly WorkoutLog[], now: number) {
  const last = history.reduce<WorkoutLog | undefined>((latest, log) => log.start < now && (!latest || log.start > latest.start) ? log : latest, undefined)
  if (last && needsRecovery(last, last.workoutType)) {
    return { day: last.dayId, reason: last.outcome === 'skipped' ? 'fatigue' as const : 'effort' as const,
      ...(last.outcome !== 'skipped' && { effort: last.effort }), until: last.start + 3 * 1440 * MIN }
  }
}

export function trainingRecoveryUntil(history: readonly WorkoutLog[], now: number): number | undefined {
  return recentRecovery(history, now)?.until
}

export function trainingBasis(setup: TrainingSetup, history: readonly WorkoutLog[], now: number): TrainingBasis {
  const cutoff = now - 30 * 1440 * MIN
  const recent = history.filter((log) => log.start >= cutoff && log.start < now)
  const runs = recent.filter((log) => log.outcome !== 'skipped')
  const easyRuns = recent.flatMap((log) =>
    log.outcome !== 'skipped' && log.effort <= 5 && (log.workoutType === 'easy' || log.workoutType === 'recovery') ? [log.actualMin] : [])
    .sort((a, b) => a - b)
  const fallback = baseline[setup.recentLongestMin === 0 ? 'beginner' : setup.experience]
  const reported = setup.recentReportedAt === undefined || setup.recentReportedAt >= cutoff ? setup.recentLongestMin : undefined
  const longest = runs.length ? Math.max(reported ?? 0, ...runs.map((log) => log.actualMin))
    : reported || fallback.recent
  const comfortable = easyRuns[Math.floor(easyRuns.length / 2)] ?? (setup.usualEasyMin || fallback.easy)
  const recovery = recentRecovery(recent, now)
  const recover = (recovery?.until ?? -Infinity) >= now
  const building = setup.goal !== 'habit' && !recover
  // Toward a race the easy run grows a step once at least two recent easy runs felt comfortable, up to its share of the longest run.
  const grown = building && easyRuns.length >= 2 ? Math.min(comfortable + EASY_STEP_MIN, roundFive(longest * EASY_SHARE)) : 0
  // The usual easy run stays within 10% of the longest run. Only the week's one longer run takes the 5-minute step.
  const easy = Math.max(MIN_SHORT_EASY_MIN, roundFive(Math.min(Math.max(comfortable, grown), longest * SPIKE_RATIO, recover ? 30 : 90)))
  const target = longRunTarget(setup.goal, longest)
  const stretch = building && target < MIN_LONG_MIN ? target : 0
  const raceWeekEasy = Math.max(easy < MIN_RUN_MIN ? MIN_SHORT_EASY_MIN : MIN_RUN_MIN, roundFive(easy * RACE_WEEK_EASY_SHARE))
  return { longest, easy, ...(stretch > easy && { stretch }), spikeStepMin: SPIKE_STEP_MIN, ...(setup.goal !== 'habit' && { raceWeekEasy }),
    recover, shortEasyRuns: easy < MIN_RUN_MIN, evidence: {
    runs: runs.length, easyRuns: easyRuns.length,
    longest: reported && reported >= Math.max(0, ...runs.map((log) => log.actualMin)) ? 'reported' : runs.length ? 'logs' : 'default',
    easy: easyRuns.length ? 'logs' : setup.usualEasyMin ? 'reported' : 'default', recovery: recover ? recovery : undefined,
  } }
}

export function starterScenario(seed: PlanSeed): Scenario {
  const { startedAt, zone, setup, events, key, training } = seed
  const first = localDate(startedAt, zone)
  const ids = key ? calendarWeek(startedAt, zone).dates : Array.from({ length: 7 }, (_, i) => addDays(first, i))
  const days = ids.map((id) => ({ id, zone }))
  const preferred = windows[setup.time]
  const easy = training?.easy ?? baseline[setup.experience].easy
  const recent = training?.longest ?? baseline[setup.experience].recent
  const profile = {
    homeZone: zone, race: seed.race ?? raceFrom(setup), ...trainingPreferences(setup), dayWindow: { startMin: 6 * 60, endMin: 21 * 60 + 30 },
    longestRunLast30dMin: recent, typicalEasyMin: easy,
    shortEasyRuns: training?.shortEasyRuns,
    // A week saved before the 5-minute step carries none, so its runs are still checked against the 10% line.
    spikeStepMin: training?.spikeStepMin,
    raceAwareScheduling: seed.policy === 'race-aware',
  }
  const ctx: PlanContext = {
    now: startedAt, days, events, profile, settings: { bufferMin: setup.bufferMin }, answers: { events: {}, ranges: [] },
  }
  const selected = days.filter((d) => d.id >= first && (setup.availability ? preferredWindows(ctx, d).length > 0 : setup.days.includes(weekdayOf(d.id))) &&
    (training ? profile.race.goal !== 'finish' || d.id < profile.race.date : !setup.date || d.id <= setup.date))
  const workouts: Workout[] = []
  const tasks: PrepTask[] = []
  const legacyLong = setup.goal === 'marathon' && setup.experience === 'experienced' ? 90
    : setup.goal !== 'habit' && setup.experience === 'experienced' ? 75
    : setup.goal !== 'habit' && setup.experience === 'regular' ? MIN_LONG_MIN : 0
  const longDays = seed.policy === 'race-aware' ? selected.filter((d) => !raceLimit(profile, d.id, 'long'))
    : training && profile.race.goal === 'finish' ? selected.filter((d) => addDays(d.id, 7) <= profile.race.date) : selected
  const adaptiveLong = training?.recover ? 0 : longRunTarget(setup.goal, recent)
  const long = training ? (profile.race.goal === 'finish' && adaptiveLong >= MIN_LONG_MIN ? adaptiveLong : 0) : legacyLong

  function place(type: WorkoutType, minutes: number, candidates: typeof selected) {
    for (const day of candidates) {
      if (workouts.some((w) => w.dayId === day.id)) continue
      const preferredStart = setup.availability && preferredWindows(ctx, day)[0]?.start
      const targetMin = (preferredStart ? minutesOfDay(preferredStart, day.zone) : preferred.startMin) + 30
      const options = { targetMin }
      let slot = findPlacements(ctx, day, workouts, minutes, options)
        .find((p) => p.certainty.level === 'confirmed')
      if (!slot && seed.policy === 'race-aware' && (type === 'easy' || type === 'recovery')) {
        const fit = maxDurationOn(ctx, day, workouts, { ...options, cap: minutes, confirmedOnly: true })
        if (fit >= minimumRunMin(profile, type)) {
          slot = findPlacements(ctx, day, workouts, fit, options).find((p) => p.certainty.level === 'confirmed')
        }
      }
      if (!slot) continue
      const workout: Workout = {
        id: type === 'long' ? 'starter-long' : `starter-easy-${workouts.length}`, type, durationMin: slot.durationMin,
        plannedType: type, plannedDurationMin: minutes, usualStartMin: targetMin,
        homeDayId: day.id, dayId: day.id, start: slot.start, status: 'planned',
      }
      if (validatePlan(ctx, [...workouts, workout], [], 'engine').some((v) => v.severity === 'block')) continue
      workouts.push(workout)
      return true
    }
    return false
  }

  if (long && longDays.length && !seed.carryPreparation) {
    if (!place('long', long, [...longDays].reverse())) {
      workouts.push({
        id: 'starter-long', type: 'long', durationMin: long, plannedType: 'long', plannedDurationMin: long,
        usualStartMin: preferred.startMin + 30, homeDayId: longDays.at(-1)!.id, dayId: null, start: null, status: 'dropped',
      })
    }
    tasks.push(...preparationTasks.filter((task) => long >= task.minDurationMin))
  }

  const scheduledCount = () => seed.policy === 'race-aware' ? workouts.filter((w) => w.status === 'planned').length : workouts.length
  const evidence = training?.evidence
  const remaining = profile.race.date ? daysBetween(first, profile.race.date) : 0
  const tempo = training && tempoTarget(setup, training, remaining)
  if (tempo) place('tempo', tempo, selected)
  const count = Math.min(setup.runs - scheduledCount(), selected.length)
  const spaced = Array.from({ length: count }, (_, i) => selected[Math.round(i * (selected.length - 1) / Math.max(1, count - 1))]!)
  // Without a long run yet, the last run of the week is the longer one. Plans saved before this rule carry no stretch and replay unchanged.
  const stretch = !long && profile.race.goal === 'finish' && training?.stretch && training.stretch > easy ? training.stretch : 0
  const stretchDay = stretch ? spaced.findLast((day) => longDays.includes(day))?.id : undefined
  // In the last six days before the race the easy run is the reduced one. Plans saved before this rule carry none and replay unchanged.
  const raceWeekEasy = profile.race.goal === 'finish' ? training?.raceWeekEasy : undefined
  for (const day of [...new Set([...spaced, ...selected])]) {
    if (scheduledCount() >= setup.runs) break
    const minutes = day.id === stretchDay ? stretch : raceWeekEasy !== undefined && daysBetween(day.id, profile.race.date) < 7 ? raceWeekEasy : easy
    place(evidence?.recovery && zonedBeforeRecovery(day.id, zone, evidence.recovery.until) ? 'recovery' : 'easy', minutes, [day])
  }

  return {
    id: key ? `google-${key}-${ids[0]}` : `personal-${startedAt}`, source: key ? 'google' : 'personal',
    title: key ? { ko: 'Google 캘린더', en: 'Google Calendar' } : { ko: '내 러닝 계획', en: 'My running plan' },
    summary: { ko: '가능한 시간에 맞춘 러닝 계획', en: 'A running plan that fits your availability' },
    now: startedAt, days, events, profile, workouts, tasks, steps: [], prepLongTarget: training ? adaptiveLong : legacyLong, trainingBasis: training,
  }
}

function zonedBeforeRecovery(day: string, zone: string, until: number): boolean {
  return day <= localDate(until, zone)
}
