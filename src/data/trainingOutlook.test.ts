import { describe, expect, it } from 'vitest'
import { initState, reduce } from '../core/engine'
import { zonedToInstant } from '../core/time'
import type { WorkoutLog } from '../core/types'
import { trainingOutlook } from './trainingOutlook'
import { defaultSetup, starterScenario, trainingBasis, type TrainingSetup } from './trainingSetup'

const zone = 'Asia/Seoul'
const at = (day: string, minutes = 5 * 60) => zonedToInstant(day, minutes, zone)
const monday = at('2026-12-07')
const sunday = at('2026-12-13', 20 * 60)
const raceSetup: TrainingSetup = { ...defaultSetup, goal: 'half', date: '2027-02-14', recentLongestMin: 95 }

function start(setup: TrainingSetup = raceSetup) {
  const state = initState(starterScenario({
    startedAt: monday, zone, setup, events: [], policy: 'race-aware', carryPreparation: true,
    training: trainingBasis(setup, [], monday),
  }))
  return reduce(state, { type: 'track-preparation', done: [] })
}

describe('race training outlook', () => {
  it('shows the first eligible opportunity once per unfinished task without using a pending plan', () => {
    const state = start()
    expect(state.pending?.workouts.some((w) => w.type === 'long' && w.status === 'planned')).toBe(true)
    expect(state.plan.workouts.some((w) => w.type === 'long' && w.status === 'planned')).toBe(false)
    const original = JSON.stringify(state)
    const result = trainingOutlook(state, raceSetup, [])
    expect(result).toEqual(trainingOutlook({ ...state, pending: null }, raceSetup, []))
    expect(result.tasks).toEqual([
      { kind: 'late-run-check', weekStart: '2026-12-14' },
      { kind: 'fueling-rehearsal', weekStart: '2026-12-14' },
    ])
    expect(JSON.stringify(state)).toBe(original)

    const partial = reduce(state, { type: 'track-preparation', done: ['late-run-check'] })
    expect(trainingOutlook(partial, raceSetup, []).tasks).toEqual([
      { kind: 'fueling-rehearsal', weekStart: '2026-12-14' },
    ])
  })

  it('points each preparation task at the first week the growing long run is long enough, or at none when the race comes first', () => {
    const setup = { ...raceSetup, recentLongestMin: 55 }
    const outlook = trainingOutlook(start(setup), setup, [])
    expect(outlook.weeks.slice(0, 4).map((week) => week.longMin)).toEqual([60, 65, 70, 75])
    expect(outlook.tasks).toEqual([
      { kind: 'late-run-check', weekStart: '2027-01-04' },
      { kind: 'fueling-rehearsal', weekStart: '2027-01-25' },
    ])
    const soon = { ...setup, date: '2027-01-10' }
    expect(trainingOutlook(start(soon), soon, []).tasks).toEqual([
      { kind: 'late-run-check', weekStart: null },
      { kind: 'fueling-rehearsal', weekStart: null },
    ])
  })

  it('builds a beginner up week by week, each longest run at most 5 minutes or 10% past the one before it', () => {
    const setup: TrainingSetup = { ...defaultSetup, goal: 'half', date: '2027-03-07' }
    const state = start(setup)
    const first = trainingOutlook(state, setup, [])
    const weeks = [...first.weeks, ...trainingOutlook(state, setup, [], 1).weeks]
    const building = weeks.slice(0, -1)
    let longest = Math.max(...state.plan.workouts.map((w) => w.durationMin))
    for (const week of building) {
      const peak = week.longMin ?? week.stretchMin ?? 0
      expect(week.direction).toBe('build')
      expect(peak).toBeGreaterThan(longest)
      expect(peak).toBeLessThanOrEqual(Math.max(longest * 1.1, longest + 5))
      longest = peak
    }
    // Under 50 minutes the longer run grows 5 minutes a week, then becomes a long run at 60.
    expect(state.plan.workouts.map((w) => w.durationMin)).toEqual([20, 20, 30])
    expect(building.slice(0, 6).map((week) => week.longMin ?? week.stretchMin)).toEqual([35, 40, 45, 50, 55, 60])
    expect(building[5]).toMatchObject({ longMin: 60, stretchMin: null })
    const minutes = building.map((week) => week.minutes)
    expect(minutes).toEqual([...minutes].sort((a, b) => a - b))
    expect(first.peakMin).toBe(longest)
    expect(longest).toBeGreaterThanOrEqual(60)
    expect(weeks.at(-1)).toMatchObject({ end: setup.date, direction: 'taper', longMin: null, stretchMin: null })
  })

  it('forecasts the runs the next week really gets when this week goes to plan', () => {
    const setup: TrainingSetup = { ...defaultSetup, goal: 'half', date: '2027-03-07' }
    const week = (startedAt: number, logs: WorkoutLog[]) => initState(starterScenario({
      startedAt, zone, setup, events: [], policy: 'race-aware', training: trainingBasis(setup, logs, startedAt),
    }))
    const logs: WorkoutLog[] = []
    let state = week(monday, logs)
    for (let round = 0; round < 4; round++) {
      const forecast = trainingOutlook(state, setup, logs).next!
      logs.push(...state.plan.workouts.map((w): WorkoutLog => ({
        workoutId: w.id, workoutType: w.type, dayId: w.dayId!, start: w.start!, outcome: 'completed', plannedMin: w.durationMin, actualMin: w.durationMin, effort: 4,
      })))
      state = week(at(forecast.start), logs)
      const planned = state.plan.workouts.map((w) => w.durationMin)
      expect(planned.reduce((sum, minutes) => sum + minutes, 0)).toBe(forecast.minutes)
      expect(Math.max(...planned)).toBe(forecast.stretchMin)
    }
  })

  it('keeps the longer run and the long run of a reduced-load week on the 5-minute grid', () => {
    const cutShort = (day: string, plannedMin: number): WorkoutLog => ({
      workoutId: day, workoutType: 'easy', dayId: day, start: at(day, 7 * 60), outcome: 'shortened', plannedMin, actualMin: plannedMin / 2, effort: 4,
    })
    const building: TrainingSetup = { ...defaultSetup, goal: 'half', date: '2027-03-07', recentLongestMin: 40 }
    const reduced = trainingOutlook(start(building), building, [cutShort('2026-12-03', 40), cutShort('2026-12-05', 40)]).next
    expect(reduced).toMatchObject({ reducedLoad: true, longMin: null, stretchMin: 40 })
    const trained = { ...building, recentLongestMin: 85 }
    expect(trainingOutlook(start(trained), trained, [cutShort('2026-12-03', 60), cutShort('2026-12-05', 60)]).next)
      .toMatchObject({ reducedLoad: true, longMin: 75 })
  })

  it('forecasts the race week the weekly plan really gets, with its easy runs reduced', () => {
    const setup: TrainingSetup = { ...defaultSetup, goal: 'half', date: '2026-12-20', recentLongestMin: 95, usualEasyMin: 45 }
    const week = (startedAt: number, logs: WorkoutLog[]) => initState(starterScenario({
      startedAt, zone, setup, events: [], policy: 'race-aware', training: trainingBasis(setup, logs, startedAt),
    }))
    const state = week(monday, [])
    expect(state.plan.workouts.map((w) => w.durationMin).sort()).toEqual([45, 45, 95])
    const forecast = trainingOutlook(state, setup, []).next!
    expect(forecast).toMatchObject({ start: '2026-12-14', direction: 'taper', longMin: null, easyCount: 2, minutes: 50 })
    const logs = state.plan.workouts.map((w): WorkoutLog => ({
      workoutId: w.id, workoutType: w.type, dayId: w.dayId!, start: w.start!, outcome: 'completed', plannedMin: w.durationMin, actualMin: w.durationMin, effort: 4,
    }))
    expect(week(at(forecast.start), logs).plan.workouts.map((w) => w.durationMin)).toEqual([25, 25])
  })

  it('permits a preferred long run exactly seven days before a race and excludes it six days before', () => {
    const seven = { ...raceSetup, days: [0], date: '2026-12-27' }
    const six = { ...seven, date: '2026-12-26' }
    const allowed = trainingOutlook(start(seven), seven, [])
    const taper = trainingOutlook(start(six), six, [])
    expect(allowed.next).toMatchObject({ start: '2026-12-14', longMin: 95 })
    expect(allowed.weeks.at(-1)).toMatchObject({ end: seven.date, easyCount: 0, longMin: null, minutes: 0 })
    expect(allowed.tasks.every((task) => task.weekStart === '2026-12-14')).toBe(true)
    expect(taper.next).toMatchObject({ start: '2026-12-14', direction: 'taper', longMin: null })
    expect(taper.weeks.every((week) => week.start <= six.date)).toBe(true)
    expect(taper.tasks.every((task) => task.weekStart === null)).toBe(true)
  })

  it('reflects a recent high-effort Sunday check-in in the first forecast week', () => {
    const last: WorkoutLog = {
      workoutId: 'sunday', workoutType: 'long', dayId: '2026-12-13', start: at('2026-12-13', 8 * 60),
      outcome: 'completed', plannedMin: 95, actualMin: 95, effort: 9,
    }
    const state = { ...start(), now: sunday }
    expect(trainingOutlook(state, raceSetup, [last]).next).toMatchObject({ start: '2026-12-14', direction: 'recover' })
    expect(trainingOutlook(state, raceSetup, [{ ...last, effort: 4 }]).next?.direction).toBe('train')
  })

  it('bounds the habit forecast to one week and handles race day and elapsed goals', () => {
    const habit = trainingOutlook(start(defaultSetup), defaultSetup, [])
    expect(habit).toMatchObject({ status: 'no-race', remainingDays: null, totalWeeks: 1, next: { longMin: null } })
    const setup = { ...raceSetup, date: '2026-12-12' }
    const state = start(setup)
    const thisWeek = trainingOutlook(state, setup, [])
    const today = trainingOutlook({ ...state, now: at(setup.date) }, setup, [])
    const passed = trainingOutlook({ ...state, now: sunday }, setup, [])
    expect(thisWeek).toMatchObject({ status: 'this-week', remainingDays: 5, weeks: [] })
    expect(today).toMatchObject({ status: 'race-today', remainingDays: 0, weeks: [] })
    expect(passed).toMatchObject({ status: 'passed', weeks: [] })
  })

  it('pages distant race weeks without moving the next-week preview or duplicating preparation opportunities', () => {
    const setup = { ...raceSetup, date: '2027-11-21' }
    const state = start(setup)
    const first = trainingOutlook(state, setup, [])
    const second = trainingOutlook(state, setup, [], first.page + 1)
    expect(first.pageCount).toBeGreaterThan(1)
    expect(second.page).toBe(first.page + 1)
    expect(second.weeks[0]?.start).toBeDefined()
    expect(second.weeks[0]!.start > first.weeks.at(-1)!.end).toBe(true)
    expect(second.next).toEqual(first.next)
    expect(second.tasks).toEqual(first.tasks)
  })
})
