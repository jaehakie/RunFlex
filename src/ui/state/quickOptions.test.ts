// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { quickOptions } from '../../core/quickOptions'
import { MIN, zonedToInstant } from '../../core/time'
import type { CalendarEvent } from '../../core/types'
import { estimateKm, paceRange } from '../../data/paceGuide'
import { defaultSetup, trainingBasis } from '../../data/trainingSetup'
import { loadWorkspace, updateWorkspace, type Workspace } from './workspace'

const zone = 'Asia/Seoul'
const key = 'a'.repeat(32)
const day = '2026-12-14'
const at = (clock: number, date = day) => zonedToInstant(date, clock, zone)
const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-03-21', recentLongestMin: 100, usualEasyMin: 30 }

function start(days = [2, 4, 0], live = false) {
  const startedAt = at(6 * 60)
  const options = { ...setup, days }
  return updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: { startedAt, zone, setup: options, events: [],
    key: live ? key : undefined, training: trainingBasis(options, [], startedAt), policy: 'race-aware' } })
}

const windowOf = (world: Workspace, minutes: number) => ({ start: world.current.now, end: world.current.now + minutes * MIN })
const advise = (world: Workspace, minutes: number) => quickOptions(world.current, windowOf(world, minutes))

afterEach(() => localStorage.clear())

describe('Run now suggestions', () => {
  it('offers the next planned run first on a rest day, then an extra easy run and a shorter one', () => {
    const world = start()
    const next = world.current.plan.workouts.find((workout) => workout.dayId === '2026-12-15')!
    const { options, blocker } = advise(world, 60)
    expect(blocker).toBeUndefined()
    expect(options.map((option) => option.kind)).toEqual(['pull', 'extra', 'extra-short'])
    expect(options[0]).toMatchObject({ moveId: next.id, workout: { id: next.id, dayId: day, type: next.type, durationMin: next.durationMin } })
    expect(options[1]!.workout).toMatchObject({ type: 'easy', durationMin: 30, dayId: day })
    expect(options[2]!.workout.durationMin).toBe(20)
  })

  it('turns any offered option into the same proposal', () => {
    const world = start()
    for (const option of advise(world, 60).options) {
      const proposed = updateWorkspace(world, { type: 'quick-run', window: windowOf(world, 60), moveId: option.moveId, choice: option.choice })
      expect(proposed.current.pending?.changes).toHaveLength(1)
      expect(proposed.current.pending?.changes[0]?.after).toEqual(option.workout)
      expect(proposed.current.pending?.violations.filter((issue) => issue.severity === 'block')).toHaveLength(0)
    }
  })

  it('only adds what fits when the planned run is too long for the time', () => {
    const { options } = advise(start(), 40)
    expect(options.map((option) => option.kind)).toEqual(['extra'])
    expect(options[0]!.workout).toMatchObject({ type: 'easy', durationMin: 25 })
  })

  it('keeps today’s run as planned when it fits and shortens it when it does not', () => {
    const world = start([1, 4, 0])
    const today = world.current.plan.workouts.find((workout) => workout.dayId === day)!
    expect(advise(world, 60).options[0]).toMatchObject({ kind: 'planned', workout: { id: today.id, type: today.type, durationMin: today.durationMin } })
    const tight = advise(world, 40).options
    expect(tight[0]).toMatchObject({ kind: 'shorter', from: { id: today.id }, workout: { id: today.id, durationMin: 25 } })
    expect(tight.every((option) => option.workout.id === today.id)).toBe(true)
  })

  it('refuses a choice that is harder or longer than the rules allow', () => {
    const world = start()
    const window = windowOf(world, 120)
    expect(updateWorkspace(world, { type: 'quick-run', window, choice: { workoutType: 'tempo', durationMin: 30 } })).toBe(world)
    expect(updateWorkspace(world, { type: 'quick-run', window, choice: { workoutType: 'easy', durationMin: 90 } })).toBe(world)
    expect(updateWorkspace(world, { type: 'quick-run', window, choice: { workoutType: 'easy', durationMin: 10 } })).toBe(world)
    const next = world.current.plan.workouts.find((workout) => workout.dayId === '2026-12-15')!
    expect(updateWorkspace(world, { type: 'quick-run', window, moveId: next.id, choice: { workoutType: 'intervals', durationMin: next.durationMin } })).toBe(world)
  })

  it('says why nothing fits', () => {
    const world = start([2, 4, 0], true)
    expect(advise(world, 20)).toMatchObject({ options: [], blocker: 'too-short', shortestMin: 35 })
    const event: CalendarEvent = { id: 'meeting', start: at(6 * 60), end: at(8 * 60), status: 'busy', title: { ko: '회의', en: 'Meeting' } }
    const busy = updateWorkspace(world, { type: 'calendar-snapshot', now: world.current.now, zone, key, events: [event] })
    expect(advise(busy, 60)).toMatchObject({ options: [], blocker: 'busy', event: { id: 'meeting' } })
    const late = updateWorkspace(world, { type: 'calendar-snapshot', now: at(21 * 60 + 10), zone, key, events: [] })
    expect(advise(late, 60)).toMatchObject({ options: [], blocker: 'day-window' })
  })

  it('suggests making up missed running before bringing a later run forward', () => {
    const world = start([1, 4, 0])
    const resting = updateWorkspace(world, { type: 'rest-today' })
    const pending = resting.current.pending!
    const rested = updateWorkspace(resting, { type: 'confirm-proposal', scenarioId: resting.current.scenario.id, proposalId: pending.id, signature: pending.signature })
    const found = advise(rested, 60)
    expect(found.missedMin).toBeGreaterThanOrEqual(20)
    expect(found.options[0]).toMatchObject({ kind: 'extra', workout: { type: 'easy' } })
  })
})

describe('pace guide', () => {
  it('derives slower recovery and faster quality paces from the easy pace', () => {
    expect(paceRange('easy', 420)).toEqual([405, 440])
    expect(paceRange('very-easy', 420)[0]).toBeGreaterThan(420)
    expect(paceRange('comfortably-hard', 420)[1]).toBeLessThan(paceRange('easy', 420)[0])
    expect(paceRange('hard', 420)[1]).toBeLessThan(paceRange('comfortably-hard', 420)[0])
  })

  it('estimates distance from the parts of the workout', () => {
    expect(estimateKm('easy', 30, 420)).toBeCloseTo(4.3, 1)
    expect(estimateKm('tempo', 40, 420)).toBeGreaterThan(estimateKm('easy', 40, 420))
    expect(estimateKm('recovery', 30, 420)).toBeLessThan(estimateKm('easy', 30, 420))
  })
})
