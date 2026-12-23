// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MIN, zonedToInstant } from '../../core/time'
import { defaultSetup, trainingBasis } from '../../data/trainingSetup'
import { loadWorkspace, previousWeek, saveWorkspace, updateWorkspace, type Workspace } from './workspace'

const zone = 'Australia/Sydney'
const primary = 'a'.repeat(32)
const secondary = 'b'.repeat(32)
const at = (day: string, minutes = 0) => zonedToInstant(day, minutes, zone)
const setup = { ...defaultSetup, goal: 'half' as const, date: '2026-12-13', recentLongestMin: 95 }

function start(day: string, key?: string) {
  const startedAt = at(day)
  return updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
    startedAt, zone, key, setup, events: [], policy: 'race-aware', training: trainingBasis(setup, [], startedAt),
  } })
}

function sync(workspace: Workspace, now: number, key = primary) {
  return updateWorkspace(workspace, { type: 'calendar-snapshot', key, zone, now, events: [], enter: true })
}

afterEach(() => localStorage.clear())

describe('previous saved training week', () => {
  it('preserves accepted workouts, check-ins, and race when starting a new connected week', () => {
    const first = start('2026-09-28', primary)
    const workout = first.current.plan.workouts.find((item) => item.type === 'easy')!
    const recorded = updateWorkspace(sync(first, workout.start! + workout.durationMin * MIN), {
      type: 'check-in', workoutId: workout.id,
      input: { outcome: 'completed', actualMin: workout.durationMin, effort: 3, note: 'Recorded before the rollover' },
    })
    const upcoming = recorded.current.plan.workouts.find((item) => item.start !== null && item.start > recorded.current.now)!
    const drafted = updateWorkspace(recorded, { type: 'rest-today', workoutId: upcoming.id })
    expect(drafted.current.pending).not.toBeNull()
    const next = sync(drafted, at('2026-10-05'))
    const newRace = updateWorkspace(next, { type: 'set-goal', race: { ...next.current.race, id: 'next-race', date: '2027-02-21' } })
    const changed = updateWorkspace(newRace, { type: 'set-buffer', bufferMin: 20 })
    const serializedBeforeRead = JSON.stringify(changed)
    const archive = previousWeek(changed)
    expect(archive).toMatchObject({
      scenario: { id: drafted.current.scenario.id }, race: drafted.current.race, plan: drafted.current.plan,
      history: drafted.current.history, settings: drafted.current.settings, pending: null, notice: null,
    })
    expect(archive?.history[0]).toMatchObject({ workoutId: workout.id, outcome: 'completed', effort: 3 })
    expect(JSON.stringify(changed)).toBe(serializedBeforeRead)

    expect(saveWorkspace(changed)).toBe(true)
    expect(previousWeek(loadWorkspace())?.plan).toEqual(archive?.plan)
  })

  it('uses personal rolling week boundaries across a daylight-saving change', () => {
    const first = start('2026-10-01')
    expect(previousWeek(first)).toBeUndefined()
    const next = updateWorkspace(first, { type: 'tick', now: at('2026-10-08') })
    const archive = previousWeek(next)
    expect(next.current.scenario.days[0]?.id).toBe('2026-10-08')
    expect(archive?.scenario.days[0]?.id).toBe('2026-10-01')
    expect(archive?.scenario.days.at(-1)?.id).toBe('2026-10-07')
  })

  it('does not fill a skipped week or mix account and simulation history', () => {
    const first = start('2026-09-28', primary)
    const next = sync(first, at('2026-10-05'))
    expect(previousWeek(next)?.scenario.id).toBe(first.current.scenario.id)
    expect(previousWeek(sync(next, at('2026-10-05'), secondary))).toBeUndefined()
    expect(previousWeek(sync(next, at('2026-10-19')))).toBeUndefined()
    expect(previousWeek(updateWorkspace(next, { type: 'load', scenarioId: 'travel-weekend' }))).toBeUndefined()
  })
})
