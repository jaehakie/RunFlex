import { describe, expect, it } from 'vitest'
import { contextOf, initState, reduce } from '../core/engine'
import { spikeLimitMin, validatePlan } from '../core/rules'
import { taskStatus } from '../core/tasks'
import { dayRange, minutesOfDay, weekdayOf, zonedToInstant } from '../core/time'
import type { WorkoutLog } from '../core/types'
import { workoutBlock } from '../core/workouts'
import { defaultSetup, starterScenario, trainingBasis, type PlanSeed } from './trainingSetup'

const zone = 'Asia/Seoul'
const monday = '2026-12-07'
const startedAt = zonedToInstant(monday, 360, zone)
const setup: PlanSeed = { startedAt, zone, setup: { ...defaultSetup, runs: 2, days: [1, 4, 6], bufferMin: 20 }, events: [] }

describe('building up toward a race', () => {
  const half = { ...defaultSetup, goal: 'half' as const, date: '2027-03-07' }
  const plan = (training = trainingBasis(half, [], startedAt)) => initState(starterScenario({ startedAt, zone, setup: half, events: [], policy: 'race-aware', training }))
  const easyLog = (day: string, effort = 4): WorkoutLog => ({
    workoutId: day, workoutType: 'easy', dayId: day, start: zonedToInstant(day, 7 * 60, zone), outcome: 'completed', plannedMin: 20, actualMin: 20, effort,
  })

  it('makes the last run of the week one 5-minute step longer than the longest recent run until a long run fits', () => {
    expect(trainingBasis(half, [], startedAt)).toMatchObject({ longest: 25, easy: 20, stretch: 30, spikeStepMin: 5 })
    const state = plan()
    expect(state.plan.workouts.map((w) => [w.type, w.dayId, w.durationMin])).toEqual([
      ['easy', '2026-12-08', 20], ['easy', '2026-12-10', 20], ['easy', '2026-12-13', 30],
    ])
    expect(validatePlan(contextOf(state), state.plan.workouts, [], 'engine')).toEqual([])
    const stretchAfter = (recentLongestMin: number) => trainingBasis({ ...half, recentLongestMin }, [], startedAt).stretch
    // A longest run between two grid lengths steps up to the next one that is no more than 5 minutes longer.
    expect([27, 29, 30, 45, 49, 50].map(stretchAfter)).toEqual([30, 30, 35, 50, 50, 55])
    // From 55 minutes the longer run is a long run instead.
    expect(stretchAfter(55)).toBeUndefined()
  })

  it('replays a week saved before the 5-minute step against the 10% line it was planned with', () => {
    const lengthened = (state: ReturnType<typeof plan>, workoutId: string) =>
      reduce(reduce(state, { type: 'open-workout-editor', workoutId }), { type: 'edit', workoutId, durationMin: 30 }).pending!.violations
    const state = plan({ longest: 25, easy: 20, stretch: 27, recover: false })
    expect(state.plan.workouts.map((w) => w.durationMin)).toEqual([20, 20, 27])
    expect(validatePlan(contextOf(state), state.plan.workouts, [], 'engine')).toEqual([])
    expect(lengthened(state, 'starter-easy-2')).toEqual([{ code: 'spike', workoutId: 'starter-easy-2', severity: 'warn' }])
    // In a week planned with the step, the same 30 minutes is one step past the longest run and no spike.
    expect(lengthened(plan(), 'starter-easy-0')).toEqual([])
  })

  it('keeps the step of a week planned with it when its basis is revised without one, and gives it to an older week revised with one', () => {
    const limit = (state: ReturnType<typeof plan>) => spikeLimitMin(contextOf(state), state.plan.workouts)
    const fresh = trainingBasis(half, [], startedAt)
    const older = { longest: 25, easy: 20, stretch: 27, recover: false }
    const revised = reduce(plan(), { type: 'refresh-training', basis: older, longTarget: 25 })
    expect(limit(revised)).toBe(30)
    expect(validatePlan(contextOf(revised), revised.plan.workouts, [], 'engine')).toEqual([])
    expect(limit(plan(older))).toBeCloseTo(27.5)
    expect(limit(reduce(plan(older), { type: 'refresh-training', basis: fresh, longTarget: 30 }))).toBe(30)
  })

  it('keeps the usual easy run within 10% of the longest run, so only the one longer run takes the 5-minute step', () => {
    expect(trainingBasis({ ...half, recentLongestMin: 20, usualEasyMin: 30 }, [], startedAt)).toMatchObject({ longest: 20, easy: 20, stretch: 25 })
  })

  it('cuts the easy runs of the last six days before the race, and leaves a week saved before that rule as it was', () => {
    const racing = { ...half, date: '2026-12-13', recentLongestMin: 95, usualEasyMin: 45 }
    const training = trainingBasis(racing, [], startedAt)
    expect(training).toMatchObject({ easy: 45, raceWeekEasy: 25 })
    const week = (basis: typeof training) => initState(starterScenario({ startedAt, zone, setup: racing, events: [], policy: 'race-aware', training: basis }))
      .plan.workouts.map((w) => [w.type, w.dayId, w.durationMin])
    expect(week(training)).toEqual([['easy', '2026-12-08', 25], ['easy', '2026-12-10', 25]])
    expect(week({ ...training, raceWeekEasy: undefined })).toEqual([['easy', '2026-12-08', 45], ['easy', '2026-12-10', 45]])
    // A run exactly seven days before the race keeps its usual length. The long run is left out here, as when the coach proposes it.
    const thursday = (date: string) => initState(starterScenario({
      startedAt, zone, setup: { ...racing, date, runs: 2, days: [2, 4] }, events: [], policy: 'race-aware', training, carryPreparation: true,
    })).plan.workouts.map((w) => [w.dayId, w.durationMin])
    expect(thursday('2026-12-17')).toEqual([['2026-12-08', 45], ['2026-12-10', 45]])
    expect(thursday('2026-12-16')).toEqual([['2026-12-08', 45], ['2026-12-10', 25]])
    // A short easy run is not cut below the shortest run the plan uses, and a habit plan has no race week.
    expect(trainingBasis(half, [], startedAt)).toMatchObject({ easy: 20, raceWeekEasy: 20 })
    expect(trainingBasis(defaultSetup, [], startedAt).raceWeekEasy).toBeUndefined()
  })

  it('leaves a habit plan, a recovering runner and a plan saved before the rule as they were', () => {
    expect(trainingBasis(defaultSetup, [], startedAt).stretch).toBeUndefined()
    const recovering = trainingBasis(half, [easyLog('2026-12-06', 9)], startedAt)
    expect(recovering.recover).toBe(true)
    expect(recovering.stretch).toBeUndefined()
    const saved = { ...trainingBasis(half, [], startedAt), stretch: undefined }
    expect(plan(saved).plan.workouts.map((w) => w.durationMin)).toEqual([20, 20, 20])
  })

  it('lengthens the easy run a step after two comfortable easy runs, up to half of the longest run', () => {
    const steady = [easyLog('2026-12-03'), easyLog('2026-12-05')]
    const setup = { ...half, recentLongestMin: 60 }
    expect(trainingBasis(setup, [], startedAt).easy).toBe(20)
    expect(trainingBasis(setup, steady, startedAt).easy).toBe(25)
    expect(trainingBasis(setup, [easyLog('2026-12-03'), easyLog('2026-12-05', 6)], startedAt).easy).toBe(20)
    expect(trainingBasis({ ...half, recentLongestMin: 40 }, steady, startedAt).easy).toBe(20)
    expect(trainingBasis({ ...defaultSetup, recentLongestMin: 60 }, steady, startedAt).easy).toBe(20)
  })
})

describe('first training plan', () => {
  it('fills a 40-minute confirmed opening with a 25-minute easy run plus the buffer', () => {
    const end = zonedToInstant(monday, 10 * 60, zone)
    const event = { ...dayRange(monday, zone), id: 'busy', title: { ko: '일정', en: 'Event' }, status: 'busy' as const,
      end: zonedToInstant(monday, 9 * 60 + 20, zone) }
    const preferences = { ...setup.setup, days: [1], bufferMin: 15, recentLongestMin: 55, usualEasyMin: 40 }
    const scenario = starterScenario({ ...setup, policy: 'race-aware', setup: preferences,
      events: [event], training: trainingBasis(preferences, [], startedAt) })
    const state = initState(scenario, { bufferMin: 15 })
    const workout = state.plan.workouts[0]!
    expect(workout.durationMin).toBe(25)
    expect(workout.plannedDurationMin).toBe(40)
    expect(workoutBlock(workout, state.settings)).toEqual({ start: event.end, end })
  })

  it('keeps the preferred number of easy runs when a long run cannot fit in the first plan', () => {
    const preferences = { ...setup.setup, goal: 'marathon' as const, date: '2027-02-21', recentLongestMin: 90, usualEasyMin: 30 }
    const events = [monday, '2026-12-10', '2026-12-12'].map((day) => ({
      id: day, title: { ko: '일정', en: 'Event' }, status: 'busy' as const,
      start: zonedToInstant(day, 7 * 60, zone), end: zonedToInstant(day, 10 * 60, zone),
    }))
    const scenario = starterScenario({ ...setup, policy: 'race-aware', setup: preferences, events,
      training: trainingBasis(preferences, [], startedAt) })
    expect(scenario.workouts.filter((w) => w.status === 'planned')).toHaveLength(preferences.runs)
    expect(scenario.tasks.every((task) => taskStatus(task, scenario.workouts) === 'open')).toBe(true)
  })

  it('does not move a blocked long run into the final seven days before a race', () => {
    const preferences = { ...setup.setup, goal: 'marathon' as const, date: '2026-12-14', recentLongestMin: 90, usualEasyMin: 30 }
    const scenario = starterScenario({ ...setup, policy: 'race-aware', setup: preferences,
      training: trainingBasis(preferences, [], startedAt) })
    const before = initState(scenario, { bufferMin: 20 })
    expect(before.plan.workouts.find((w) => w.type === 'long')?.dayId).toBe(monday)
    const changed = reduce(before, { type: 'sync-calendar', now: startedAt + 60_000,
      events: [{ ...dayRange(monday, zone), id: 'busy', title: { ko: '일정', en: 'Event' }, status: 'busy' }] })
    expect(changed.plan).toBe(before.plan)
    const proposal = changed.pending!
    expect(proposal.workouts.find((w) => w.type === 'long')?.status).toBe('dropped')
    expect(proposal.violations).toEqual([])
    expect(changed.tasks.every((task) => taskStatus(task, proposal.workouts) === 'open')).toBe(true)
  })

  it('places short easy runs on an empty calendar without exceeding the recent duration limit', () => {
    const preferences = { ...setup.setup, goal: 'half' as const, date: '2027-02-21', recentLongestMin: 15, usualEasyMin: 15 }
    const seed: PlanSeed = { ...setup, key: 'x'.repeat(32), setup: preferences, training: trainingBasis(preferences, [], startedAt) }
    const state = initState(starterScenario(seed), { bufferMin: 20 })
    // Toward a race the last run is the longer one, one 5-minute step past the longest recent run.
    expect(state.plan.workouts.map((w) => w.durationMin)).toEqual([15, 20])
    expect(validatePlan(contextOf(state), state.plan.workouts, [], 'engine')).toEqual([])
    // A longest run under 5 minutes still gets the shortest run the plan offers.
    const shortest = { ...preferences, recentLongestMin: 4 }
    const short = initState(starterScenario({ ...seed, setup: shortest, training: trainingBasis(shortest, [], startedAt) }), { bufferMin: 20 })
    expect(short.plan.workouts.map((w) => w.durationMin)).toEqual([5, 5])
    expect(validatePlan(contextOf(short), short.plan.workouts, [], 'engine')).toEqual([])
  })

  it('uses the requested days, duration and full buffer, including after a busy time', () => {
    const event = { ...dayRange(monday, zone), id: 'busy', title: { ko: '일정', en: 'Event' }, status: 'busy' as const,
      end: zonedToInstant(monday, 8 * 60, zone) }
    const state = initState(starterScenario({ ...setup, events: [event] }), { bufferMin: 20 })
    const workouts = state.plan.workouts
    expect(workouts).toHaveLength(2)
    expect(workouts.map((workout) => weekdayOf(workout.dayId!))).toEqual([1, 6])
    expect(workouts[0]?.durationMin).toBe(20)
    const block = workoutBlock(workouts[0]!, state.settings)!
    expect(block.start).toBeGreaterThanOrEqual(event.end)
    expect(minutesOfDay(block.end, zone)).toBeLessThanOrEqual(600)
    expect(validatePlan(contextOf(state), workouts, [], 'engine')).toEqual([])
    expect(state.pending).toBeNull()
  })

  it('keeps race tasks open when no selected date has room for the long run', () => {
    const event = { id: 'tentative', title: { ko: '일정', en: 'Event' }, status: 'tentative' as const,
      start: zonedToInstant(monday, 6 * 60, zone), end: zonedToInstant(monday, 10 * 60, zone) }
    const scenario = starterScenario({ ...setup, key: 'a'.repeat(32), events: [event],
      setup: { ...setup.setup, goal: 'marathon', experience: 'experienced', date: '2027-02-20', days: [1] } })
    const state = initState(scenario, { bufferMin: 20 })
    expect(state.plan.workouts.every((w) => w.status === 'dropped')).toBe(true)
    expect(state.tasks).toHaveLength(2)
    expect(state.tasks.every((task) => taskStatus(task, state.plan.workouts) === 'open')).toBe(true)
  })
})
