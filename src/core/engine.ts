import { isAvailability } from './availability'
import { isRaceGoal, makeWorkoutLog, needsRecovery, plannedWorkout, RECOVERY_LOOKAHEAD } from './checkIn'
import { findConflicts, planChanges, questionsForPlan, sameWorkout, type Conflict, type Draft, type Question, type Reason } from './planner'
import { MIN_LONG_MIN, validatePlan, type Violation } from './rules'
import { quickWorkout, runnerContext, withinRunnerIntent, type QuickChoice, type RunnerIntent } from './runnerProposal'
import { todayIndex } from './slots'
import { preparationTasks, raceKey, taskStatus } from './tasks'
import { addDays, MIN, minutesOfDay, overlaps, zonedToInstant, type Instant, type Interval } from './time'
import { travelPlacement } from './travel'
import type {
  Answers,
  Availability,
  CalendarEvent,
  CheckInInput,
  LocalizedText,
  PlanContext,
  PlanDay,
  PrepMiss,
  PrepTask,
  PrepTaskKind,
  Profile,
  RaceGoal,
  Settings,
  TaskResult,
  TaskStatus,
  TrainingBasis,
  Workout,
  WorkoutLog,
  WorkoutType,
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
  source?: 'google' | 'personal'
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
  prepLongTarget?: number
  trainingBasis?: TrainingBasis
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
  editTarget?: string
  intent?: RunnerIntent
}

export interface PlanDecision {
  id: string
  at: Instant
  outcome: 'applied' | 'dismissed'
  changes: Change[]
  preparation: { kind: PrepTaskKind; before: TaskStatus; after: TaskStatus }[]
  restores?: string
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
  | 'apply-stale'
  | 'availability-saved'
  | 'buffer-saved'

export interface AppState {
  scenario: Scenario
  /** Number of scenario steps played so far. */
  stepIndex: number
  now: Instant
  events: CalendarEvent[]
  settings: Settings
  availability?: Availability
  trainingRevision?: { basis: TrainingBasis; longTarget: number }
  race: RaceGoal
  answers: Answers
  /** Applying changes future training. Check-in records the result of the completed or skipped session. */
  plan: { workouts: Workout[]; version: number }
  tasks: PrepTask[]
  preparation?: { raceId: string; done: PrepTaskKind[] }
  preparationMiss?: PrepMiss & { race: RaceGoal }
  history: WorkoutLog[]
  decisions?: PlanDecision[]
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
  | { type: 'dismiss'; at?: number }
  | { type: 'review' }
  | { type: 'answer'; questionId: string; free: boolean }
  | { type: 'edit'; workoutId: string; startMin?: number; durationMin?: number; dayId?: string; workoutType?: WorkoutType }
  | { type: 'open-workout-editor'; workoutId: string }
  | { type: 'rest-today'; workoutId?: string }
  | { type: 'travel-reschedule'; workoutId: string; zone: string }
  | { type: 'set-buffer'; bufferMin: number }
  | { type: 'check-in'; workoutId: string; input: CheckInInput }
  | { type: 'correct-workout'; workoutId: string; input: CheckInInput }
  | { type: 'set-availability'; availability: Availability }
  | { type: 'refresh-training'; basis: TrainingBasis; longTarget: number }
  | { type: 'set-task-result'; taskId: string; result: TaskResult }
  | { type: 'track-preparation'; done: PrepTaskKind[] }
  | { type: 'correct-preparation'; workoutId: string; completed: PrepTaskKind[] }
  | { type: 'set-goal'; race: RaceGoal }
  | { type: 'quick-run'; window: Interval; moveId?: string; choice?: QuickChoice }
  | { type: 'restore-plan'; decisionId: string }

export const DEFAULT_SETTINGS: Settings = { bufferMin: 15 }

export function contextOf(s: Pick<AppState, 'now' | 'scenario' | 'events' | 'settings' | 'answers' | 'race' | 'availability' | 'trainingRevision'>): PlanContext {
  const profile = s.scenario.profile
  // A revised basis replaces the week's own. One saved without the 5-minute step leaves the week the step it was planned with.
  const basis = s.trainingRevision?.basis
  return {
    now: s.now,
    days: s.scenario.days,
    events: s.events,
    profile: profile.raceAwareScheduling ? { ...profile, race: s.race, availability: s.availability ?? profile.availability,
      ...(basis && { longestRunLast30dMin: basis.longest, typicalEasyMin: basis.easy, shortEasyRuns: basis.shortEasyRuns, spikeStepMin: basis.spikeStepMin ?? profile.spikeStepMin }) } : profile,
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

function signatureOf(s: AppState, workouts: Workout[], questions: Question[]): string {
  const plan = workouts.map((w) => [w.id, w.type, w.durationMin, w.dayId, w.start, w.status].join('|'))
  return JSON.stringify(s.preparation ? [plan, questions, s.preparation] : [plan, questions])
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
  intent?: RunnerIntent,
): Proposal {
  const ctx = runnerContext(contextOf(s), intent)
  const signature = signatureOf(s, workouts, questions)
  const changes = changesOf(s.plan.workouts, workouts, reasons)
  const violations = validatePlan(ctx, workouts, s.plan.workouts, edited && !intent ? 'edit' : 'engine')
  if (intent) for (const change of changes) {
    if (!withinRunnerIntent(s, ctx, change.after, intent)) violations.push({ code: 'runner-intent', severity: 'block', workoutId: change.workoutId })
  }
  return {
    id: `p${s.seq + 1}`,
    signature,
    sourceSignature: edited ? sourceSignature : signature,
    workouts,
    reasons,
    questions,
    changes,
    violations,
    edited,
    ...(intent && { intent }),
  }
}

function preparationCarrier(s: AppState): Workout | undefined {
  return s.plan.workouts.find((w) => w.type === 'long' && w.status === 'planned' && w.start !== null &&
    w.start + w.durationMin * MIN > s.now && !s.history.some((log) => log.workoutId === w.id))
    ?? s.plan.workouts.find((w) => w.plannedType === 'long' && w.status === 'dropped' && !s.history.some((log) => log.workoutId === w.id))
}

function preparationWorkoutId(s: AppState): string {
  const ids = new Set(s.plan.workouts.map((w) => w.id))
  let index = 1
  while (ids.has(`prep-long-${index}`)) index++
  return `prep-long-${index}`
}

function projectPreparation(s: AppState): AppState {
  if (!s.preparation) return s
  const workoutId = preparationCarrier(s)?.id ?? preparationWorkoutId(s)
  const tasks = s.race.goal === 'finish' ? preparationTasks.map((task): PrepTask => ({
    ...task, workoutId, tracked: true, result: s.preparation!.done.includes(task.kind) ? 'done' : undefined,
  })) : []
  return { ...s, tasks }
}

function draftFor(s: AppState, ctx = contextOf(s)): Draft | null {
  const logs = new Map(s.history.map((entry) => [entry.recoveryTargetId, entry]))
  const finalWorkoutIds = new Set(s.history.map((entry) => entry.workoutId))
  const reasons: Record<string, Reason> = {}
  const crossWeekRecovery = s.trainingRevision?.basis.evidence?.recovery
  const adjusted = s.plan.workouts.map((w): Workout => {
    const log = logs.get(w.id)
    const block = workoutBlock(w, s.settings)
    if (w.status !== 'planned' || !isHard(w.type) || !block || block.start < s.now) return w
    const recovery = log ? (log.outcome === 'skipped' ? { code: 'fatigue' as const } : { code: 'high-effort' as const, effort: log.effort })
      : crossWeekRecovery && block.start < crossWeekRecovery.until ? (crossWeekRecovery.reason === 'fatigue' ? { code: 'fatigue' as const }
        : { code: 'high-effort' as const, effort: crossWeekRecovery.effort }) : undefined
    if (!recovery) return w
    const durationMin = Math.min(w.durationMin, 30, ctx.profile.typicalEasyMin)
    reasons[w.id] = recovery
    return { ...w, type: 'recovery', durationMin, plannedType: 'recovery', plannedDurationMin: durationMin }
  })
  // Logged sessions remain historical. Calendar drops of unlogged long runs can still be restored.
  const tasks = s.tasks.filter((task) => !finalWorkoutIds.has(task.workoutId))
  const target = s.trainingRevision?.longTarget ?? s.scenario.prepLongTarget ?? 0
  const today = ctx.days[todayIndex(ctx)]?.id
  const recovering = today && s.history.some((log) => needsRecovery(log, log.workoutType) && addDays(log.dayId, RECOVERY_LOOKAHEAD) >= today)
  const unassigned = s.preparation && !recovering && !preparationCarrier(s) && tasks.find((task) => task.result !== 'done' && task.minDurationMin <= target)
  const homeDayId = s.scenario.workouts.find((w) => w.plannedType === 'long')?.homeDayId ?? ctx.days.at(-1)?.id
  const placeholder: Workout | undefined = unassigned && homeDayId ? {
    id: unassigned.workoutId, type: 'long', plannedType: 'long', durationMin: target, plannedDurationMin: target,
    homeDayId, dayId: null, start: null, status: 'dropped', usualStartMin: ctx.profile.preferred.weekend[0]!.startMin + 30,
  } : undefined
  const calendar = planChanges(ctx, placeholder ? [...adjusted, placeholder] : adjusted, tasks, Boolean(s.availability))
  if (placeholder && calendar) calendar.workouts = calendar.workouts.filter((w) => w.id !== placeholder.id || w.status !== 'dropped')
  if (Object.keys(reasons).length === 0) return calendar
  const workouts = calendar?.workouts ?? adjusted
  return { workouts, reasons: { ...calendar?.reasons, ...reasons }, questions: questionsForPlan(ctx, workouts, s.plan.workouts) }
}

export function previewCalendarPlan(state: AppState, event: CalendarEvent): Draft | null {
  return draftFor(state, contextOf({ ...state, events: [...state.events, event] }))
}

/** Rechecks the accepted plan against the current calendar and logged effort. */
function evaluate(s: AppState): AppState {
  s = projectPreparation(s)
  const ctx = contextOf(s)
  const conflicts = findConflicts(ctx, s.plan.workouts)
  if (s.pending?.intent && s.pending.intent.version === s.plan.version) {
    const pending = refreshProposal(s, s.pending)
    return { ...s, conflicts, pending, notice: pending.signature === s.pending.signature ? 'proposal-unchanged' : 'proposal-updated' }
  }
  const draft = draftFor(s, ctx)
  const signature = draft ? signatureOf(s, draft.workouts, draft.questions) : null

  if (s.pending?.edited && !s.pending.intent && s.pending.sourceSignature === signature) {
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
  const earlier = new Map(before.map((event) => [event.id, event]))
  const latest = new Map(after.map((event) => [event.id, event]))
  const unchanged = (old: CalendarEvent | undefined, next: CalendarEvent | undefined) =>
    old && next && old.start === next.start && old.end === next.end && old.status === next.status
  const events = Object.fromEntries(Object.entries(answers.events).filter(([id]) => {
    return unchanged(earlier.get(id), latest.get(id))
  }))
  const changed = [...before.filter((old) => !unchanged(old, latest.get(old.id))),
    ...after.filter((next) => !unchanged(earlier.get(next.id), next))]
  return { events, ranges: answers.ranges.filter(({ interval }) => !changed.some((event) => overlaps(event, interval))) }
}

function refreshProposal(s: AppState, p: Proposal, sourceSignature = p.sourceSignature): Proposal {
  const questions = questionsForPlan(runnerContext(contextOf(s), p.intent), p.workouts, s.plan.workouts)
  return { ...buildProposal(s, p.workouts, p.reasons, questions, p.edited, sourceSignature, p.intent), id: p.id, ...(p.editTarget && { editTarget: p.editTarget }) }
}

function proposedByRunner(state: AppState, workouts: Workout[], intent: RunnerIntent): AppState {
  const reasons = Object.fromEntries(workouts.map((workout): [string, Reason] =>
    [workout.id, { code: intent.kind === 'quick' ? 'quick-time' : 'restore-plan' }]))
  const questions = questionsForPlan(runnerContext(contextOf(state), intent), workouts, state.plan.workouts)
  const pending = buildProposal(state, workouts, reasons, questions, true, null, intent)
  return pending.changes.length ? { ...state, pending, seq: state.seq + 1, notice: 'new-proposal' } : state
}

export function canRestore(state: AppState, decision: PlanDecision): boolean {
  return decision.outcome === 'applied' && decision.changes.length > 0 && decision.changes.every(({ before, after }) => {
    const current = state.plan.workouts.find((workout) => workout.id === after.id)
    return current && sameWorkout(current, after) && current.status !== 'completed' &&
      !state.history.some((log) => log.workoutId === after.id) && [before, after].every((workout) =>
        !workout || workout.status !== 'planned' || (workoutBlock(workout, state.settings)?.start ?? -Infinity) >= state.now)
  })
}

function recordDecision(state: AppState, proposal: Proposal, outcome: PlanDecision['outcome'], at = state.now): PlanDecision[] | undefined {
  if (!proposal.changes.length) return state.decisions
  const projected = projectPreparation({ ...state, plan: { ...state.plan, workouts: proposal.workouts } })
  return [...(state.decisions ?? []), { id: proposal.id, at: proposal.intent?.kind === 'quick' ? Math.max(at, proposal.intent.window.start) : at,
    outcome, changes: proposal.changes, ...(proposal.intent?.kind === 'restore' && { restores: proposal.intent.decisionId }),
    preparation: state.tasks.flatMap((task) => {
      const next = projected.tasks.find((entry) => entry.id === task.id) ?? task
      const before = taskStatus(task, state.plan.workouts, state.now)
      const after = taskStatus(next, proposal.workouts, state.now)
      return before !== after || proposal.changes.some((entry) => entry.workoutId === task.workoutId || entry.workoutId === next.workoutId)
        ? [{ kind: task.kind, before, after }] : []
    }),
  }]
}

function editProposal(s: AppState, p: Proposal, update: (w: Workout) => Workout, reason: Reason, workoutIds: string[]): AppState {
  const workouts = p.workouts.map((w) => (workoutIds.includes(w.id) ? update({ ...w }) : w))
  const reasons = { ...p.reasons }
  for (const id of workoutIds) reasons[id] = reason
  return { ...s, pending: refreshProposal(s, { ...p, workouts, reasons, edited: true }), notice: 'proposal-updated' }
}

export function checkInTasks(s: AppState, workout: Workout): PrepTask[] {
  return s.tasks.filter((task) => task.result !== 'done' && (s.preparation
    ? workout.type === 'long' : task.workoutId === workout.id)).map((task) => task.workoutId === workout.id ? task : { ...task, workoutId: workout.id })
}

function recordCheckIn(s: AppState, workoutId: string, input: CheckInInput): AppState {
  const workout = s.plan.workouts.find((w) => w.id === workoutId)
  if (!workout || s.history.some((entry) => entry.workoutId === workoutId)) return s
  const available = checkInTasks(s, workout)
  const log = makeWorkoutLog(contextOf(s), workout, s.plan.workouts, available, input)
  if (!log) return s
  const assigned = available.filter((task) => task.minDurationMin <= Math.max(log.plannedMin, log.outcome === 'skipped' ? 0 : log.actualMin))
  if (workout.type === 'long' && assigned.length && s.race.goal === 'finish') log.preparation = { race: s.race, tasks: assigned }

  const result: Workout = log.outcome === 'skipped'
    ? { ...workout, dayId: null, start: null, status: 'dropped' }
    : { ...workout, durationMin: log.actualMin, status: 'completed' }
  const workouts = s.plan.workouts.map((w) => w.id === workoutId ? result : w)
  const taskResults = log.outcome === 'skipped' ? undefined : log.taskResults
  const tasks = taskResults
    ? s.tasks.map((task) => taskResults[task.id] ? { ...task, result: taskResults[task.id] } : task)
    : s.tasks
  const preparation = s.preparation && { ...s.preparation, done: preparationTasks.filter((task) =>
    s.preparation!.done.includes(task.kind) || taskResults?.[task.id] === 'done').map((task) => task.kind) }
  const next = evaluate({ ...s, plan: { workouts, version: s.plan.version + 1 }, tasks, preparation, history: [...s.history, log] })
  const recovery = log.recoveryTargetId && next.pending?.changes.some((change) => change.workoutId === log.recoveryTargetId)
  const keep = !next.pending && log.outcome === 'skipped' && log.reason === 'assignment' && !isHard(workout.type)
  return { ...next, notice: recovery ? 'checkin-recovery' : keep ? 'checkin-keep' : 'checkin-saved' }
}

function correctWorkout(s: AppState, workoutId: string, input: CheckInInput): AppState {
  const previous = s.history.find((log) => log.workoutId === workoutId)
  const workout = s.plan.workouts.find((run) => run.id === workoutId)
  if (!previous || !workout) return s
  const original = plannedWorkout(previous)
  const tasks = (previous.preparation?.tasks ?? s.scenario.tasks.filter((task) => task.workoutId === workoutId))
    .map((task) => ({ ...task, result: undefined }))
  const logged = makeWorkoutLog(contextOf(s), original, s.plan.workouts, tasks, input)
  if (!logged) return s
  const record = { ...logged, preparation: previous.preparation, fileImport: previous.fileImport }
  if (JSON.stringify(previous) === JSON.stringify(record)) return s
  const updated: Workout = logged.outcome === 'skipped'
    ? { ...workout, status: 'dropped', dayId: null, start: null, durationMin: logged.plannedMin }
    : { ...workout, status: 'completed', durationMin: logged.actualMin, dayId: logged.dayId, start: logged.start }
  const next = evaluate({ ...s, history: s.history.map((log) => log === previous ? record : log),
    plan: { workouts: s.plan.workouts.map((run) => run === workout ? updated : run), version: s.plan.version + 1 } })
  return { ...next, notice: 'checkin-saved' }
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
      if (s.scenario.source) return s
      const next = s.scenario.days[todayIndex(contextOf(s)) + 1]
      return next ? evaluate({ ...s, now: zonedToInstant(next.id, 8 * 60, next.zone) }) : s
    }

    case 'sync-calendar': {
      if (!s.scenario.source || action.now < s.now || (action.now === s.now && !action.events)) return s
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
      const intent = p.intent
      if (intent && (intent.version !== s.plan.version || !p.changes.length ||
          (intent.kind === 'restore' && !s.decisions?.some((entry) => entry.id === intent.decisionId && canRestore(s, entry))) ||
          refreshProposal(s, p).violations.some((issue) => issue.severity === 'block'))) return s
      if (p.editTarget && p.changes.length === 0 && p.questions.length === 0) return s
      if (s.preparation || p.editTarget || p.intent) {
        const ctx = runnerContext(contextOf(s), p.intent)
        if (questionsForPlan(ctx, p.workouts, s.plan.workouts).length ||
            validatePlan(ctx, p.workouts, s.plan.workouts, p.edited ? 'edit' : 'engine').some((v) => v.severity === 'block')) return s
      }
      const plan = { workouts: p.workouts, version: s.plan.version + 1 }
      const conflicts = findConflicts(contextOf(s), plan.workouts)
      const canceled = p.changes.find((change) => change.before?.type === 'long' && change.before.status === 'planned' &&
        change.after.status === 'dropped' && s.tasks.some((task) => task.workoutId === change.workoutId && task.result !== 'done'))?.before
      const day = s.scenario.days.find((d) => d.id === canceled?.dayId)
      const preparationMiss = day && canceled ? {
        race: s.race, dayId: day.id, zone: day.zone, start: canceled.start, reason: 'canceled' as const,
      } : s.preparationMiss
      const accepted = projectPreparation({ ...s, plan, conflicts, preparationMiss, decisions: recordDecision(s, p, 'applied'), pending: null, dismissed: null, notice: 'applied' })
      const draft = s.preparation && p.changes.some((change) => change.reason.code === 'rest-chosen') ? draftFor(accepted) : null
      return draft ? { ...accepted, dismissed: signatureOf(accepted, draft.workouts, draft.questions) } : accepted
    }

    case 'quick-run': {
      const intent: RunnerIntent = { kind: 'quick', version: s.plan.version, window: action.window }
      const workout = quickWorkout(s, runnerContext(contextOf(s), intent), action.window, action.moveId, action.choice)
      if (!workout) return s
      const current = s.plan.workouts.find((entry) => entry.id === workout.id)
      const workouts = current ? s.plan.workouts.map((entry) => entry === current ? workout : entry) : [...s.plan.workouts, workout]
      return proposedByRunner(s, workouts, intent)
    }

    case 'restore-plan': {
      const decision = s.decisions?.find((entry) => entry.id === action.decisionId)
      if (!decision || !canRestore(s, decision)) return s
      const restore = new Map(decision.changes.map(({ before, after }) => [after.id, before ?? {
        ...after, status: 'dropped' as const, dayId: null, start: null,
      }]))
      return proposedByRunner(s, s.plan.workouts.map((workout) => restore.get(workout.id) ?? workout),
        { kind: 'restore', version: s.plan.version, decisionId: decision.id })
    }

    case 'open-workout-editor': {
      if (s.pending?.intent) return s
      const proposed = s.pending?.workouts.find((w) => w.id === action.workoutId && w.status === 'planned')
      const workout = proposed ?? s.plan.workouts.find((w) => w.id === action.workoutId)
      if (!workout || workout.status !== 'planned' || workout.start === null || workout.start < s.now) return s
      if (s.pending) {
        const workouts = s.pending.workouts.map((w) => w.id === workout.id ? workout : w)
        return { ...s, pending: refreshProposal(s, { ...s.pending, workouts, edited: true, editTarget: workout.id }) }
      }
      const draft = draftFor(s)
      const sourceSignature = draft ? signatureOf(s, draft.workouts, draft.questions) : null
      const p = buildProposal(s, s.plan.workouts, {}, [], true, sourceSignature)
      return { ...s, pending: refreshProposal(s, { ...p, editTarget: workout.id }), seq: s.seq + 1 }
    }

    case 'dismiss':
      if (!s.pending) return s
      return { ...s, pending: null, dismissed: s.pending.sourceSignature, decisions: recordDecision(s, s.pending, 'dismissed', action.at), notice: 'dismissed' }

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
        const sourceSignature = draft ? signatureOf(next, draft.workouts, draft.questions) : null
        return { ...next, pending: refreshProposal(next, p, sourceSignature), notice: 'proposal-updated' }
      }
      const next = evaluate({ ...s, answers })
      return next.notice === 'proposal-replaced' ? { ...next, notice: 'proposal-updated' } : next
    }

    case 'edit': {
      const p = s.pending
      if (p?.intent) return s
      const target = p?.workouts.find((w) => w.id === action.workoutId)
      if (!p || !target || target.status !== 'planned' || target.start === null || target.dayId === null) return s
      const day = s.scenario.days.find((d) => d.id === (action.dayId ?? target.dayId))
      const originalDay = s.scenario.days.find((d) => d.id === target.dayId)
      if (!day || !originalDay || (action.startMin !== undefined && (!Number.isInteger(action.startMin) || action.startMin < 0 || action.startMin >= 1440)) ||
          (action.durationMin !== undefined && (!Number.isInteger(action.durationMin) || action.durationMin < 1 || action.durationMin > 1440)) ||
          (action.workoutType !== undefined && !['easy', 'recovery', 'long', 'tempo', 'intervals'].includes(action.workoutType))) return s
      const time = action.startMin ?? minutesOfDay(target.start, originalDay.zone)
      const start = !action.dayId && action.startMin === undefined ? target.start : zonedToInstant(day.id, time, day.zone)
      if (minutesOfDay(start, day.zone) !== time) return s
      return editProposal(
        s,
        p,
        (w) => {
          let type = action.workoutType ?? w.type
          let durationMin = action.durationMin ?? w.durationMin
          // A long run under an hour is an easy run: choosing "long" lifts the length, and
          // shortening a long run that far changes its kind.
          if (type === 'long' && durationMin < MIN_LONG_MIN) {
            if (action.workoutType === 'long' && action.durationMin === undefined) durationMin = MIN_LONG_MIN
            else type = 'easy'
          }
          return {
            ...w, dayId: day.id, start, durationMin, type,
            ...(action.workoutType && type !== w.type ? { plannedType: type, plannedDurationMin: durationMin } : {}),
          }
        },
        { code: 'user-edit' },
        [target.id],
      )
    }

    case 'travel-reschedule': {
      if (s.pending) return s
      const slot = travelPlacement(contextOf(s), s.plan.workouts, action.workoutId, action.zone)
      if (!slot) return s
      const draft = draftFor(s)
      const sourceSignature = draft ? signatureOf(s, draft.workouts, draft.questions) : null
      const p = buildProposal(s, s.plan.workouts, {}, [], true, sourceSignature)
      const next = editProposal(s, p, (w) => ({ ...w, start: slot.start }), { code: 'user-edit' }, [action.workoutId])
      return { ...next, seq: s.seq + 1, notice: 'new-proposal' }
    }

    case 'rest-today': {
      if (s.pending?.intent) return s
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
      const next = evaluate({ ...s, settings: { ...s.settings, bufferMin } })
      // A change that leaves the plan as it is would otherwise pass without a word.
      const silent = next.notice === 'plan-still-valid' || next.notice === 'proposal-unchanged' || next.notice === 'still-dismissed'
      return silent ? { ...next, notice: 'buffer-saved' } : next
    }

    case 'set-availability': {
      if (!isAvailability(action.availability)) return s
      return { ...evaluate({ ...s, availability: action.availability, answers: { ...s.answers, ranges: [] }, pending: null, dismissed: null }), notice: 'availability-saved' }
    }

    case 'refresh-training': {
      const revision = { basis: action.basis, longTarget: action.longTarget }
      if (JSON.stringify(revision) === JSON.stringify(s.trainingRevision)) return s
      return evaluate({ ...s, trainingRevision: revision })
    }

    case 'check-in':
      return recordCheckIn(s, action.workoutId, action.input)

    case 'correct-workout':
      return correctWorkout(s, action.workoutId, action.input)

    case 'set-task-result': {
      if (s.preparation) return s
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

    case 'track-preparation': {
      if (!s.scenario.profile.raceAwareScheduling || s.scenario.prepLongTarget === undefined) return s
      const raceId = raceKey(s.race)
      const done = preparationTasks.filter((task) => action.done.includes(task.kind)).map((task) => task.kind)
      if (s.preparation?.raceId === raceId && s.preparation.done.join() === done.join()) return s
      return evaluate({ ...s, preparation: { raceId, done } })
    }

    case 'correct-preparation': {
      const log = s.history.find((entry) => entry.workoutId === action.workoutId)
      if (!log?.preparation || log.outcome === 'skipped' || action.completed.some((kind) => !log.preparation!.tasks.some((task) => task.kind === kind))) return s
      const taskResults = Object.fromEntries(log.preparation.tasks.map((task) =>
        [task.id, action.completed.includes(task.kind) ? 'done' : 'not-done'] as const))
      if (Object.keys(taskResults).every((id) => taskResults[id] === log.taskResults?.[id])) return s
      return { ...s, history: s.history.map((entry) => entry === log ? { ...log, taskResults } : entry), notice: 'task-saved' }
    }

    case 'set-goal': {
      if (!isRaceGoal(action.race)) return s
      const raceId = raceKey(action.race)
      const preparation = s.preparation && raceId !== s.preparation.raceId ? { raceId, done: [] } : s.preparation
      const next = { ...s, race: action.race, preparation }
      return { ...(s.scenario.profile.raceAwareScheduling ? evaluate(next) : next), notice: 'goal-saved' }
    }
  }
}

