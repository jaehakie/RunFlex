// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { initState, reduce, type Action } from '../../core/engine'
import { taskStatus } from '../../core/tasks'
import { addDays, MIN, zonedToInstant } from '../../core/time'
import type { CalendarEvent, PrepTaskKind, TaskResult } from '../../core/types'
import { defaultSetup, starterScenario, trainingBasis } from '../../data/trainingSetup'
import { loadWorkspace, preparationMiss, saveWorkspace, updateWorkspace, WORKSPACE_KEY, workspaceHistory, type Workspace } from './workspace'

const zone = 'Asia/Seoul'
const key = 'a'.repeat(32)
const both: PrepTaskKind[] = ['late-run-check', 'fueling-rehearsal']
const at = (day: string, minute = 5 * 60) => zonedToInstant(day, minute, zone)
const start = at('2026-12-07')
const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-03-21', recentLongestMin: 95 }
const block = (id: string, start: number, end: number, status: CalendarEvent['status'] = 'busy'): CalendarEvent =>
  ({ id, start, end, status, title: { ko: id, en: id } })
const sync = (workspace: Workspace, now: number, events: CalendarEvent[] = [], account = key) =>
  updateWorkspace(workspace, { type: 'calendar-snapshot', key: account, now, zone, events, enter: true })
const personal = (workspace: Workspace, now: number) => updateWorkspace(workspace, { type: 'tick', now })
const statuses = (workspace: Workspace) => workspace.current.tasks.map((task) =>
  taskStatus(task, workspace.current.plan.workouts, workspace.current.now))

function begin(google = true) {
  return updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
    key: google ? key : undefined, zone, startedAt: start, setup, events: [], policy: 'race-aware', training: trainingBasis(setup, [], start),
  } })
}

function checkIn(workspace: Workspace, taskResults?: Record<string, TaskResult>) {
  const long = workspace.current.plan.workouts.find((workout) => workout.type === 'long' && workout.status === 'planned')!
  const after = long.start! + long.durationMin * MIN
  const current = workspace.current.scenario.source === 'google' ? sync(workspace, after) : personal(workspace, after)
  return updateWorkspace(current, { type: 'check-in', workoutId: long.id, input: taskResults
    ? { outcome: 'completed', actualMin: long.durationMin, effort: 5, taskResults }
    : { outcome: 'skipped', reason: 'schedule' } })
}

function confirm(workspace: Workspace, offer = workspace.current.pending!) {
  return updateWorkspace(workspace, { type: 'confirm-proposal', scenarioId: workspace.current.scenario.id,
    proposalId: offer.id, signature: offer.signature })
}

afterEach(() => localStorage.clear())

describe('race preparation across workspace weeks', () => {
  it('carries a skipped Sunday across multiple blocked weeks and a reload without duplicate tasks or writes', () => {
    const skipped = checkIn(begin())
    expect(preparationMiss(skipped)).toMatchObject({ dayId: '2026-12-13', reason: 'skipped', zone })
    const unavailable = block('travel', at('2026-12-14', 0), at('2027-01-04', 0))
    const week = sync(skipped, at('2026-12-14'), [unavailable])
    expect(week.current.pending).toBeNull()
    const jumped = sync(week, at('2026-12-28'), [unavailable])
    expect(jumped.current.tasks.map((task) => task.kind)).toEqual(both)
    expect(statuses(jumped)).toEqual(['open', 'open'])
    expect(jumped.current.plan.workouts).toEqual([])
    expect(sync(jumped, jumped.current.now, [unavailable])).toBe(jumped)
    expect(saveWorkspace(jumped)).toBe(true)
    const reloaded = loadWorkspace()
    expect(reloaded.sessions).toEqual(jumped.sessions)
    expect(statuses(reloaded)).toEqual(['open', 'open'])
    expect(preparationMiss(reloaded)).toMatchObject({ dayId: '2026-12-13', reason: 'skipped' })
    expect(workspaceHistory(reloaded)).toHaveLength(1)
  })

  it('uses the existing local boundary and keeps an unlogged run available for check-in until it rolls over', () => {
    const before = begin(false)
    const last = personal(before, at('2026-12-13', 22 * 60))
    expect(last.current.scenario.id).toBe(before.current.scenario.id)
    expect(statuses(last)).toEqual(['open', 'open'])
    expect(preparationMiss(last)?.reason).toBe('unlogged')
    const after = personal(last, at('2026-12-14', 0))
    expect(after.current.scenario.id).not.toBe(before.current.scenario.id)
    expect(after.current.plan.workouts.some((workout) => workout.type === 'long')).toBe(false)
    expect(after.current.pending?.changes).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'add' })]))
    expect(statuses(after)).toEqual(['open', 'open'])
  })

  it('previews just the unfinished task, blocks tentative or stale approval, and applies the fresh preview only once', () => {
    const checked = checkIn(begin(), { 'starter-late-check': 'done' })
    const windowStart = at('2026-12-20', 6 * 60)
    const windowEnd = at('2026-12-20', 10 * 60)
    const outside = [block('before', at('2026-12-14', 0), windowStart), block('after', windowEnd, at('2026-12-21', 0))]
    const tentative = block('group', windowStart, windowEnd, 'tentative')
    const week = sync(checked, at('2026-12-14'), [...outside, tentative])
    const original = week.current.plan
    expect(statuses(week)).toEqual(['done', 'open'])
    expect(week.current.pending?.questions.map((question) => question.kind)).toContain('tentative-event')
    expect(confirm(week).current.plan).toBe(original)
    const answered = updateWorkspace(week, { type: 'answer', questionId: week.current.pending!.questions[0]!.id, free: true })
    const offer = answered.current.pending!
    const filled = sync(answered, week.current.now + MIN, [...outside, { ...tentative, status: 'busy' }])
    expect(confirm(filled, offer).current).toMatchObject({ plan: original, notice: 'apply-stale' })
    expect(statuses(filled)).toEqual(['done', 'open'])
    const open = sync(filled, filled.current.now + MIN, outside)
    expect(open.current.plan).toBe(original)
    expect(open.current.pending?.questions).toEqual([])
    expect(open.current.tasks.filter((task) => task.result !== 'done').map((task) => task.kind)).toEqual(['fueling-rehearsal'])
    const kept = updateWorkspace(open, { type: 'dismiss' })
    expect(kept.current.plan).toBe(original)
    expect(sync(kept, kept.current.now + MIN, outside).current.pending).toBeNull()
    const accepted = confirm(open)
    expect(accepted.current.plan.version).toBe(original.version + 1)
    expect(accepted.current.plan.workouts).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'long', dayId: '2026-12-20' })]))
    expect(statuses(accepted)).toEqual(['done', 'scheduled'])
    expect(confirm(accepted, open.current.pending!).current.plan).toBe(accepted.current.plan)
    expect(saveWorkspace(accepted)).toBe(true)
    expect(loadWorkspace().current.plan).toEqual(accepted.current.plan)
  })

  it('keeps both tasks through accepted cancellation and shows a move only in the preview until approved', () => {
    const before = begin()
    const long = before.current.plan.workouts.find((workout) => workout.type === 'long')!
    const afterThursday = at('2026-12-11')
    const noSlots = block('busy weekend', at('2026-12-11', 0), at('2026-12-14', 0))
    const conflict = sync(before, afterThursday, [noSlots])
    expect(conflict.current.plan).toBe(before.current.plan)
    expect(conflict.current.pending?.changes).toEqual(expect.arrayContaining([expect.objectContaining({ workoutId: long.id, kind: 'drop' })]))
    const canceled = confirm(conflict)
    expect(statuses(canceled)).toEqual(['open', 'open'])
    expect(preparationMiss(canceled)).toMatchObject({ dayId: '2026-12-13', reason: 'canceled' })
    const sundayOnly = block('sunday', at('2026-12-13', 0), at('2026-12-14', 0))
    const opened = sync(canceled, afterThursday + MIN, [sundayOnly])
    const restore = opened.current.pending?.changes.find((change) => change.workoutId === long.id)
    expect(restore).toMatchObject({ kind: 'restore', after: { status: 'planned' } })
    expect(restore?.after.dayId).not.toBe(long.dayId)
    expect(opened.current.plan).toBe(canceled.current.plan)
    const ready = opened.current.pending!.questions.reduce((plan, question) =>
      updateWorkspace(plan, { type: 'answer', questionId: question.id, free: true }), opened)
    expect(statuses(confirm(ready))).toEqual(['scheduled', 'scheduled'])
    expect(sync(opened, afterThursday, [noSlots])).toBe(opened)
  })

  it.each([
    [{ 'starter-late-check': 'done', 'starter-fueling': 'done' }, ['done', 'done']],
    [{ 'starter-fueling': 'done' }, ['open', 'done']],
    [{}, ['open', 'open']],
  ] as [Record<string, TaskResult>, string[]][])('records only explicit completions %j', (results, expected) => {
    const checked = checkIn(begin(), results)
    expect(statuses(checked)).toEqual(expected)
    expect(checked.current.plan.workouts.find((workout) => workout.type === 'long')?.status).toBe('completed')
    expect(workspaceHistory(checked)[0]?.log.preparation?.tasks).toHaveLength(2)
  })

  it('shows a save confirmation for the current week even when correcting a task changes the current proposal', () => {
    const checked = checkIn(begin(), { 'starter-fueling': 'done' })
    const corrected = updateWorkspace(checked, { type: 'correct-prep-record', scenarioId: checked.current.scenario.id,
      workoutId: 'starter-long', completed: both })
    expect(corrected.current.notice).toBe('task-saved')
    expect(corrected.current.plan).toBe(checked.current.plan)
    expect(statuses(corrected)).toEqual(['done', 'done'])
  })

  it('corrects archived results, keeps workout facts, and isolates new race and account records', () => {
    const checked = checkIn(begin(), { 'starter-late-check': 'done', 'starter-fueling': 'done' })
    const [logged] = workspaceHistory(checked)
    const next = sync(checked, at('2026-12-14'))
    const correction = { type: 'correct-prep-record' as const, scenarioId: logged!.scenarioId, workoutId: logged!.log.workoutId,
      completed: ['fueling-rehearsal' as const] }
    const corrected = updateWorkspace(next, correction)
    expect(corrected.current.plan).toBe(next.current.plan)
    const [updated] = workspaceHistory(corrected)
    expect(updated?.log).toMatchObject({ start: logged?.log.start, effort: 5, taskResults: { 'starter-late-check': 'not-done', 'starter-fueling': 'done' } })
    expect(statuses(corrected)[1]).toBe('done')
    expect(statuses(corrected)[0]).not.toBe('done')
    const edited = updateWorkspace(corrected, { type: 'set-goal', race: { ...corrected.current.race, date: '2027-04-04' } })
    expect(statuses(edited)[1]).toBe('done')
    const changed = updateWorkspace(edited, { type: 'set-goal', race: { ...edited.current.race, id: 'new-race', date: '2027-05-02' } })
    expect(statuses(changed)).not.toContain('done')
    expect(workspaceHistory(changed)).toEqual(workspaceHistory(corrected))
    const other = sync(changed, at('2026-12-14'), [], 'b'.repeat(32))
    expect(updateWorkspace(other, correction)).toBe(other)
    expect(workspaceHistory(other)).toEqual([])
    expect(saveWorkspace(changed)).toBe(true)
    expect(workspaceHistory(loadWorkspace())).toEqual(workspaceHistory(changed))
  })

  it('plans the long run itself while it is too short for an unfinished task, and proposes it once it can carry one', () => {
    const building = { ...setup, recentLongestMin: 55 }
    const long = (workspace: Workspace) => workspace.current.plan.workouts.find((workout) => workout.type === 'long')
    // Runs the week's long run as planned, then opens the next week.
    const nextWeek = (workspace: Workspace) => {
      const run = long(workspace)!
      const ran = updateWorkspace(personal(workspace, run.start! + run.durationMin * MIN),
        { type: 'check-in', workoutId: run.id, input: { outcome: 'completed', actualMin: run.durationMin, effort: 4 } })
      return personal(ran, at(addDays(ran.current.scenario.days.at(-1)!.id, 1), 0))
    }
    const first = updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
      zone, startedAt: start, setup: building, events: [], policy: 'race-aware', training: trainingBasis(building, [], start),
    } })
    expect(long(first)?.durationMin).toBe(60)
    const second = nextWeek(first)
    expect(statuses(second)).toEqual(['open', 'open'])
    expect([long(second)?.durationMin, second.current.pending]).toEqual([65, null])
    const third = nextWeek(second)
    expect([long(third)?.durationMin, third.current.pending]).toEqual([70, null])
    // At 75 minutes the long run can carry the late-run check, so the coach proposes it with that task.
    const fourth = nextWeek(third)
    expect(long(fourth)).toBeUndefined()
    expect(fourth.current.pending?.workouts.find((workout) => workout.type === 'long')?.durationMin).toBe(75)
  })

  it('accepts a training basis as it is written and refuses a step or a race-week run that is never written', () => {
    const training = trainingBasis(setup, [], start)
    const seed = { zone, startedAt: start, setup, events: [], policy: 'race-aware' as const, training }
    const empty = loadWorkspace()
    expect(training.spikeStepMin).toBe(5)
    expect(updateWorkspace(empty, { type: 'start-plan', seed }).current.scenario.source).toBe('personal')
    for (const spikeStepMin of [0, 2.5, 60]) {
      expect(updateWorkspace(empty, { type: 'start-plan', seed: { ...seed, training: { ...training, spikeStepMin } } })).toBe(empty)
    }
    for (const raceWeekEasy of [training.easy + 5, 15, 22.5]) {
      expect(updateWorkspace(empty, { type: 'start-plan', seed: { ...seed, training: { ...training, raceWeekEasy } } })).toBe(empty)
    }
  })

  it('replays version-one confirmed plans and migrates their logged task results before tracking new weeks', () => {
    const started = begin()
    const active = started.current.scenario.id
    const long = started.current.plan.workouts.find((workout) => workout.type === 'long')!
    expect(saveWorkspace(started)).toBe(true)
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_KEY)!)
    delete saved.sessions[active].starter.carryPreparation
    saved.sessions[active].actions = [
      { type: 'sync-calendar', now: long.start! + long.durationMin * MIN },
      { type: 'check-in', workoutId: long.id, input: { outcome: 'completed', actualMin: long.durationMin, effort: 5,
        taskResults: { 'starter-late-check': 'done' } } },
      { type: 'set-task-result', taskId: 'starter-fueling', result: 'done' },
    ]
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(saved))
    const migrated = loadWorkspace()
    expect(migrated.current.plan.version).toBe(1)
    expect(migrated.current.plan.workouts.find((workout) => workout.id === long.id)?.start).toBe(long.start)
    expect(statuses(migrated)).toEqual(['done', 'done'])
    expect(sync(migrated, at('2026-12-14')).current.tasks.map((task) => task.result)).toEqual(['done', 'done'])
  })

  it('keeps a signed legacy approval when preparation tracking is added to an existing journal', () => {
    const seed = { key, zone, startedAt: start, setup, events: [], policy: 'race-aware' as const, training: trainingBasis(setup, [], start) }
    const scenario = starterScenario(seed)
    const events = [block('weekend', at('2026-12-12', 0), at('2026-12-14', 0))]
    const update = { type: 'sync-calendar' as const, now: at('2026-12-11'), events }
    const pending = reduce(initState(scenario), update)
    const answers = pending.pending!.questions.map((question): Action => ({ type: 'answer', questionId: question.id, free: true }))
    const ready = answers.reduce(reduce, pending)
    const apply = { type: 'apply' as const, proposalId: ready.pending!.id, signature: ready.pending!.signature, scenarioId: scenario.id }
    const approved = reduce(ready, apply).plan
    expect(approved.version).toBe(1)
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
      version: 1, scenarioId: 'earlier-meeting', bufferMin: 15, calendarMode: true, liveId: scenario.id,
      sessions: { [scenario.id]: { startBufferMin: 15, starter: seed, actions: [update, ...answers, apply] } },
    }))
    expect(loadWorkspace().current.plan).toEqual(approved)
  })
})
