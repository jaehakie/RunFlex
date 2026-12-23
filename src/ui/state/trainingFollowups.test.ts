// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { workoutAlternatives } from '../../core/alternatives'
import { initState, reduce } from '../../core/engine'
import { taskStatus } from '../../core/tasks'
import { MIN, minutesOfDay, zonedToInstant } from '../../core/time'
import type { WorkoutLog } from '../../core/types'
import { scenarios } from '../../data/scenarios'
import { trainingOutlook } from '../../data/trainingOutlook'
import { defaultSetup, starterScenario, trainingBasis } from '../../data/trainingSetup'
import { loadWorkspace, saveWorkspace, updateWorkspace, workspaceHistory } from './workspace'

const zone = 'Asia/Seoul'
const at = (day: string, minute = 5 * 60) => zonedToInstant(day, minute, zone)
const now = at('2026-12-07')
const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-01-17', recentLongestMin: 100, usualEasyMin: 40 }
const seed = { setup, startedAt: now, zone, events: [], policy: 'race-aware' as const, training: trainingBasis(setup, [], now) }
const start = () => updateWorkspace(loadWorkspace(), { type: 'start-plan', seed })

afterEach(() => localStorage.clear())

describe('training refinements', () => {
  it('uses the documented 40-minute opening to offer a 25-minute easy alternative', () => {
    const state = reduce(initState(scenarios[0]!), { type: 'play-step' })
    const target = state.plan.workouts.find((run) => run.dayId === state.scenario.days[5]!.id && run.status === 'planned')!
    const options = workoutAlternatives(state, target)
    expect(options.find((option) => option.kind === 'short')?.workout.durationMin).toBe(25)
    expect(options.find((option) => option.kind === 'short')!.workout.durationMin + state.settings.bufferMin).toBe(40)
    expect(options.some((option) => option.kind === 'rest')).toBe(true)
  })

  it('saves recurring preferences and a dated exception as a proposal when requested', () => {
    const workspace = start()
    const preferences = { ...setup, availability: {
      weekdays: { 2: [{ startMin: 720, endMin: 840 }, { startMin: 1080, endMin: 1200 }] },
      exceptions: [{ from: '2026-12-08', to: '2026-12-08', windows: [{ startMin: 810, endMin: 930 }] }],
    } }
    const later = updateWorkspace(workspace, { type: 'set-training', setup: preferences })
    expect(later.current).toBe(workspace.current)
    const preview = updateWorkspace(later, { type: 'set-training', setup: preferences, thisWeek: true })
    expect(preview.current.plan).toBe(workspace.current.plan)
    const moved = preview.current.pending?.changes.find((change) => change.before?.dayId === '2026-12-08')
    expect(moved?.reason.code).toBe('preferences')
    expect(minutesOfDay(moved!.after.start!, zone)).toBeGreaterThanOrEqual(810)
    expect(saveWorkspace(preview)).toBe(true)
    expect(loadWorkspace().current.pending?.signature).toBe(preview.current.pending?.signature)
  })

  it('edits workout date, kind and rest through the same preview and application checks', () => {
    const state = start().current
    const run = state.plan.workouts.find((item) => item.type === 'easy')!
    const edit = reduce(state, { type: 'open-workout-editor', workoutId: run.id })
    const moved = reduce(edit, { type: 'edit', workoutId: run.id, dayId: '2026-12-09', workoutType: 'recovery', durationMin: 25 })
    expect(moved.plan).toBe(state.plan)
    expect(moved.pending?.workouts.find((workout) => workout.id === run.id)).toMatchObject({ dayId: '2026-12-09', type: 'recovery', durationMin: 25 })
    expect(moved.pending?.questions).toMatchObject([{ kind: 'outside-preferred' }])
    expect(reduce(moved, { type: 'apply' }).plan).toBe(state.plan)
    const rest = reduce(moved, { type: 'rest-today', workoutId: run.id })
    expect(reduce(rest, { type: 'apply' }).plan.workouts.find((workout) => workout.id === run.id)?.status).toBe('dropped')
  })

  it('updates preparation in a preview when a different workout becomes the qualifying long run', () => {
    const state = start().current
    const long = state.plan.workouts.find((run) => run.type === 'long')!
    const easy = state.plan.workouts.find((run) => run.type === 'easy')!
    const opened = reduce(state, { type: 'open-workout-editor', workoutId: long.id })
    const converted = reduce(opened, { type: 'edit', workoutId: long.id, workoutType: 'easy', durationMin: 30 })
    const moved = reduce(converted, { type: 'edit', workoutId: easy.id, workoutType: 'long', durationMin: 90 })
    const fueling = moved.tasks.find((task) => task.kind === 'fueling-rehearsal')!
    expect(taskStatus(fueling, converted.pending!.workouts, state.now)).toBe('open')
    expect(taskStatus(fueling, moved.pending!.workouts, state.now)).toBe('scheduled')
    expect(moved.plan).toBe(state.plan)
  })

  it('revokes accepted range answers only when changing relevant calendar events', () => {
    const state = start().current
    const run = state.plan.workouts.find((item) => item.type === 'easy')!
    const opened = reduce(state, { type: 'open-workout-editor', workoutId: run.id })
    const edited = reduce(opened, { type: 'edit', workoutId: run.id, dayId: '2026-12-09' })
    const question = edited.pending!.questions[0]!
    const answered = reduce(edited, { type: 'answer', questionId: question.id, free: true })
    expect(answered.answers.ranges).toHaveLength(1)
    const event = { id: 'updated', status: 'tentative' as const, title: { ko: '회의', en: 'Meeting' } }
    const unrelated = reduce(answered, { type: 'sync-calendar', now: now + MIN,
      events: [{ ...event, start: question.block.end + MIN, end: question.block.end + 20 * MIN }] })
    expect(unrelated.answers.ranges).toHaveLength(1)
    const relevant = reduce(unrelated, { type: 'sync-calendar', now: now + 2 * MIN,
      events: [{ ...event, start: question.block.start, end: question.block.end }] })
    expect(relevant.answers.ranges).toEqual([])
    expect(relevant.pending?.questions).toMatchObject([{ kind: 'tentative-event' }])
    expect(reduce(relevant, { type: 'apply' }).plan).toBe(state.plan)
  })

  it('shows training evidence and a gentler next week after fatigue or two shortened runs', () => {
    const logged: WorkoutLog = { workoutId: 'sun', workoutType: 'long', plannedMin: 100, dayId: '2026-12-13', start: at('2026-12-13'),
      outcome: 'skipped', reason: 'fatigue' }
    const monday = at('2026-12-14')
    const recovery = trainingBasis(setup, [logged], monday)
    expect(recovery.evidence).toMatchObject({ runs: 0, longest: 'reported', recovery: { day: logged.dayId, reason: 'fatigue' } })
    const rolled = starterScenario({ ...seed, startedAt: monday, training: recovery, setup: { ...setup, days: [1, 4, 0] } })
    expect(rolled.workouts.find((workout) => workout.dayId === '2026-12-14')?.type).toBe('recovery')
    const second: WorkoutLog = { ...logged, workoutId: 'thu', dayId: '2026-12-10', start: at('2026-12-10'), outcome: 'shortened', actualMin: 20, effort: 2 }
    const state = { ...start().current, now: at('2026-12-13', 22 * 60) }
    const prediction = trainingOutlook(state, setup, [{ ...logged, reason: 'schedule' }, second])
    expect(prediction.next).toMatchObject({ reducedLoad: true, longShare: expect.any(Number) })
    expect(prediction.next!.minutes).toBeLessThan(trainingOutlook(state, setup, []).next!.minutes)
  })

  it('uses goal and logged readiness to add a tempo run selectively', () => {
    const ready = { ...setup, experience: 'experienced' as const }
    const logs: WorkoutLog[] = ['2026-12-01', '2026-12-03', '2026-12-04'].map((day) => ({
      workoutId: day, workoutType: 'easy', dayId: day, start: at(day), outcome: 'completed', plannedMin: 40, actualMin: 40, effort: 3,
    }))
    const experienced = starterScenario({ ...seed, setup: ready, training: trainingBasis(ready, logs, now) })
    const beginner = starterScenario({ ...seed, setup, training: trainingBasis(setup, logs, now) })
    const habit = { ...ready, goal: 'habit' as const, date: '' }
    const habitWeek = starterScenario({ ...seed, setup: habit, training: trainingBasis(habit, logs, now) })
    expect(experienced.workouts.map((workout) => workout.type)).toEqual(['long', 'tempo', 'easy'])
    expect(beginner.workouts.map((workout) => workout.type)).toEqual(['long', 'easy', 'easy'])
    expect(habitWeek.workouts.every((workout) => workout.type === 'easy')).toBe(true)
  })

  it('corrects a saved run’s outcome from the same or an archived period without losing other records', () => {
    const workspace = start()
    const run = workspace.current.plan.workouts.find((item) => item.type === 'long')!
    const ready = updateWorkspace(workspace, { type: 'tick', now: run.start! + run.durationMin * MIN })
    const recorded = updateWorkspace(ready, { type: 'check-in', workoutId: run.id, input: {
      outcome: 'completed', actualMin: run.durationMin, effort: 4, taskResults: { 'starter-fueling': 'done' },
    } })
    const correct = { type: 'correct-workout-record' as const, scenarioId: workspace.current.scenario.id, workoutId: run.id,
      input: { outcome: 'shortened' as const, actualMin: 65, effort: 5 } }
    const changed = updateWorkspace(recorded, correct)
    expect(workspaceHistory(changed)[0]?.log).toMatchObject({ outcome: 'shortened', actualMin: 65 })
    expect(changed.current.tasks.find((task) => task.kind === 'fueling-rehearsal')?.result).toBeUndefined()
    const next = updateWorkspace(recorded, { type: 'tick', now: at('2026-12-14') })
    const archived = updateWorkspace(next, correct)
    expect(workspaceHistory(archived)[0]?.log).toMatchObject({ outcome: 'shortened', actualMin: 65 })
    expect(archived.current.plan).toBe(next.current.plan)
    expect(saveWorkspace(archived)).toBe(true)
    expect(workspaceHistory(loadWorkspace())[0]?.log).toMatchObject({ outcome: 'shortened', actualMin: 65 })
  })
})
