// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { canRestore } from '../../core/engine'
import { raceKey } from '../../core/tasks'
import { MIN, zonedToInstant } from '../../core/time'
import type { CalendarEvent } from '../../core/types'
import { previewSchedule } from '../../data/schedulePreview'
import { defaultSetup, trainingBasis } from '../../data/trainingSetup'
import { changeHistory, loadWorkspace, saveWorkspace, updateWorkspace, type Workspace } from './workspace'

const zone = 'Asia/Seoul'
const key = 'a'.repeat(32)
const day = '2026-12-14'
const at = (clock: number, date = day) => zonedToInstant(date, clock, zone)
const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-03-21', recentLongestMin: 100, usualEasyMin: 30 }
const busy = (start: number, end: number, status: CalendarEvent['status'] = 'busy'): CalendarEvent =>
  ({ id: 'fixture', start, end, status, title: { ko: '일정', en: 'Calendar event' } })

function start(days = [2, 4, 0], live = false) {
  const startedAt = at(6 * 60)
  const options = { ...setup, days }
  return updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: { startedAt, zone, setup: options, events: [],
    key: live ? key : undefined, training: trainingBasis(options, [], startedAt), policy: 'race-aware' } })
}

function quick(state: Workspace, duration = 40, moveId?: string) {
  return updateWorkspace(state, { type: 'quick-run', window: { start: state.current.now, end: state.current.now + duration * MIN }, moveId })
}

function confirm(state: Workspace, pending = state.current.pending) {
  if (!pending) throw new Error('Expected a proposal')
  return updateWorkspace(state, { type: 'confirm-proposal', scenarioId: state.current.scenario.id, proposalId: pending.id, signature: pending.signature })
}

function sync(state: Workspace, events: CalendarEvent[], now = state.current.now + MIN) {
  return updateWorkspace(state, { type: 'calendar-snapshot', now, zone, key, events })
}

afterEach(() => localStorage.clear())

describe('Run now', () => {
  it('previews 25 minutes and 15 minutes of buffer on a rest day, then applies once', () => {
    const world = start()
    const proposed = quick(world)
    const draft = proposed.current.pending!
    expect(draft.changes).toMatchObject([{ kind: 'add', after: { dayId: day, durationMin: 25, type: 'easy' } }])
    expect(draft.questions).toHaveLength(0)
    expect(quick(world, 20)).toBe(world)
    expect(proposed.current.plan).toBe(world.current.plan)
    const applied = confirm(proposed)
    expect(applied.current.plan.version).toBe(world.current.plan.version + 1)
    expect(confirm(applied, draft).current.plan).toBe(applied.current.plan)
    expect(saveWorkspace(applied)).toBe(true)
    expect(loadWorkspace().current.plan).toEqual(applied.current.plan)
  })

  it('adjusts a scheduled workout or moves another day’s workout, without duplicating it', () => {
    const scheduled = start([1, 4, 0])
    expect(quick(scheduled).current.pending?.changes).toMatchObject([{ before: { dayId: day }, after: { dayId: day, durationMin: 25 } }])
    const without = start()
    const easy = without.current.plan.workouts.find((workout) => workout.dayId === '2026-12-15')!
    expect(quick(without, 40, easy.id).current.pending?.changes).toMatchObject([{ workoutId: easy.id, before: { dayId: '2026-12-15' }, after: { dayId: day } }])
  })

  it('asks about tentative events and blocks a proposal when the window is filled or has passed', () => {
    const world = start([2, 4, 0], true)
    const event = busy(at(6 * 60), at(7 * 60), 'tentative')
    const changed = sync(world, [event], world.current.now)
    const proposed = quick(changed)
    expect(proposed.current.pending?.questions).toMatchObject([{ kind: 'tentative-event' }])
    expect(confirm(proposed).current.plan).toBe(changed.current.plan)
    const after = sync(proposed, [{ ...event, status: 'busy' }])
    expect(confirm(after, proposed.current.pending).current.plan).toBe(changed.current.plan)
    const tooLate = sync(quick(world), [], world.current.now + 45 * MIN)
    expect(confirm(tooLate).current.plan).toBe(world.current.plan)
  })
})

describe('calendar what-if and decision history', () => {
  it('uses local travel dates and the confirmed week without writing any virtual calendar changes', () => {
    const world = start()
    const snapshot = JSON.stringify(world)
    const input = { kind: 'exam' as const, from: '2026-12-19', to: '2026-12-20', zone }
    const preview = previewSchedule(world.current, input, world.upcomingSetup)
    expect(preview.weeks[0]).toMatchObject({ estimated: false, changes: expect.arrayContaining([expect.objectContaining({ before: expect.objectContaining({ type: 'long' }) })]) })
    expect(previewSchedule(world.current, { ...input, from: '2026-12-21' }).error).toBe('dates')
    expect(previewSchedule(world.current, { ...input, kind: 'travel', zone: 'Invalid/Zone' }).error).toBe('zone')
    expect(previewSchedule(world.current, { ...input, to: day, from: day }).weeks[0]?.changes).toHaveLength(0)
    const sydney = previewSchedule(world.current, { ...input, kind: 'travel', zone: 'Australia/Sydney' }, world.upcomingSetup)
    expect(sydney.weeks[0]?.changes.length).toBeGreaterThan(0)
    expect(previewSchedule(world.current, { ...input, from: '2026-12-26', to: '2026-12-27' }, world.upcomingSetup).weeks[0]?.estimated).toBe(true)
    expect(JSON.stringify(world)).toBe(snapshot)
  })

  it('keeps both preparation tasks open when the calendar leaves no room for a long run', () => {
    const world = start()
    const preview = previewSchedule(world.current, { kind: 'travel', from: day, to: '2026-12-21', zone: 'Australia/Sydney' }, world.upcomingSetup)
    expect(preview.weeks[0]).toMatchObject({ afterMinutes: 0, preparation: [
      { kind: 'late-run-check', before: 'scheduled', after: 'open' },
      { kind: 'fueling-rehearsal', before: 'scheduled', after: 'open' },
    ] })
    expect(preview.weeks[0]?.changes).toEqual(expect.arrayContaining([expect.objectContaining({
      before: expect.objectContaining({ type: 'long' }), after: expect.objectContaining({ status: 'dropped' }),
    })]))
  })

  it('restores only through an approved fresh proposal and records the restoration and rejection', () => {
    const initial = start([1, 4, 0], true)
    const workout = initial.current.plan.workouts.find((entry) => entry.dayId === day)!
    const edit = updateWorkspace(initial, { type: 'open-workout-editor', workoutId: workout.id })
    const applied = confirm(updateWorkspace(edit, { type: 'edit', workoutId: workout.id, startMin: 8 * 60 }))
    const record = changeHistory(applied)[0]!
    expect(canRestore(applied.current, record)).toBe(true)
    const restoring = updateWorkspace(applied, { type: 'restore-plan', decisionId: record.id })
    expect(restoring.current.plan).toBe(applied.current.plan)
    const conflicting = sync(restoring, [busy(at(6 * 60 + 45), at(7 * 60 + 5))])
    expect(conflicting.current.pending?.violations.some((issue) => issue.code === 'overlap-event')).toBe(true)
    expect(confirm(conflicting).current.plan).toBe(applied.current.plan)
    const resolved = sync(conflicting, [], conflicting.current.now + MIN)
    const declined = updateWorkspace(resolved, { type: 'dismiss' })
    expect(changeHistory(declined).some((entry) => entry.outcome === 'dismissed' && entry.restores === record.id)).toBe(true)
    expect(declined.current.plan).toBe(applied.current.plan)
    const retry = updateWorkspace(declined, { type: 'restore-plan', decisionId: record.id })
    const restored = confirm(retry)
    expect(restored.current.plan.workouts).toEqual(initial.current.plan.workouts)
    expect(confirm(restored, retry.current.pending).current.plan).toBe(restored.current.plan)
    expect(saveWorkspace(restored)).toBe(true)
    expect(changeHistory(loadWorkspace()).filter((entry) => entry.outcome === 'applied' && entry.restores === record.id)).toHaveLength(1)
  })
})

it('keeps race-day details and editable reflections with their race after changing goals and reloading', () => {
  const world = start()
  const race = world.current.race
  const data = { race, start: '08:00', zone, transport: '지하철 첫차', packed: ['bib' as const], fuel: '', finish: '2시간', reflection: '다음에는 일찍 도착하기' }
  const saved = updateWorkspace(world, { type: 'save-race-day', data })
  const other = updateWorkspace(saved, { type: 'set-goal', race: { ...race, id: 'new-race', date: '2027-04-21' } })
  const corrected = updateWorkspace(other, { type: 'save-race-day', data: { ...data, finish: '1시간 59분' } })
  expect(saveWorkspace(corrected)).toBe(true)
  const restored = loadWorkspace()
  expect(restored.current.race.id).toBe('new-race')
  expect(restored.raceDays?.[raceKey(race)]).toEqual({ ...data, finish: '1시간 59분' })
})

it('links race fueling notes only to a checked-off rehearsal for that race', () => {
  const world = start()
  const run = world.current.plan.workouts.find((workout) => workout.type === 'long')!
  const atLog = updateWorkspace(world, { type: 'tick', now: run.start! + 120 * MIN })
  const data = { race: world.current.race, zone, start: '', transport: '', fuel: '연습 때 사용했던 용품', packed: [], finish: '', reflection: '',
    fuelEvidence: { scenarioId: world.current.scenario.id, workoutId: run.id } }
  expect(updateWorkspace(atLog, { type: 'save-race-day', data })).toBe(atLog)
  const recorded = updateWorkspace(atLog, { type: 'check-in', workoutId: run.id,
    input: { outcome: 'completed', actualMin: run.durationMin, effort: 4, taskResults: { 'starter-fueling': 'done' } } })
  const saved = updateWorkspace(recorded, { type: 'save-race-day', data })
  expect(saved.raceDays?.[raceKey(data.race)]).toEqual(data)
  const nextRace = updateWorkspace(saved, { type: 'set-goal', race: { ...data.race, id: 'other-event' } })
  expect(updateWorkspace(nextRace, { type: 'save-race-day', data: { ...data, race: nextRace.current.race } })).toBe(nextRace)
})
