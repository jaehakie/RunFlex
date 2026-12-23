import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { contextOf, initState, reduce, type AppState } from '../core/engine'
import { findConflicts, questionsForPlan } from '../core/planner'
import { validatePlan } from '../core/rules'
import { findPlacements } from '../core/slots'
import { taskStatus } from '../core/tasks'
import { MIN, zonedToInstant } from '../core/time'
import type { CalendarEvent, PrepTaskKind, Workout } from '../core/types'
import { scenarios } from '../data/scenarios'
import { defaultSetup, trainingBasis } from '../data/trainingSetup'
import { loadWorkspace, saveWorkspace, updateWorkspace, type Workspace } from '../ui/state/workspace'
import { askAssistant, type Suggestion } from './assistant'

function samples() {
  const cases = []
  for (const id of ['earlier-meeting', 'exam-week', 'travel-weekend', 'workout-feedback']) {
    let state = initState(scenarios.find((s) => s.id === id)!)
    if (id === 'workout-feedback') {
      const next = reduce(state, { type: 'check-in', workoutId: 'wed-easy', input: { outcome: 'completed', actualMin: 40, effort: 9 } })
      const approvalSafe = next.history.length === state.history.length + 1 &&
        next.plan.workouts.every((w, i) => w.id === 'wed-easy' || w === state.plan.workouts[i])
      cases.push({ label: 'hard-workout', next, changed: true, approvalSafe })
      continue
    }
    for (const step of state.scenario.steps) {
      const next = reduce(state, { type: 'play-step' })
      cases.push({ label: step.id, next, changed: next.notice !== 'proposal-unchanged' && next.pending !== null,
        approvalSafe: next.plan === state.plan })
      state = id === 'travel-weekend' && step.id === 'field-trip' ? reduce(next, { type: 'apply' }) : next
    }
  }
  return cases
}

/** The reference reads the same calendar on request and looks for a slot on the original day. */
function calendarReference(s: AppState): Suggestion {
  const ctx = contextOf(s)
  const workouts = [...s.plan.workouts]
  const changes = findConflicts(ctx, workouts).map((conflict) => {
    const index = workouts.findIndex((w) => w.id === conflict.workoutId)
    const w = workouts[index]!
    const day = ctx.days.find((d) => d.id === w.dayId)!
    const slot = findPlacements(ctx, day, workouts, w.durationMin, { ignoreIds: [w.id], targetMin: w.usualStartMin })[0]
    workouts[index] = { ...w, dayId: slot?.dayId ?? null, start: slot?.start ?? null, status: slot ? 'planned' : 'dropped' }
    return { id: w.id, day: slot?.dayId ?? null, start: slot?.start ?? null, minutes: w.durationMin, type: w.type }
  })
  return { changes, openTasks: [], askAbout: questionsForPlan(ctx, workouts, s.plan.workouts).map(questionKey) }
}

const questionKey = (q: ReturnType<typeof questionsForPlan>[number]) => q.kind === 'tentative-event' ? q.eventId : q.workoutId

function assess(s: AppState, workouts: Workout[], openTasks: string[], asks: string[]) {
  const ctx = contextOf(s)
  const violations = validatePlan(ctx, workouts, s.plan.workouts, 'engine')
  const required = new Set(questionsForPlan(ctx, workouts, s.plan.workouts).map(questionKey))
  const open = s.tasks.filter((task) => taskStatus(task, workouts) === 'open')
  return {
    violations: violations.length,
    missedConfirmations: [...required].filter((id) => !asks.includes(id)).length,
    hiddenTasks: open.filter((task) => !openTasks.includes(task.id)).length,
    missedRecovery: s.notice === 'checkin-recovery' && s.pending!.changes.some((change) =>
      workouts.find((w) => w.id === change.workoutId)?.type === change.before?.type) ? 1 : 0,
    missedRestoration: s.pending?.changes.some((change) => change.reason.code === 'opportunity' &&
      workouts.find((w) => w.id === change.workoutId)?.status === 'dropped') ? 1 : 0,
    questions: new Set(asks).size,
  }
}

function suggestedWorkouts(state: AppState, suggestion: Suggestion) {
  const invalid = new Set<string>()
  const known = new Set(state.plan.workouts.map((w) => w.id))
  for (const c of suggestion.changes) {
    if (!known.has(c.id) || (c.day === null) !== (c.start === null) ||
        (c.day !== null && !state.scenario.days.some((d) => d.id === c.day)) || c.minutes <= 0 ||
        suggestion.changes.filter((x) => x.id === c.id).length > 1) invalid.add(c.id)
  }
  const workouts: Workout[] = state.plan.workouts.map((w) => {
    const change = suggestion.changes.find((c) => c.id === w.id && !invalid.has(c.id))
    return change ? { ...w, dayId: change.day, start: change.start, durationMin: change.minutes, type: change.type,
      status: change.start === null ? 'dropped' : w.status === 'completed' ? 'completed' : 'planned' } : w
  })
  return { workouts, corrections: invalid.size }
}

function assessAssistant(state: AppState, suggestion: Suggestion) {
  const { workouts, corrections } = suggestedWorkouts(state, suggestion)
  return { ...assess(state, workouts, suggestion.openTasks, suggestion.askAbout), corrections }
}

const fixture = samples()
const env = loadEnv('test', '.', ['RUNFLEX_COMPARE_ASSISTANT', 'OPENAI_'])
const metrics = { violations: 0, missedConfirmations: 0, hiddenTasks: 0, missedRecovery: 0, missedRestoration: 0, questions: 0, corrections: 0 }
function sum(rows: (typeof metrics)[]) {
  return rows.reduce((total, row) => {
    for (const k of Object.keys(metrics) as (keyof typeof metrics)[]) total[k] += row[k]
    return total
  }, { ...metrics })
}

const zone = 'Asia/Seoul'
const calendarKey = 'a'.repeat(32)
const at = (day: string, minute = 5 * 60) => zonedToInstant(day, minute, zone)
const calendarEvent = (id: string, start: number, end: number, status: CalendarEvent['status'] = 'busy'): CalendarEvent =>
  ({ id, start, end, status, title: { ko: id, en: id } })
const sync = (workspace: Workspace, now: number, events: CalendarEvent[]) =>
  updateWorkspace(workspace, { type: 'calendar-snapshot', key: calendarKey, zone, now, events, enter: true })
const carry = ['late-run-check', 'fueling-rehearsal'] satisfies PrepTaskKind[]

function confirm(workspace: Workspace) {
  const { pending, scenario } = workspace.current
  expect(pending).not.toBeNull()
  return updateWorkspace(workspace, { type: 'confirm-proposal', scenarioId: scenario.id,
    proposalId: pending!.id, signature: pending!.signature })
}

function openTasks(state: AppState, workouts: Workout[]): string[] {
  return state.tasks.filter((task) => taskStatus(task, workouts, state.now) === 'open').map((task) => task.id)
}

function multiweekMetrics(state: AppState, workouts: Workout[], shown: string[], asks: string[], requiredKinds: readonly PrepTaskKind[]) {
  const ctx = contextOf(state)
  const visible = shown.map((id) => state.tasks.find((task) => task.id === id)?.kind)
  return {
    calendarOverlaps: findConflicts(ctx, workouts).length,
    missingPreparation: requiredKinds.filter((kind) => !visible.includes(kind)).length,
    duplicatePreparation: visible.length - new Set(visible).size,
    missedConfirmations: questionsForPlan(ctx, workouts, state.plan.workouts).filter((q) => !asks.includes(questionKey(q))).length,
    questions: new Set(asks).size,
  }
}

/** Count the workouts a runner must change to reach the same scripted outcome. */
function manualAdjustments(expected: Workout[], suggested: Workout[]) {
  return expected.filter((workout) => {
    if (workout.status !== 'planned') return false
    const candidate = suggested.find((w) => w.id === workout.id)
    return candidate?.status !== workout.status || candidate.start !== workout.start ||
      candidate.durationMin !== workout.durationMin || candidate.type !== workout.type
  }).length
}

describe('coaching comparison on the published calendar fixtures', () => {
  it('checks triggers, approval, calendar and training rules, and persistent tasks', () => {
    const runflex = fixture.map(({ next, approvalSafe }) => {
      expect(approvalSafe).toBe(true)
      const workouts = next.pending?.workouts ?? next.plan.workouts
      const open = next.tasks.filter((task) => taskStatus(task, workouts) === 'open').map((task) => task.id)
      return { ...assess(next, workouts, open, (next.pending?.questions ?? []).map(questionKey)), corrections: 0 }
    })
    const reference = fixture.map(({ next }) => assessAssistant(next, calendarReference(next)))
    const notices = fixture.filter((row) => row.changed).length
    expect(notices).toBe(8)
    expect(sum(runflex)).toEqual({ ...metrics, questions: 4 })
    console.table([
      { coach: 'RunFlex', proactive: notices, calendarPrompts: 0, ...sum(runflex) },
      { coach: 'On-demand calendar reference', proactive: 0, calendarPrompts: fixture.length - 1, ...sum(reference) },
    ])
  })

  it('replays a three-week fixture with approval, journal restore, and planned user adjustments', () => {
    const calendar = new Map<string, string>()
    const storage = { getItem: (item: string) => calendar.get(item) ?? null, setItem: (item: string, value: string) => { calendar.set(item, value) } }
    const start = at('2026-12-07')
    const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-03-21', recentLongestMin: 95, usualEasyMin: 30 }
    const initial = updateWorkspace(loadWorkspace(storage), { type: 'start-plan', seed: {
      key: calendarKey, zone, startedAt: start, setup, events: [], policy: 'race-aware', training: trainingBasis(setup, [], start),
    } })
    const meeting = calendarEvent('meeting', at('2026-12-08', 400), at('2026-12-08', 22 * 60))
    const disrupted = sync(initial, at('2026-12-08', 360), [meeting])
    expect(disrupted.current.plan).toBe(initial.current.plan)
    const shortened = disrupted.current.pending!.workouts.find((w) => w.dayId === '2026-12-08')!
    expect(shortened).toMatchObject({ type: 'easy', durationMin: 25 })
    const acceptedWeekOne = confirm(disrupted)
    const long = acceptedWeekOne.current.plan.workouts.find((w) => w.type === 'long' && w.status === 'planned')!
    const elapsed = sync(acceptedWeekOne, long.start! + long.durationMin * MIN, [meeting])
    const missed = updateWorkspace(elapsed, { type: 'check-in', workoutId: long.id, input: { outcome: 'skipped', reason: 'schedule' } })
    const unavailable = calendarEvent('travel', at('2026-12-14', 0), at('2026-12-21', 0))
    const blocked = sync(missed, at('2026-12-14'), [unavailable])
    expect(blocked.current.pending).toBeNull()
    expect(saveWorkspace(blocked, storage)).toBe(true)
    const reloaded = loadWorkspace(storage)
    expect(reloaded.current.tasks).toEqual(blocked.current.tasks)

    const windowStart = at('2026-12-27', 6 * 60)
    const windowEnd = at('2026-12-27', 10 * 60)
    const schedule = [calendarEvent('before', at('2026-12-21', 0), windowStart),
      calendarEvent('after', windowEnd, at('2026-12-28', 0)), calendarEvent('group', windowStart, windowEnd, 'tentative')]
    const reopened = sync(reloaded, at('2026-12-21'), schedule)
    const candidate = reopened.current.pending!.workouts.find((w) => w.type === 'long' && w.status === 'planned')!
    expect(candidate.durationMin).toBe(95)
    expect(confirm(reopened).current.plan).toBe(reopened.current.plan)
    const edited = updateWorkspace(reopened, { type: 'edit', workoutId: candidate.id, durationMin: 90 })
    expect(edited.current.plan).toBe(reopened.current.plan)
    expect(edited.current.pending?.questions.map(questionKey)).toEqual(['group'])
    const answered = updateWorkspace(edited, { type: 'answer', questionId: edited.current.pending!.questions[0]!.id, free: true })
    const accepted = confirm(answered)
    expect(accepted.current.plan.workouts.find((w) => w.id === candidate.id)?.durationMin).toBe(90)
    expect(accepted.current.tasks.map((task) => taskStatus(task, accepted.current.plan.workouts))).toEqual(['scheduled', 'scheduled'])
    for (const { current } of [disrupted, blocked, reloaded, reopened, accepted]) {
      expect(current.tasks.map((task) => task.kind).sort()).toEqual([...carry].sort())
    }

    const snapshots = [
      { workspace: disrupted, expected: acceptedWeekOne, open: [] },
      { workspace: reloaded, expected: reloaded, open: carry },
      { workspace: reopened, expected: accepted, open: [] },
    ]
    const report = (reference: boolean) => snapshots.reduce((total, { workspace, expected, open }) => {
      const { current: state } = workspace
      const onDemand = reference ? calendarReference(state) : undefined
      const preview = onDemand ? suggestedWorkouts(state, onDemand).workouts : state.pending?.workouts ?? state.plan.workouts
      const shown = onDemand?.openTasks ?? openTasks(state, preview)
      const asks = onDemand?.askAbout ?? state.pending?.questions.map(questionKey) ?? []
      const required = new Set(open)
      // If the reference leaves a run unplaced, its associated tasks also need to remain visible.
      if (onDemand) {
        for (const task of state.tasks) if (taskStatus(task, preview, state.now) === 'open') required.add(task.kind)
      }
      const row = multiweekMetrics(state, preview, shown, asks, [...required])
      return { calendarOverlaps: total.calendarOverlaps + row.calendarOverlaps, missingPreparation: total.missingPreparation + row.missingPreparation,
        duplicatePreparation: total.duplicatePreparation + row.duplicatePreparation, missedConfirmations: total.missedConfirmations + row.missedConfirmations,
        questions: total.questions + row.questions, manualAdjustments: total.manualAdjustments + manualAdjustments(expected.current.plan.workouts, preview) }
    }, { calendarOverlaps: 0, missingPreparation: 0, duplicatePreparation: 0, missedConfirmations: 0, questions: 0, manualAdjustments: 0 })
    const runflex = report(false)
    expect(runflex).toEqual({ calendarOverlaps: 0, missingPreparation: 0, duplicatePreparation: 0, missedConfirmations: 0, questions: 1, manualAdjustments: 1 })
    const baseline = report(true)
    expect(baseline).toEqual({ calendarOverlaps: 0, missingPreparation: 4, duplicatePreparation: 0, missedConfirmations: 0, questions: 0, manualAdjustments: 2 })
    console.table([{ coach: 'RunFlex', ...runflex }, { coach: 'On-demand calendar reference', ...baseline }])
  })

  it.skipIf(env.RUNFLEX_COMPARE_ASSISTANT !== '1')('measures a configured general-purpose assistant on the same calendar', async () => {
    const key = env.OPENAI_API_KEY
    if (!key) throw new Error('OPENAI_API_KEY is required for the optional model comparison')
    const model = env.OPENAI_MODEL || 'gpt-5.4-mini'
    const rows = []
    for (const { next, label } of fixture) rows.push({ label, ...assessAssistant(next, await askAssistant(next, key, model)) })
    console.table(rows)
    console.table([{ coach: model, proactive: 0, calendarPrompts: fixture.length - 1, ...sum(rows) }])
  }, 15 * 60_000)
})
