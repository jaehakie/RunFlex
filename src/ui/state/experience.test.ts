// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { addDays, MIN, zonedToInstant } from '../../core/time'
import type { CalendarEvent } from '../../core/types'
import { manualCalendarId } from '../../data/manualCalendar'
import { defaultSetup, trainingBasis } from '../../data/trainingSetup'
import { weeklyReview } from '../../data/weeklyReview'
import { inTrip, loadTrips, orderedTrips, saveTrips, travelZone, type Trip } from './travel'
import { loadWorkspace, manualEventsFor, previousWeek, saveWorkspace, updateWorkspace } from './workspace'

const zone = 'Asia/Seoul'
const start = '2026-12-07'
const at = (day: string, minute = 5 * 60, timeZone = zone) => zonedToInstant(day, minute, timeZone)

function begin(key?: string) {
  const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-04-01', recentLongestMin: 90 }
  const startedAt = at(start)
  return updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
    key, zone, startedAt, events: [], setup, training: trainingBasis(setup, [], startedAt), policy: 'race-aware',
  } })
}

afterEach(() => localStorage.clear())

describe('manual calendar scheduling', () => {
  it('persists selected sources across week changes and previews shifts without editing the confirmed plan', () => {
    const before = begin()
    const long = before.current.plan.workouts.find((workout) => workout.type === 'long')!
    const event: CalendarEvent = { id: manualCalendarId('test'), start: long.start! - 15 * MIN,
      end: long.start! + long.durationMin * MIN + 15 * MIN, title: { ko: '가져온 일정', en: 'Imported event' }, status: 'busy' }
    const nextWeek = { ...event, id: manualCalendarId('next'), start: at(addDays(start, 7)), end: at(addDays(start, 8)) }
    const action = { type: 'import-calendar-file' as const, events: [event, nextWeek] }
    const imported = updateWorkspace(before, action)
    expect(imported.current.plan).toBe(before.current.plan)
    expect(imported.current.pending?.changes.some((change) => change.workoutId === long.id)).toBe(true)
    expect(updateWorkspace(imported, action)).toBe(imported)
    expect(manualEventsFor(imported)).toEqual([event, nextWeek])
    expect(saveWorkspace(imported)).toBe(true)
    const restored = loadWorkspace()
    expect(restored.current.pending?.signature).toBe(imported.current.pending?.signature)
    const rolled = updateWorkspace(restored, { type: 'tick', now: at(addDays(start, 7)) })
    expect(rolled.current.events).toContainEqual(nextWeek)
    const cleared = updateWorkspace(rolled, { type: 'clear-calendar-file' })
    expect(cleared.current.plan).toBe(rolled.current.plan)
    expect(cleared.current.events).not.toContainEqual(nextWeek)
  })

  it('keeps a chosen file beside refreshes for that Google account and isolates other calendar sessions', () => {
    const key = 'a'.repeat(32)
    const before = begin(key)
    const event: CalendarEvent = { id: manualCalendarId('test'), start: at(start, 7 * 60), end: at(start, 9 * 60),
      title: { ko: '가져온 일정', en: 'Imported event' }, status: 'tentative' }
    const imported = updateWorkspace(before, { type: 'import-calendar-file', events: [event] })
    const snapshot = { type: 'calendar-snapshot' as const, key, zone, now: at(start) + MIN,
      events: [{ ...event, id: 'google-approved', status: 'busy' as const }], enter: true }
    const synced = updateWorkspace(imported, snapshot)
    expect(synced.current.events.map((row) => row.id)).toEqual([event.id, 'google-approved'])
    const switched = updateWorkspace(synced, { ...snapshot, key: 'b'.repeat(32) })
    expect(manualEventsFor(switched)).toEqual([])
    expect(switched.current.events.map((row) => row.id)).toEqual(['google-approved'])
  })
})

describe('weekly review', () => {
  it('adds an omitted previous-week log idempotently while preserving the active confirmed plan', () => {
    const before = begin()
    const run = before.current.plan.workouts.find((workout) => workout.type === 'long')!
    const next = updateWorkspace(before, { type: 'tick', now: at(addDays(start, 7)) })
    const action = { type: 'check-in-archived', scenarioId: before.current.scenario.id, workoutId: run.id,
      input: { outcome: 'shortened', actualMin: run.durationMin - 1, effort: 5 } } as const
    const recorded = updateWorkspace(next, action)
    expect(recorded.current.plan).toBe(next.current.plan)
    expect(updateWorkspace(recorded, action)).toBe(recorded)
    const archive = previousWeek(recorded)!
    expect(weeklyReview(archive)).toMatchObject({ outcomes: { completed: 0, skipped: 0, shortened: 1 }, actualMin: run.durationMin - 1 })
    expect(saveWorkspace(recorded)).toBe(true)
    expect(previousWeek(loadWorkspace())?.history).toEqual(archive.history)
  })

  it('links a reviewed Garmin result to a same-day historical workout only once', () => {
    const before = begin()
    const run = before.current.plan.workouts.find((workout) => workout.type === 'long')!
    const next = updateWorkspace(before, { type: 'tick', now: at(addDays(start, 7)) })
    const action = { type: 'import-workout-file' as const, scenarioId: before.current.scenario.id, workoutId: run.id,
      start: run.start!, minutes: run.durationMin - 1, effort: 6 }
    const recorded = updateWorkspace(next, action)
    expect(previousWeek(recorded)?.history[0]).toMatchObject({ fileImport: { provider: 'garmin-tcx', start: run.start }, actualMin: run.durationMin - 1 })
    expect(updateWorkspace(recorded, action)).toBe(recorded)
    expect(updateWorkspace(next, { ...action, start: at(start) })).toBe(next)
    const corrected = updateWorkspace(recorded, { type: 'correct-workout-record', scenarioId: action.scenarioId,
      workoutId: run.id, input: { outcome: 'completed', actualMin: run.durationMin, effort: 4 } })
    expect(previousWeek(corrected)?.history[0]).toMatchObject({ fileImport: { provider: 'garmin-tcx' }, outcome: 'completed' })
  })
})

describe('travel segments', () => {
  const sydney = { id: 'sydney', name: 'Sydney', region: '', point: [-34, 151] as [number, number], zone: 'Australia/Sydney' }
  const seoul = { id: 'seoul', name: 'Seoul', region: '', point: [37, 127] as [number, number], zone }

  it('validates adjacent segments in actual time and projects their local timezone', () => {
    const day = '2026-10-05'
    const first = { destination: sydney, from: day, to: day, fromMin: 0, toMin: 10 * 60 }
    const second = { destination: seoul, from: day, to: day, fromMin: 8 * 60, toMin: 20 * 60 }
    expect(orderedTrips([second, first])).toEqual([first, second])
    expect(orderedTrips([first, { ...second, fromMin: 7 * 60 }])).toBeUndefined()
    expect(inTrip(first, at(day, 8 * 60))).toBe(false)
    expect(travelZone([first, second], null, at(day, 8 * 60))).toBe(zone)
    expect(travelZone([first, second], null, at(day, 7 * 60))).toBe(sydney.zone)
  })

  it('imports the old single-trip storage and keeps intentional empty lists on reload', () => {
    const old: Trip = { destination: sydney, from: '2026-10-04', to: '2026-10-08' }
    localStorage.setItem('runflex.trip', JSON.stringify(old))
    expect(loadTrips()).toEqual([old])
    expect(saveTrips([])).toBe(true)
    expect(loadTrips()).toEqual([])
  })
})
