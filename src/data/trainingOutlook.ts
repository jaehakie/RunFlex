import { effortTargets } from '../core/checkIn'
import type { AppState } from '../core/engine'
import { MIN_LONG_MIN, minimumRunMin } from '../core/rules'
import { freeIntervals, GRID_MIN, preferredWindows, raceLimit } from '../core/slots'
import { taskStatus } from '../core/tasks'
import { addDays, daysBetween, localDate, MIN, zonedToInstant } from '../core/time'
import type { CalendarEvent, PlanContext, PrepTaskKind, Profile, WorkoutLog, WorkoutType } from '../core/types'
import { longRunTarget, RACE_WEEK_EASY_SHARE, tempoTarget, trainingBasis, trainingPreferences, trainingRecoveryUntil, type TrainingSetup } from './trainingSetup'

const PAGE_WEEKS = 6
type OutlookStatus = 'no-race' | 'passed' | 'race-today' | 'this-week' | 'upcoming'

export interface ForecastWeek {
  start: string
  end: string
  /** `build` is a week that holds a longer run or a longer easy run than the runner has done lately. */
  direction: 'train' | 'build' | 'recover' | 'taper' | 'rest'
  easyCount: number
  longMin: number | null
  /** The longer easy run of a week that has no long run yet. */
  stretchMin: number | null
  longShare: number
  tempoMin: number | null
  reducedLoad: boolean
  minutes: number
}

interface ForecastRun { day: string; type: WorkoutType; minutes: number }

/** A run counted as done to plan at an effort inside its target range. */
function assumed(id: string, type: WorkoutType, day: string, start: number, minutes: number): WorkoutLog {
  return { workoutId: id, workoutType: type, dayId: day, start, plannedMin: minutes, outcome: 'completed', actualMin: minutes, effort: effortTargets[type][1] }
}

function estimateWeek(start: string, profile: Profile, bufferMin: number, runs: number, longTarget: number, stretch: number, tempo: number,
  recoveryUntil: number, loadFactor: number, events: CalendarEvent[]): { week: ForecastWeek; planned: ForecastRun[] } {
  const zone = profile.homeZone
  const days = Array.from({ length: 7 }, (_, index) => ({ id: addDays(start, index), zone }))
  const ctx: PlanContext = {
    now: zonedToInstant(start, 0, zone), profile, days, events, settings: { bufferMin }, answers: { events: {}, ranges: [] },
  }
  const lastDay = days.at(-1)!.id
  const end = profile.race.goal === 'finish' && profile.race.date < lastDay ? profile.race.date : lastDay
  const recovering = recoveryUntil >= ctx.now
  const estimates = days.flatMap((day) => {
    if (raceLimit(profile, day.id, 'easy')) return []
    const preferred = preferredWindows(ctx, day)
    if (preferred.length === 0) return []
    const free = freeIntervals(ctx, day, [])
    const capacity = Math.max(0, ...preferred.flatMap((preferred) => free.map((window) =>
      (Math.min(preferred.end, window.end) - Math.max(preferred.start, window.start)) / MIN - bufferMin)))
    const duration = Math.floor(capacity / GRID_MIN) * GRID_MIN
    const taper = profile.race.goal === 'finish' && daysBetween(day.id, profile.race.date) < 7
    // The race-week reduction the weekly plan applies too.
    const easyTarget = Math.max(minimumRunMin(profile, 'easy'), Math.floor(profile.typicalEasyMin * loadFactor * (taper ? RACE_WEEK_EASY_SHARE : 1) / GRID_MIN) * GRID_MIN)
    return [{ day: day.id, duration, easy: Math.min(duration, easyTarget, recovering ? 30 : Infinity),
      long: raceLimit(profile, day.id, 'long') || recovering ? 0 : Math.min(duration, longTarget) }]
  })
  const long = estimates.filter((estimate) => estimate.long >= MIN_LONG_MIN).sort((a, b) => b.long - a.long || b.day.localeCompare(a.day))[0]
  const quality = tempo && !recovering && estimates.find((estimate) => estimate !== long && estimate.duration >= tempo &&
    (!long || Math.abs(daysBetween(estimate.day, long.day)) >= 2))
  const easy = estimates.filter((estimate) => estimate !== long && estimate !== quality && estimate.easy >= minimumRunMin(profile, 'easy'))
    .slice(0, runs - Number(Boolean(long)) - Number(Boolean(quality)))
  // Without a long run, the last easy day clear of race week carries the week's longer run.
  const stretchDay = long || recovering || !stretch ? undefined
    : easy.findLast((estimate) => !raceLimit(profile, estimate.day, 'long') && Math.min(estimate.duration, stretch) > estimate.easy)
  const stretchMin = stretchDay ? Math.min(stretchDay.duration, stretch) : null
  const planned: ForecastRun[] = [
    ...easy.map((estimate) => ({ day: estimate.day, type: 'easy' as const, minutes: estimate === stretchDay ? stretchMin! : estimate.easy })),
    ...(long ? [{ day: long.day, type: 'long' as const, minutes: long.long }] : []),
    ...(quality ? [{ day: quality.day, type: 'tempo' as const, minutes: tempo }] : []),
  ]
  const taper = profile.race.goal === 'finish' && addDays(end, 7) > profile.race.date && !long
  const minutes = planned.reduce((sum, run) => sum + run.minutes, 0)
  return { planned, week: {
    start, end, easyCount: easy.length, longMin: long?.long ?? null, stretchMin, longShare: minutes ? Math.round(100 * (long?.long ?? 0) / minutes) : 0,
    tempoMin: quality ? tempo : null, reducedLoad: loadFactor < 1, minutes,
    direction: taper ? 'taper' : minutes === 0 ? 'rest' : recovering ? 'recover' : 'train',
  } }
}

/**
 * A read-only estimate of the weeks to race day. It assumes the plan is followed: the runs still ahead this week and
 * then each forecast week count as done at their planned length, and feed the next week's training basis the way real
 * check-ins would. The weekly plan uses the same basis, so a week that goes to plan gets what was forecast for it.
 */
export function trainingOutlook(state: AppState, setup: TrainingSetup | undefined, history: readonly WorkoutLog[], page = 0) {
  const { scenario, race, now } = state
  const zone = scenario.profile.homeZone
  const today = localDate(now, zone)
  const start = addDays(scenario.days.at(-1)?.id ?? today, 1)
  const hasRace = race.goal === 'finish' && Boolean(race.date)
  const remainingDays = hasRace ? daysBetween(today, race.date) : null
  const status: OutlookStatus = remainingDays === null ? 'no-race' : remainingDays < 0 ? 'passed' : remainingDays === 0 ? 'race-today'
    : race.date < start ? 'this-week' : 'upcoming'
  const totalWeeks = status === 'no-race' ? 1 : status === 'upcoming' ? Math.floor(daysBetween(start, race.date) / 7) + 1 : 0
  const pageCount = Math.ceil(totalWeeks / PAGE_WEEKS)
  const currentPage = Math.max(0, Math.min(pageCount - 1, page))
  const runs = setup?.runs ?? Math.max(1, scenario.workouts.length || 3)
  const recoveryUntil = trainingRecoveryUntil(history, now) ?? -Infinity
  const recent = history.filter((log) => log.start < now && log.start >= now - 14 * 1440 * MIN)
  const plannedMinutes = recent.reduce((sum, log) => sum + log.plannedMin, 0)
  const completedMinutes = recent.reduce((sum, log) => sum + (log.outcome === 'skipped' ? 0 : Math.min(log.actualMin, log.plannedMin)), 0)
  const reduceLoad = recent.length >= 2 && completedMinutes < plannedMinutes * 0.75
  const knownEvents = state.events.filter((event) => event.end > zonedToInstant(start, 0, zone))
  // Workout ids repeat from week to week, so a run still ahead is told by its status and time, not by its id.
  const logs = [...history, ...(setup ? state.plan.workouts.flatMap((w) =>
    w.status === 'planned' && w.start !== null && w.dayId !== null && w.start >= now ? [assumed(w.id, w.type, w.dayId, w.start, w.durationMin)] : []) : [])]
  const all: ForecastWeek[] = []
  let easyBefore = (state.trainingRevision?.basis ?? scenario.trainingBasis)?.easy
  for (let index = 0; index < totalWeeks; index++) {
    const weekStart = addDays(start, index * 7)
    const basis = setup && trainingBasis(setup, logs, zonedToInstant(weekStart, 0, zone))
    const profile: Profile = {
      ...scenario.profile,
      ...(setup && trainingPreferences(setup)),
      race,
      raceAwareScheduling: true,
      longestRunLast30dMin: basis ? basis.longest : scenario.profile.longestRunLast30dMin,
      typicalEasyMin: basis ? basis.easy : scenario.profile.typicalEasyMin,
      shortEasyRuns: basis ? basis.shortEasyRuns : scenario.profile.shortEasyRuns,
    }
    const factor = reduceLoad && index === 0 ? 0.85 : 1
    const longTarget = hasRace ? longRunTarget(setup?.goal ?? 'half', profile.longestRunLast30dMin) : 0
    const tempo = hasRace && setup && basis && factor === 1 ? tempoTarget(setup, { ...basis, recover: false }, daysBetween(weekStart, race.date)) : 0
    const scaled = (minutes: number) => Math.floor(minutes * factor / GRID_MIN) * GRID_MIN
    const { week, planned } = estimateWeek(weekStart, profile, state.settings.bufferMin, runs, scaled(longTarget), scaled(basis?.stretch ?? 0),
      tempo, recoveryUntil, factor, knownEvents)
    const peak = Math.max(week.longMin ?? 0, week.stretchMin ?? 0)
    if (week.direction === 'train' && basis && (peak > basis.longest || (easyBefore !== undefined && basis.easy > easyBefore))) week.direction = 'build'
    easyBefore = basis?.easy ?? easyBefore
    all.push(week)
    for (const run of planned) logs.push(assumed(`forecast-${run.day}`, run.type, run.day, zonedToInstant(run.day, 12 * 60, zone), run.minutes))
  }
  const firstIndex = currentPage * PAGE_WEEKS
  const weeks = all.slice(firstIndex, firstIndex + PAGE_WEEKS)
  const next = all[0]
  const peakMin = Math.max(0, ...all.map((week) => week.longMin ?? week.stretchMin ?? 0))
  const tasks: { kind: PrepTaskKind; weekStart: string | null }[] = []
  if (hasRace) {
    const seen = new Set<PrepTaskKind>()
    for (const task of state.tasks) {
      const status = taskStatus(task, state.plan.workouts, state.now)
      if (seen.has(task.kind) || (status !== 'open' && status !== 'ran')) continue
      seen.add(task.kind)
      const week = all.find((row) => (row.longMin ?? 0) >= task.minDurationMin)
      tasks.push({ kind: task.kind, weekStart: week?.start ?? null })
    }
  }
  return { status, remainingDays, weeks, next, totalWeeks, page: currentPage, pageCount, tasks, peakMin }
}
