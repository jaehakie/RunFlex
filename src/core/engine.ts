import { isRaceGoal, makeWorkoutLog } from './checkIn'
import { findConflicts, planChanges, questionsForPlan, sameWorkout, type Conflict, type Draft, type Question, type Reason } from './planner'
import { validatePlan, type Violation } from './rules'
import { todayIndex } from './slots'
import { MIN, zonedToInstant, type Instant } from './time'
import { travelPlacement } from './travel'
import type {
  Answers,
  CalendarEvent,
  CheckInInput,
  LocalizedText,
  PlanContext,
  PlanDay,
  PrepTask,
  Profile,
  RaceGoal,
  Settings,
  TaskResult,
  Workout,
  WorkoutLog,
} from './types'
import { isHard, workoutBlock } from './workouts'

export type EventOp =
  | { op: 'add'; event: CalendarEvent }
  | { op: 'move'; id: string; start: Instant; end: Instant }
  | { op: 'remove'; id: string }
  | { op: 'set-status'; id: string; status: CalendarEvent['status'] }

/** One calendar change the simulation can play. */
export interface ScenarioStep {
  id: string
  title: LocalizedText
  ops: EventOp[]
  /** The clock moves to this time before the change arrives. */
  now?: Instant
}

export interface Scenario {
  id: string
  source?: 'google'
  title: LocalizedText
  summary: LocalizedText
  now: Instant
  days: PlanDay[]
  profile: Profile
  events: CalendarEvent[]
  workouts: Workout[]
  tasks: PrepTask[]
  /** Sample workouts which came due before the scenario clock and still need a result. */
  awaitingCheckIn?: string[]
  steps: ScenarioStep[]
}

export type ChangeKind = 'move' | 'resize' | 'move-resize' | 'convert' | 'drop' | 'restore' | 'add'

export interface Change {
  workoutId: string
  kind: ChangeKind
  before: Workout | null
  after: Workout
  reason: Reason
}

export interface Proposal {
  id: string
  /** Identifies the content, so a recalculation that lands on the same plan keeps the proposal. */
  signature: string
  /** The automatic proposal this preview was based on, before any runner edits. */
  sourceSignature: string | null
  workouts: Workout[]
  reasons: Record<string, Reason>
  questions: Question[]
  changes: Change[]
  violations: Violation[]
  edited: boolean
}

export type Notice =
  | 'new-proposal'
  | 'proposal-replaced'
  | 'proposal-unchanged'
  | 'proposal-updated'
  | 'proposal-withdrawn'
  | 'plan-still-valid'
  | 'still-dismissed'
  | 'applied'
  | 'dismissed'
  | 'checkin-saved'
  | 'checkin-recovery'
  | 'checkin-keep'
  | 'task-saved'
  | 'goal-saved'

export interface AppState {
  scenario: Scenario
  /** Number of scenario steps played so far. */
  stepIndex: number
  now: Instant
  events: CalendarEvent[]
  settings: Settings
  race: RaceGoal
  answers: Answers
  /** Applying changes future training. Check-in records the result of the completed or skipped session. */
  plan: { workouts: Workout[]; version: number }
  tasks: PrepTask[]
  history: WorkoutLog[]
  pending: Proposal | null
  /** Signature of the proposal the runner dismissed, so the same one is not raised again. */
  dismissed: string | null
  /** Accepted runs that a busy event overlaps. Non-empty after a dismissal. */
  conflicts: Conflict[]
  notice: Notice | null
  seq: number
}

export type Action =
  | { type: 'play-step' }
  | { type: 'advance-day' }
  | { type: 'sync-calendar'; now: Instant; events?: CalendarEvent[] }
  | { type: 'reset' }
  | { type: 'apply'; proposalId?: string; scenarioId?: string; signature?: string }
  | { type: 'dismiss' }
  | { type: 'review' }
  | { type: 'answer'; questionId: string; free: boolean }
  | { type: 'edit'; workoutId: string; startMin?: number; durationMin?: number }
  | { type: 'rest-today'; workoutId?: string }
  | { type: 'travel-reschedule'; workoutId: string; zone: string }
  | { type: 'set-buffer'; bufferMin: number }
  | { type: 'check-in'; workoutId: string; input: CheckInInput }
  | { type: 'set-task-result'; taskId: string; result: TaskResult }
  | { type: 'set-goal'; race: RaceGoal }

export const DEFAULT_SETTINGS: Settings = { bufferMin: 15 }

export function contextOf(s: Pick<AppState, 'now' | 'scenario' | 'events' | 'settings' | 'answers'>): PlanContext {
  return {
    now: s.now,
    days: s.scenario.days,
    events: s.events,
    profile: s.scenario.profile,
    settings: s.settings,
    answers: s.answers,
  }
}

/** Earlier workouts in the sample are seeded as completed. Advancing the clock leaves new runs open for check-in. */
function completePast(workouts: Workout[], now: Instant, awaitingCheckIn: string[] = []): Workout[] {
  return workouts.map((w) =>
    w.status === 'planned' && !awaitingCheckIn.includes(w.id) && w.start !== null && w.start + w.durationMin * MIN <= now
      ? { ...w, status: 'completed' }
      : { ...w },
  )
}

export function initState(scenario: Scenario, settings: Settings = DEFAULT_SETTINGS, race: RaceGoal = scenario.profile.race): AppState {
  const base: AppState = {
    scenario,
    stepIndex: 0,
    now: scenario.now,
    events: scenario.events.map((e) => ({ ...e })),
    settings,
    race,
    answers: { events: {}, ranges: [] },
    plan: { workouts: completePast(scenario.workouts, scenario.now, scenario.awaitingCheckIn), version: 0 },
    tasks: scenario.tasks,
    history: [],
    pending: null,
    dismissed: null,
    conflicts: [],
    notice: null,
    seq: 0,
  }
  const evaluated = evaluate(base)
  return { ...evaluated, notice: evaluated.pending ? 'new-proposal' : null }
}

function signatureOf(workouts: Workout[], questions: Question[]): string {
  const plan = workouts.map((w) => [w.id, w.type, w.durationMin, w.dayId, w.start, w.status].join('|'))
  return JSON.stringify([plan, questions])
}

function kindOf(before: Workout | null, after: Workout): ChangeKind {
  if (!before) return 'add'
  if (after.status === 'dropped') return 'drop'
  if (before.status === 'dropped') return 'restore'
  if (before.type !== after.type) return 'convert'
  const moved = before.start !== after.start
  const resized = before.durationMin !== after.durationMin
  if (moved && resized) return 'move-resize'
  return moved ? 'move' : 'resize'
}

function changesOf(base: Workout[], workouts: Workout[], reasons: Record<string, Reason>): Change[] {
  const changes: Change[] = []
  for (const after of workouts) {
    const before = base.find((w) => w.id === after.id) ?? null
    if (before && sameWorkout(before, after)) continue
    if (!before && after.status === 'dropped') continue
    changes.push({
      workoutId: after.id,
      kind: kindOf(before, after),
      before,
      after,
      reason: reasons[after.id] ?? { code: 'conflict' },
    })
  }
  const when = (c: Change) => c.after.start ?? c.before?.start ?? Number.MAX_SAFE_INTEGER
  return changes.sort((a, b) => when(a) - when(b))
}

function buildProposal(
  s: AppState,
  workouts: Workout[],
  reasons: Record<string, Reason>,
  questions: Question[],
  edited: boolean,
  sourceSignature: string | null = null,
): Proposal {
  const ctx = contextOf(s)
  const signature = signatureOf(workouts, questions)
  return {
    id: `p${s.seq + 1}`,
    signature,
    sourceSignature: edited ? sourceSignature : signature,
    workouts,
    reasons,
    questions,
    changes: changesOf(s.plan.workouts, workouts, reasons),
    violations: validatePlan(ctx, workouts, s.plan.workouts, edited ? 'edit' : 'engine'),
    edited,
  }
}

function draftFor(s: AppState, ctx = contextOf(s)): Draft | null {
  const logs = new Map(s.history.map((entry) => [entry.recoveryTargetId, entry]))
  const finalWorkoutIds = new Set(s.history.map((entry) => entry.workoutId))
  const reasons: Record<string, Reason> = {}
  const adjusted = s.plan.workouts.map((w): Workout => {
    const log = logs.get(w.id)
    if (!log || w.status !== 'planned' || !isHard(w.type) || (workoutBlock(w, s.settings)?.start ?? -Infinity) < s.now) return w
    const durationMin = Math.min(w.durationMin, 30, ctx.profile.typicalEasyMin)
    reasons[w.id] = log.outcome === 'skipped' ? { code: 'fatigue' } : { code: 'high-effort', effort: log.effort }
    return { ...w, type: 'recovery', durationMin, plannedType: 'recovery', plannedDurationMin: durationMin }
  })
  // Logged sessions remain historical. Calendar drops of unlogged long runs can still be restored.
  const tasks = s.tasks.filter((task) => !finalWorkoutIds.has(task.workoutId))
  const calendar = planChanges(ctx, adjusted, tasks)
  if (Object.keys(reasons).length === 0) return calendar
  const workouts = calendar?.workouts ?? adjusted
  return { workouts, reasons: { ...calendar?.reasons, ...reasons }, questions: questionsForPlan(ctx, workouts, s.plan.workouts) }
}

/** Rechecks the accepted plan against the current calendar and logged effort. */
function evaluate(s: AppState): AppState {
  const ctx = contextOf(s)
  const conflicts = findConflicts(ctx, s.plan.workouts)
  const draft = draftFor(s, ctx)
  const signature = draft ? signatureOf(draft.workouts, draft.questions) : null

  if (s.pending?.edited && s.pending.sourceSignature === signature) {
    const pending = refreshProposal(s, s.pending, signature)
    if (!pending.violations.some((v) => v.severity === 'block')) {
      return { ...s, conflicts, pending, notice: pending.signature === s.pending.signature ? 'proposal-unchanged' : 'proposal-updated' }
    }
  }

  if (!draft) {
    const notice: Notice = s.pending ? 'proposal-withdrawn' : 'plan-still-valid'
    return { ...s, conflicts, pending: null, dismissed: null, notice }
  }

  if (s.dismissed === signature) return { ...s, conflicts, pending: null, notice: 'still-dismissed' }
  const proposal = buildProposal(s, draft.workouts, draft.reasons, draft.questions, false)
  if (s.pending && s.pending.signature === signature) {
    return { ...s, conflicts, pending: { ...proposal, id: s.pending.id }, notice: 'proposal-unchanged' }
  }
  return {
    ...s,
    conflicts,
    pending: proposal,
    dismissed: null,
    seq: s.seq + 1,
    notice: s.pending ? 'proposal-replaced' : 'new-proposal',
  }
}

function applyOps(events: CalendarEvent[], ops: EventOp[]): CalendarEvent[] {
  let next = events.map((e) => ({ ...e }))
  for (const op of ops) {
    if (op.op === 'add') {
      const index = next.findIndex((e) => e.id === op.event.id)
      if (index < 0) next.push({ ...op.event })
      else next[index] = { ...op.event }
    } else if (op.op === 'remove') next = next.filter((e) => e.id !== op.id)
    else if (op.op === 'move') next = next.map((e) => (e.id === op.id ? { ...e, start: op.start, end: op.end } : e))
    else next = next.map((e) => (e.id === op.id ? { ...e, status: op.status } : e))
  }
  return next
}

/** Answers about an event no longer hold once the event itself changes. */
function forgetAnswers(answers: Answers, before: CalendarEvent[], after: CalendarEvent[]): Answers {
  const events = Object.fromEntries(Object.entries(answers.events).filter(([id]) => {
    const old = before.find((e) => e.id === id)
    const next = after.find((e) => e.id === id)
    return old && next && old.start === next.start && old.end === next.end && old.status === next.status
  }))
  return { events, ranges: answers.ranges }
}

function refreshProposal(s: AppState, p: Proposal, sourceSignature = p.sourceSignature): Proposal {
  const questions = questionsForPlan(contextOf(s), p.workouts, s.plan.workouts)
  return { ...buildProposal(s, p.workouts, p.reasons, questions, p.edited, sourceSignature), id: p.id }
}

function editProposal(s: AppState, p: Proposal, update: (w: Workout) => Workout, reason: Reason, workoutIds: string[]): AppState {
  const workouts = p.workouts.map((w) => (workoutIds.includes(w.id) ? update({ ...w }) : w))
  const reasons = { ...p.reasons }
  for (const id of workoutIds) reasons[id] = reason
  return { ...s, pending: refreshProposal(s, { ...p, workouts, reasons, edited: true }), notice: 'proposal-updated' }
}

function recordCheckIn(s: AppState, workoutId: string, input: CheckInInput): AppState {
  const workout = s.plan.workouts.find((w) => w.id === workoutId)
  if (!workout || s.history.some((entry) => entry.workoutId === workoutId)) return s
  const log = makeWorkoutLog(contextOf(s), workout, s.plan.workouts, s.tasks, input)
  if (!log) return s

  const result: Workout = log.outcome === 'skipped'
    ? { ...workout, dayId: null, start: null, status: 'dropped' }
    : { ...workout, durationMin: log.actualMin, status: 'completed' }
  const workouts = s.plan.workouts.map((w) => w.id === workoutId ? result : w)
  const taskResults = log.outcome === 'skipped' ? undefined : log.taskResults
  const tasks = taskResults
    ? s.tasks.map((task) => taskResults[task.id] ? { ...task, result: taskResults[task.id] } : task)
    : s.tasks
  const next = evaluate({ ...s, plan: { workouts, version: s.plan.version + 1 }, tasks, history: [...s.history, log] })
  const recovery = log.recoveryTargetId && next.pending?.changes.some((change) => change.workoutId === log.recoveryTargetId)
  const keep = !next.pending && log.outcome === 'skipped' && log.reason === 'assignment' && !isHard(workout.type)
  return { ...next, notice: recovery ? 'checkin-recovery' : keep ? 'checkin-keep' : 'checkin-saved' }
}

export function reduce(s: AppState, action: Action): AppState {
  switch (action.type) {
    case 'play-step': {
      const step = s.scenario.steps[s.stepIndex]
      if (!step) return s
      const events = applyOps(s.events, step.ops)
      const next: AppState = {
        ...s,
        stepIndex: s.stepIndex + 1,
        now: Math.max(s.now, step.now ?? s.now),
        events,
        answers: forgetAnswers(s.answers, s.events, events),
      }
      return evaluate(next)
    }

    case 'advance-day': {
      if (s.scenario.source === 'google') return s
      const next = s.scenario.days[todayIndex(contextOf(s)) + 1]
      return next ? evaluate({ ...s, now: zonedToInstant(next.id, 8 * 60, next.zone) }) : s
    }

    case 'sync-calendar': {
      if (s.scenario.source !== 'google' || action.now < s.now || (action.now === s.now && !action.events)) return s
      const events = action.events ?? s.events
      return evaluate({ ...s, now: action.now, events, answers: action.events ? forgetAnswers(s.answers, s.events, events) : s.answers })
    }

    case 'reset':
      return initState(s.scenario, s.settings, s.race)

    case 'apply': {
      const p = s.pending
      if (!p || (action.proposalId && action.proposalId !== p.id) || (action.scenarioId && action.scenarioId !== s.scenario.id) ||
          (action.signature && action.signature !== p.signature)) return s
      if (p.questions.length > 0 || p.violations.some((v) => v.severity === 'block')) return s
      const plan = { workouts: p.workouts, version: s.plan.version + 1 }
      const conflicts = findConflicts(contextOf(s), plan.workouts)
      return { ...s, plan, conflicts, pending: null, dismissed: null, notice: 'applied' }
    }

    case 'dismiss':
      if (!s.pending) return s
      return { ...s, pending: null, dismissed: s.pending.sourceSignature, notice: 'dismissed' }

    case 'review': {
      const reviewed = evaluate({ ...s, dismissed: null, pending: null })
      return reviewed.pending ? { ...reviewed, notice: 'new-proposal' } : reviewed
    }

    case 'answer': {
      const p = s.pending
      const q = p?.questions.find((x) => x.id === action.questionId)
      if (!p || !q) return s
      const answers: Answers =
        q.kind === 'tentative-event'
          ? { ...s.answers, events: { ...s.answers.events, [q.eventId]: action.free ? 'free' : 'busy' } }
          : { ...s.answers, ranges: [...s.answers.ranges, { interval: q.block, free: action.free }] }
      if (action.free && p.changes.length) {
        const next = { ...s, answers }
        const draft = p.edited ? draftFor(next) : null
        const sourceSignature = draft ? signatureOf(draft.workouts, draft.questions) : null
        return { ...next, pending: refreshProposal(next, p, sourceSignature), notice: 'proposal-updated' }
      }
      const next = evaluate({ ...s, answers })
      return next.notice === 'proposal-replaced' ? { ...next, notice: 'proposal-updated' } : next
    }

    case 'edit': {
      const p = s.pending
      const target = p?.workouts.find((w) => w.id === action.workoutId)
      if (!p || !target || target.status !== 'planned' || target.start === null || target.start < s.now || target.dayId === null) return s
      const day = s.scenario.days.find((d) => d.id === target.dayId)!
      return editProposal(
        s,
        p,
        (w) => ({
          ...w,
          start: action.startMin === undefined ? w.start : zonedToInstant(day.id, action.startMin, day.zone),
          durationMin: action.durationMin ?? w.durationMin,
        }),
        { code: 'user-edit' },
        [target.id],
      )
    }

    case 'travel-reschedule': {
      if (s.pending) return s
      const slot = travelPlacement(contextOf(s), s.plan.workouts, action.workoutId, action.zone)
      if (!slot) return s
      const draft = draftFor(s)
      const sourceSignature = draft ? signatureOf(draft.workouts, draft.questions) : null
      const p = buildProposal(s, s.plan.workouts, {}, [], true, sourceSignature)
      const next = editProposal(s, p, (w) => ({ ...w, start: slot.start }), { code: 'user-edit' }, [action.workoutId])
      return { ...next, seq: s.seq + 1, notice: 'new-proposal' }
    }

    case 'rest-today': {
      const day = s.scenario.days[todayIndex(contextOf(s))]
      const source = s.pending?.workouts ?? s.plan.workouts
      const ids = source
        .filter((w) => (action.workoutId ? w.id === action.workoutId : w.dayId === day?.id) &&
          w.status === 'planned' && w.start !== null && w.start >= s.now)
        .map((w) => w.id)
      if (ids.length === 0) return s
      const p = s.pending ?? buildProposal(s, s.plan.workouts, {}, [], true, s.dismissed)
      const next = editProposal(s, p, (x) => ({ ...x, status: 'dropped', start: null, dayId: null }), { code: 'rest-chosen' }, ids)
      return s.pending ? next : { ...next, seq: s.seq + 1, notice: 'new-proposal' }
    }

    case 'set-buffer': {
      const bufferMin = Math.max(0, Math.round(action.bufferMin / 5) * 5)
      if (!Number.isFinite(bufferMin) || bufferMin === s.settings.bufferMin) return s
      return evaluate({ ...s, settings: { ...s.settings, bufferMin } })
    }

    case 'check-in':
      return recordCheckIn(s, action.workoutId, action.input)

    case 'set-task-result': {
      const task = s.tasks.find((t) => t.id === action.taskId)
      const carrier = s.plan.workouts.find((w) => w.id === task?.workoutId)
      if (!task || !carrier || carrier.status !== 'completed' || carrier.durationMin < task.minDurationMin) return s
      if (task.result === action.result || (action.result !== 'done' && action.result !== 'not-done')) return s
      const tasks = s.tasks.map((t) => t.id === task.id ? { ...t, result: action.result } : t)
      const history = s.history.map((entry) => entry.workoutId === carrier.id && entry.outcome !== 'skipped'
        ? { ...entry, taskResults: { ...entry.taskResults, [task.id]: action.result } }
        : entry)
      return { ...evaluate({ ...s, tasks, history }), notice: 'task-saved' }
    }

    case 'set-goal':
      return isRaceGoal(action.race) ? { ...s, race: action.race, notice: 'goal-saved' } : s
  }
}
