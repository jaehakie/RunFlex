import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { contextOf, initState, reduce, type AppState } from '../core/engine'
import { findConflicts, questionsForPlan } from '../core/planner'
import { validatePlan } from '../core/rules'
import { findPlacements } from '../core/slots'
import { taskStatus } from '../core/tasks'
import type { Workout } from '../core/types'
import { scenarios } from '../data/scenarios'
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

function assessAssistant(state: AppState, suggestion: Suggestion) {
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
  return { ...assess(state, workouts, suggestion.openTasks, suggestion.askAbout), corrections: invalid.size }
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
