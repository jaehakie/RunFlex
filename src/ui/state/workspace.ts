import { isAvailability } from '../../core/availability'
import { isRaceGoal } from '../../core/checkIn'
import { DEFAULT_SETTINGS, initState, reduce, type Action, type AppState, type PlanDecision, type Scenario } from '../../core/engine'
import { MAX_QUICK_MIN } from '../../core/runnerProposal'
import { validRaceDay, type RaceDayRecord } from '../../data/raceDay'
import { MIN_RUN_MIN, MIN_SHORT_EASY_MIN } from '../../core/rules'
import { preparationTasks, prepKinds, raceKey } from '../../core/tasks'
import { addDays, dayRange, localDate, MIN } from '../../core/time'
import type { CalendarEvent, CheckInInput, PrepMiss, PrepTaskKind, RaceGoal, TrainingBasis, WorkoutLog } from '../../core/types'
import { isManualCalendarId, MANUAL_EVENT_LIMIT, mergeManualEvents, saveManualEvents } from '../../data/manualCalendar'
import { liveCalendarScenario, scenarios } from '../../data/scenarios'
import { isSetup, longRunTarget, raceFrom, starterScenario, trainingBasis, type PlanSeed, type TrainingSetup } from '../../data/trainingSetup'

export const WORKSPACE_KEY = 'runflex.workspace'
const VERSION = 1

type SessionAction = Exclude<Action, { type: 'reset' }>

interface Journal {
  startBufferMin: number
  actions: SessionAction[]
  calendar?: { key: string; zone: string; startedAt: number }
  starter?: PlanSeed
}

interface SavedWorkspace {
  version: typeof VERSION
  scenarioId: string
  bufferMin: number
  race: RaceGoal | null
  calendarMode?: boolean
  personalId?: string
  personalMode?: boolean
  liveId?: string
  started?: boolean
  upcomingSetup?: TrainingSetup
  manualCalendars?: Record<string, CalendarEvent[]>
  sessions: Partial<Record<string, Journal>>
  raceDays?: Record<string, RaceDayRecord>
}

export interface Workspace {
  current: AppState
  race: RaceGoal | null
  calendarMode: boolean
  sampleId: string
  personalId: string | undefined
  started: boolean
  upcomingSetup?: TrainingSetup
  manualCalendars?: SavedWorkspace['manualCalendars']
  sessions: SavedWorkspace['sessions']
  raceDays?: SavedWorkspace['raceDays']
}

export type WorkspaceAction = Exclude<Action, { type: 'sync-calendar' }> | { type: 'load'; scenarioId: string } |
  { type: 'save-race-day'; data: RaceDayRecord } |
  { type: 'calendar-snapshot'; key: string; zone: string; now: number; events: CalendarEvent[]; enter?: boolean } |
  { type: 'import-calendar-file'; events: CalendarEvent[] } | { type: 'clear-calendar-file' } |
  { type: 'check-in-archived'; scenarioId: string; workoutId: string; input: CheckInInput } |
  { type: 'import-workout-file'; scenarioId: string; workoutId: string; start: number; minutes: number; effort: number } |
  { type: 'set-training'; setup: TrainingSetup; thisWeek?: boolean } |
  { type: 'correct-prep-record'; scenarioId: string; workoutId: string; completed: PrepTaskKind[] } |
  { type: 'correct-workout-record'; scenarioId: string; workoutId: string; input: CheckInInput } |
  { type: 'confirm-proposal'; proposalId: string; scenarioId: string; signature: string; now?: number } |
  { type: 'start-plan'; seed: PlanSeed } | { type: 'personal-plan' } | { type: 'tick'; now: number } | { type: 'leave-calendar' }

const WORKOUT_TYPES = ['easy', 'recovery', 'long', 'tempo', 'intervals']

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validBuffer(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value % 5 === 0
}

function instant(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 4_102_444_800_000
}

function validClock(value: Record<string, unknown>) {
  if (typeof value.zone !== 'string' || !instant(value.startedAt)) return false
  try { new Intl.DateTimeFormat('en', { timeZone: value.zone }); return true } catch { return false }
}

function liveSeed(value: unknown): value is NonNullable<Journal['calendar']> {
  return record(value) && typeof value.key === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value.key) && validClock(value)
}

function validStarter(value: unknown): value is PlanSeed {
  return record(value) && validClock(value) && isSetup(value.setup) &&
    (value.policy === undefined || value.policy === 'race-aware') &&
    (value.carryPreparation === undefined || typeof value.carryPreparation === 'boolean') &&
    (value.race === undefined || isRaceGoal(value.race)) &&
    (value.training === undefined || validTraining(value.training)) && Array.isArray(value.events) &&
    value.events.every(isEvent) && (value.key === undefined || liveSeed(value))
}

function validTraining(value: unknown): value is TrainingBasis {
  if (!record(value) || typeof value.longest !== 'number' || !Number.isInteger(value.longest) || value.longest <= 0 || value.longest > 1440 ||
      typeof value.easy !== 'number' || !Number.isInteger(value.easy) || value.easy < (value.shortEasyRuns ? MIN_SHORT_EASY_MIN : MIN_RUN_MIN) || value.easy > 90 ||
      (value.shortEasyRuns !== undefined && typeof value.shortEasyRuns !== 'boolean') || typeof value.recover !== 'boolean' ||
      (value.stretch !== undefined && (typeof value.stretch !== 'number' || !Number.isInteger(value.stretch) || value.stretch <= value.easy || value.stretch > 120)) ||
      (value.spikeStepMin !== undefined && (typeof value.spikeStepMin !== 'number' || !Number.isInteger(value.spikeStepMin) || value.spikeStepMin <= 0 || value.spikeStepMin > 10)) ||
      (value.raceWeekEasy !== undefined && (typeof value.raceWeekEasy !== 'number' || !Number.isInteger(value.raceWeekEasy) ||
        value.raceWeekEasy < (value.shortEasyRuns ? MIN_SHORT_EASY_MIN : MIN_RUN_MIN) || value.raceWeekEasy > value.easy))) return false
  const evidence = value.evidence
  if (evidence === undefined) return true
  if (!record(evidence) || ![evidence.runs, evidence.easyRuns].every((count) => Number.isSafeInteger(count) && Number(count) >= 0) ||
      ![evidence.longest, evidence.easy].every((source) => source === 'logs' || source === 'reported' || source === 'default')) return false
  const recovery = evidence.recovery
  return recovery === undefined || record(recovery) && typeof recovery.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(recovery.day) &&
    (recovery.reason === 'fatigue' || recovery.reason === 'effort') && instant(recovery.until) &&
    (recovery.effort === undefined || Number.isInteger(recovery.effort) && Number(recovery.effort) >= 1 && Number(recovery.effort) <= 10)
}

function journalScenario(id: string, journal: Journal): Scenario | undefined {
  if (journal.starter) return starterScenario(journal.starter)
  if (journal.calendar) return liveCalendarScenario(journal.calendar.key, journal.calendar.startedAt, journal.calendar.zone)
  return scenarios.find((s) => s.id === id)
}

function replay(scenario: Scenario, journal: Journal, race?: RaceGoal): AppState {
  const startingRace = scenario.profile.raceAwareScheduling ? scenario.profile.race : race ?? scenario.profile.race
  const initial = initState(scenario, { bufferMin: journal.startBufferMin }, startingRace)
  return journal.actions.reduce(reduce, initial)
}

function sameGoal(a: RaceGoal, b: RaceGoal) {
  return raceKey(a) === raceKey(b) && a.goal === b.goal && a.date === b.date && a.name.ko === b.name.ko && a.name.en === b.name.en
}

function calendarKey(journal: Journal | undefined): string | undefined {
  return journal?.starter?.key ?? journal?.calendar?.key
}

const manualScope = (workspace: Workspace) => calendarKey(workspace.sessions[workspace.current.scenario.id]) ?? 'personal'

export function manualEventsFor(workspace: Workspace): CalendarEvent[] {
  return workspace.manualCalendars?.[manualScope(workspace)] ?? []
}

function reconcileManualEvents(workspace: Workspace): Workspace {
  const { current } = workspace
  if (!current.scenario.source) return workspace
  const events = mergeManualEvents(current.events, manualEventsFor(workspace), current.scenario.days)
  return JSON.stringify(events) === JSON.stringify(current.events) ? workspace : appendAction(workspace, { type: 'sync-calendar', now: current.now, events })
}

export interface HistoryEntry { log: WorkoutLog; zone: string; scenarioId: string }

function historyScope(workspace: Workspace, key?: string, personal = workspace.current.scenario.source === 'personal') {
  const activeId = workspace.current.scenario.id
  const account = key ?? (personal ? undefined : calendarKey(workspace.sessions[activeId]))
  return Object.entries(workspace.sessions).flatMap(([id, journal]) => {
    if (!journal) return []
    const candidate = calendarKey(journal)
    const matches = account ? candidate === account : personal ? Boolean(journal.starter && !candidate) : id === activeId
    return matches ? [{ id, journal }] : []
  })
}

export function changeHistory(workspace: Workspace): (PlanDecision & { scenarioId: string; zone: string })[] {
  return historyScope(workspace).flatMap(({ id, journal }) => {
    if (id !== workspace.current.scenario.id && !journal.actions.some((action) => action.type === 'apply' || action.type === 'dismiss')) return []
    const scenario = journalScenario(id, journal)
    if (!scenario) return []
    const state = id === workspace.current.scenario.id ? workspace.current : replay(scenario, journal)
    return (state.decisions ?? []).map((decision) => ({ ...decision, scenarioId: id, zone: scenario.profile.homeZone }))
  }).sort((a, b) => b.at - a.at || Number(b.id.slice(1)) - Number(a.id.slice(1)))
}

/** Replay the immediately preceding saved period without activating its journal. */
export function previousWeek(workspace: Workspace): AppState | undefined {
  const { scenario } = workspace.current
  const first = scenario.days[0]
  if (!scenario.source || !first) return undefined

  const startDay = addDays(first.id, -7)
  const key = calendarKey(workspace.sessions[scenario.id])
  const archive = historyScope(workspace).filter(({ id, journal }) => {
    if (key) return id === `google-${key}-${startDay}`
    const seed = journal.starter
    return seed && localDate(seed.startedAt, seed.zone) === startDay
  }).sort((a, b) => (b.journal.starter?.startedAt ?? 0) - (a.journal.starter?.startedAt ?? 0))[0]
  if (!archive) return undefined

  const past = journalScenario(archive.id, archive.journal)
  if (!past || past.source !== scenario.source || past.days.at(-1)?.id !== addDays(first.id, -1)) return undefined
  const archived = replay(past, archive.journal)
  return { ...archived, pending: null, dismissed: null, conflicts: [], notice: null }
}

export function workspaceHistory(workspace: Workspace, key?: string, personal = workspace.current.scenario.source === 'personal',
  since?: number): HistoryEntry[] {
  const active = workspace.current
  const entries: HistoryEntry[] = []
  for (const { id, journal } of historyScope(workspace, key, personal)) {
    if (!journal.actions.some((action) => action.type === 'check-in')) continue
    const scenario = id === active.scenario.id ? active.scenario : journalScenario(id, journal)
    if (!scenario) continue
    const last = scenario.days.at(-1)
    if (since !== undefined && last && dayRange(last.id, last.zone).end <= since) continue
    const state = id === active.scenario.id ? active : replay(scenario, journal)
    for (const log of state.history) {
      if (since !== undefined && log.start < since) continue
      entries.push({ log, scenarioId: id, zone: scenario.days.find((d) => d.id === log.dayId)?.zone ?? scenario.profile.homeZone })
    }
  }
  return entries.sort((a, b) => b.log.start - a.log.start)
}

function completedPreparation(entries: HistoryEntry[], race: RaceGoal): PrepTaskKind[] {
  return prepKinds.filter((kind) => entries.some(({ log }) => log.outcome !== 'skipped' && log.preparation &&
    raceKey(log.preparation.race) === raceKey(race) && log.preparation.tasks.some((task) => task.kind === kind && log.taskResults?.[task.id] === 'done')))
}

/** The long run a week planned from this basis aims for. A week planned without a basis may carry any task. */
function longAim(setup: TrainingSetup, training: TrainingBasis | undefined): number {
  return !training ? Infinity : training.recover ? 0 : longRunTarget(setup.goal, training.longest)
}

/**
 * Whether a new week leaves its long run to the coach, who proposes one that carries an unfinished preparation task.
 * A long run of `longMin` minutes that is too short for every unfinished task goes straight into the plan instead.
 */
function carriedPreparation(workspace: Workspace, race: RaceGoal, longMin: number, key?: string): boolean {
  if (race.goal !== 'finish') return false
  const personal = !key
  const entries = workspaceHistory(workspace, key, personal)
  const done = completedPreparation(entries, race)
  if (!preparationTasks.some((task) => !done.includes(task.kind) && task.minDurationMin <= longMin)) return false
  return entries.some(({ log }) => log.preparation && raceKey(log.preparation.race) === raceKey(race)) ||
    historyScope(workspace, key, personal).some(({ id, journal }) => {
      const scenario = journalScenario(id, journal)
      if (!scenario) return false
      const state = id === workspace.current.scenario.id ? workspace.current : replay(scenario, journal)
      return raceKey(state.race) === raceKey(race) && state.tasks.some((task) => !done.includes(task.kind))
    })
}

export function preparationMiss(workspace: Workspace): PrepMiss | undefined {
  const { current } = workspace
  const misses: PrepMiss[] = []
  const raceId = raceKey(current.race)
  for (const { log, zone } of workspaceHistory(workspace)) {
    if (log.outcome === 'skipped' && log.preparation && raceKey(log.preparation.race) === raceId) {
      misses.push({ dayId: log.dayId, zone, start: log.start, reason: 'skipped' })
    }
  }
  for (const { id, journal } of historyScope(workspace)) {
    const scenario = journalScenario(id, journal)
    if (!scenario) continue
    const state = id === current.scenario.id ? current : replay(scenario, journal)
    if (state.preparationMiss && raceKey(state.preparationMiss.race) === raceId) misses.push(state.preparationMiss)
    if (raceKey(state.race) !== raceId) continue
    for (const run of state.plan.workouts) {
      const day = scenario.days.find((d) => d.id === run.dayId)
      if (run.type === 'long' && run.status === 'planned' && day && run.start !== null &&
          preparationTasks.some((task) => task.minDurationMin <= run.durationMin) &&
          run.start + run.durationMin * MIN <= current.now && !state.history.some((entry) => entry.workoutId === run.id)) {
        misses.push({ dayId: day.id, zone: day.zone, start: run.start, reason: 'unlogged' })
      }
    }
  }
  return misses.sort((a, b) => (b.start ?? dayRange(b.dayId, b.zone).start) - (a.start ?? dayRange(a.dayId, a.zone).start))[0]
}

function reconcilePreparation(workspace: Workspace): Workspace {
  const { current } = workspace
  if (!current.scenario.profile.raceAwareScheduling || current.scenario.prepLongTarget === undefined ||
      (current.race.goal !== 'finish' && !current.preparation)) return workspace
  return appendAction(workspace, { type: 'track-preparation', done: completedPreparation(workspaceHistory(workspace), current.race) })
}

export function canReviewEmptyPlan({ current, upcomingSetup }: Workspace): boolean {
  return Boolean(upcomingSetup && current.scenario.source && current.plan.workouts.length === 0 &&
    current.history.length === 0 && !current.pending)
}

function isEvent(value: unknown): value is CalendarEvent {
  return record(value) && typeof value.id === 'string' && instant(value.start) && instant(value.end) && value.start < value.end &&
    (value.status === 'busy' || value.status === 'tentative') && record(value.title) &&
    typeof value.title.en === 'string' && typeof value.title.ko === 'string'
}

function isManualEvent(value: unknown): value is CalendarEvent {
  return isEvent(value) && isManualCalendarId(value.id)
}

function readManualCalendars(value: unknown): SavedWorkspace['manualCalendars'] {
  if (!record(value)) return undefined
  const imported: NonNullable<SavedWorkspace['manualCalendars']> = {}
  for (const [key, entries] of Object.entries(value)) {
    if ((key === 'personal' || /^[A-Za-z0-9_-]{32}$/.test(key)) && Array.isArray(entries) &&
        entries.length <= MANUAL_EVENT_LIMIT && entries.every(isManualEvent)) imported[key] = entries
  }
  return imported
}

function isSessionAction(value: unknown): value is SessionAction {
  if (!record(value)) return false
  switch (value.type) {
    case 'play-step':
    case 'advance-day':
    case 'review':
      return true
    case 'dismiss':
      return value.at === undefined || instant(value.at)
    case 'rest-today':
      return value.workoutId === undefined || typeof value.workoutId === 'string'
    case 'open-workout-editor':
      return typeof value.workoutId === 'string'
    case 'quick-run':
      return record(value.window) && instant(value.window.start) && instant(value.window.end) && value.window.start < value.window.end &&
        value.window.end - value.window.start <= MAX_QUICK_MIN * MIN && (value.moveId === undefined || typeof value.moveId === 'string') &&
        (value.choice === undefined || record(value.choice) && WORKOUT_TYPES.some((kind) => kind === (value.choice as { workoutType?: unknown }).workoutType) &&
          Number.isInteger(value.choice.durationMin) && Number(value.choice.durationMin) > 0 && Number(value.choice.durationMin) <= MAX_QUICK_MIN)
    case 'restore-plan':
      return typeof value.decisionId === 'string' && /^p\d+$/.test(value.decisionId)
    case 'travel-reschedule':
      return typeof value.workoutId === 'string' && typeof value.zone === 'string'
    case 'apply':
      return [value.proposalId, value.scenarioId, value.signature].every((part) => part === undefined || typeof part === 'string')
    case 'sync-calendar':
      return instant(value.now) && (value.events === undefined || Array.isArray(value.events) && value.events.every(isEvent))
    case 'answer':
      return typeof value.questionId === 'string' && typeof value.free === 'boolean'
    case 'edit':
      return typeof value.workoutId === 'string' &&
        (value.startMin === undefined || Number.isInteger(value.startMin) && Number(value.startMin) >= 0 && Number(value.startMin) < 1440) &&
        (value.dayId === undefined || typeof value.dayId === 'string') &&
        (value.workoutType === undefined || WORKOUT_TYPES.some((kind) => kind === value.workoutType)) &&
        (value.durationMin === undefined || Number.isInteger(value.durationMin) && Number(value.durationMin) > 0 && Number(value.durationMin) <= 1440)
    case 'set-availability':
      return isAvailability(value.availability)
    case 'refresh-training':
      return validTraining(value.basis) && Number.isInteger(value.longTarget) && Number(value.longTarget) >= 0 && Number(value.longTarget) <= 120
    case 'set-buffer':
      return validBuffer(value.bufferMin)
    case 'set-goal':
      return isRaceGoal(value.race)
    case 'check-in':
    case 'correct-workout':
      return typeof value.workoutId === 'string' && record(value.input) &&
        (value.input.taskResults === undefined || record(value.input.taskResults))
    case 'set-task-result':
      return typeof value.taskId === 'string' && (value.result === 'done' || value.result === 'not-done')
    case 'track-preparation':
      return validPrepKinds(value.done)
    case 'correct-preparation':
      return typeof value.workoutId === 'string' && validPrepKinds(value.completed)
    default:
      return false
  }
}

function validPrepKinds(value: unknown): value is PrepTaskKind[] {
  return Array.isArray(value) && value.length <= prepKinds.length && value.every((kind) => prepKinds.includes(kind))
}

function readSaved(storage: Pick<Storage, 'getItem'>): SavedWorkspace | null {
  const raw = storage.getItem(WORKSPACE_KEY)
  if (!raw) return null
  const data: unknown = JSON.parse(raw)
  if (!record(data) || data.version !== VERSION || !validBuffer(data.bufferMin) || !record(data.sessions)) return null
  const sessions: SavedWorkspace['sessions'] = {}
  for (const [id, journal] of Object.entries(data.sessions)) {
    if (!record(journal) || !validBuffer(journal.startBufferMin) || !Array.isArray(journal.actions) || !journal.actions.every(isSessionAction)) continue
    const calendar = liveSeed(journal.calendar) ? journal.calendar : undefined
    const starter = validStarter(journal.starter) ? journal.starter : undefined
    const source = journalScenario(id, { startBufferMin: journal.startBufferMin, actions: journal.actions, starter, calendar })
    if (source?.id !== id) continue
    sessions[id] = { startBufferMin: journal.startBufferMin, actions: journal.actions, calendar, starter }
  }
  return {
    version: VERSION,
    scenarioId: typeof data.scenarioId === 'string' ? data.scenarioId : '',
    bufferMin: data.bufferMin,
    race: isRaceGoal(data.race) ? data.race : null,
    calendarMode: data.calendarMode === true,
    personalId: typeof data.personalId === 'string' && sessions[data.personalId]?.starter ? data.personalId : undefined,
    personalMode: data.personalMode === true,
    liveId: typeof data.liveId === 'string' && sessions[data.liveId] ? data.liveId : undefined,
    started: data.started !== false,
    upcomingSetup: isSetup(data.upcomingSetup) ? data.upcomingSetup : undefined,
    manualCalendars: readManualCalendars(data.manualCalendars),
    raceDays: record(data.raceDays) ? Object.fromEntries(Object.entries(data.raceDays).flatMap(([key, value]) =>
      validRaceDay(value) && key === raceKey(value.race) ? [[key, value]] : [])) : undefined,
    sessions,
  }
}

/** Save runner decisions in order so proposal validation is replayed on reload. */
function openScenario(
  scenario: Scenario,
  sessions: Workspace['sessions'],
  bufferMin: number,
  race: RaceGoal | null,
  sampleId = scenario.id,
  calendarMode = false,
  personalId: string | undefined = undefined,
  started = true,
  upcomingSetup = personalId ? sessions[personalId]?.starter?.setup : undefined,
  manualCalendars?: SavedWorkspace['manualCalendars'],
): Workspace {
  const journal = sessions[scenario.id] ?? { startBufferMin: bufferMin, actions: [] }
  const current = replay(scenario, journal, race ?? undefined)
  let workspace: Workspace = { current, race, sessions: { ...sessions, [scenario.id]: journal }, sampleId, calendarMode, personalId, started, upcomingSetup, manualCalendars }
  if (scenario.profile.raceAwareScheduling && race && !sameGoal(current.race, race)) {
    workspace = appendAction(workspace, { type: 'set-goal', race })
  }
  const adjusted = current.settings.bufferMin === bufferMin ? workspace : appendAction(workspace, { type: 'set-buffer', bufferMin })
  return reconcileManualEvents(reconcilePreparation(adjusted))
}

export function loadWorkspace(storage: Pick<Storage, 'getItem'> = localStorage): Workspace {
  try {
    const saved = readSaved(storage)
    if (saved) {
      const scenario = scenarios.find((s) => s.id === saved.scenarioId) ?? scenarios[0]!
      const seed = saved.personalId && saved.sessions[saved.personalId]?.starter
      const cached = saved.calendarMode && saved.liveId ? saved.sessions[saved.liveId] : undefined
      const current = cached?.starter?.key ? starterScenario(cached.starter) : cached?.calendar
        ? liveCalendarScenario(cached.calendar.key, cached.calendar.startedAt, cached.calendar.zone)
        : seed && saved.personalMode ? starterScenario(seed) : scenario
      return { ...openScenario(current, saved.sessions, saved.bufferMin, saved.race, scenario.id, Boolean(saved.calendarMode), saved.personalId,
        saved.started, saved.upcomingSetup, saved.manualCalendars), raceDays: saved.raceDays }
    }
  } catch {
    // A blocked or corrupt storage area should still allow the sample to run.
  }
  return openScenario(scenarios[0]!, {}, DEFAULT_SETTINGS.bufferMin, null, undefined, false, undefined, false)
}

export function saveWorkspace(workspace: Workspace, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): boolean {
  const { current, race, sessions, sampleId, calendarMode } = workspace
  const saved: SavedWorkspace = {
    version: VERSION,
    scenarioId: sampleId,
    bufferMin: current.settings.bufferMin,
    race,
    sessions,
    calendarMode,
    personalId: workspace.personalId,
    personalMode: current.scenario.source === 'personal' || calendarMode,
    liveId: current.scenario.source === 'google' ? current.scenario.id : undefined,
    started: workspace.started,
    upcomingSetup: workspace.upcomingSetup,
    manualCalendars: workspace.manualCalendars,
    raceDays: workspace.raceDays,
  }
  try {
    const json = JSON.stringify(saved)
    if (storage.getItem(WORKSPACE_KEY) !== json) storage.setItem(WORKSPACE_KEY, json)
    return true
  } catch {
    return false
  }
}

export function updateWorkspace(workspace: Workspace, action: WorkspaceAction): Workspace {
  if (action.type === 'save-race-day') {
    if (!workspace.current.scenario.source || !validRaceDay(action.data)) return workspace
    const key = raceKey(action.data.race)
    if (key !== raceKey(workspace.current.race) && !workspace.raceDays?.[key]) return workspace
    const data = { ...action.data, packed: [...new Set(action.data.packed)] }
    const previous = workspace.raceDays?.[key]
    if (JSON.stringify(previous) === JSON.stringify(data)) return workspace
    const evidence = data.fuelEvidence
    if (data.fuel && (data.fuel !== previous?.fuel || JSON.stringify(evidence) !== JSON.stringify(previous.fuelEvidence))) {
      if (!evidence || !workspaceHistory(workspace).some(({ log, scenarioId }) => scenarioId === evidence.scenarioId &&
        log.workoutId === evidence.workoutId && log.outcome !== 'skipped' && log.preparation && raceKey(log.preparation.race) === key &&
        log.preparation.tasks.some((task) => task.kind === 'fueling-rehearsal' && log.taskResults?.[task.id] === 'done'))) return workspace
    }
    return { ...workspace, raceDays: { ...workspace.raceDays, [key]: data } }
  }
  const next = updatePlanWorkspace(workspace, action)
  return next !== workspace && workspace.raceDays && !next.raceDays ? { ...next, raceDays: workspace.raceDays } : next
}

function updatePlanWorkspace(workspace: Workspace, action: Exclude<WorkspaceAction, { type: 'save-race-day' }>): Workspace {
  const { current, sessions, race } = workspace
  const { scenario, settings } = current
  if (action.type === 'import-calendar-file' || action.type === 'clear-calendar-file') {
    if (action.type === 'import-calendar-file' && (action.events.length > MANUAL_EVENT_LIMIT || !action.events.every(isManualEvent))) return workspace
    const existing = manualEventsFor(workspace)
    const events = action.type === 'clear-calendar-file' ? [] : saveManualEvents(existing, action.events,
      scenario.source ? current.now : Date.now())
    if (events.length > MANUAL_EVENT_LIMIT) return workspace
    if (JSON.stringify(events) === JSON.stringify(existing)) return workspace
    return reconcileManualEvents({ ...workspace, manualCalendars: { ...workspace.manualCalendars, [manualScope(workspace)]: events } })
  }
  if (action.type === 'confirm-proposal') {
    const latest = action.now !== undefined ? updateWorkspace(workspace, { type: 'tick', now: action.now }) : workspace
    const { proposalId, scenarioId, signature } = action
    const applied = appendAction(latest, { type: 'apply', proposalId, scenarioId, signature })
    if (applied !== latest || latest.current.notice === 'applied') return applied
    return { ...latest, current: { ...latest.current, notice: 'apply-stale' } }
  }
  if (action.type === 'set-training') {
    if (!workspace.personalId || !isSetup(action.setup)) return workspace
    const updated = { ...workspace, upcomingSetup: action.setup }
    return action.thisWeek && scenario.source
      ? appendAction(updated, { type: 'set-availability', availability: action.setup.availability ?? { weekdays: {}, exceptions: [] } }) : updated
  }
  if (action.type === 'start-plan') {
    if (!validStarter(action.seed)) return workspace
    const targetRace = action.seed.race ?? raceFrom(action.seed.setup)
    const activeRace = race && race.goal === targetRace.goal && race.date === targetRace.date ? race : targetRace
    const longMin = longAim(action.seed.setup, action.seed.training)
    const seed = { ...action.seed, race: activeRace, carryPreparation: carriedPreparation(workspace, activeRace, longMin, action.seed.key) }
    const offlineSeed: PlanSeed = { ...seed, key: undefined, events: [], carryPreparation: carriedPreparation(workspace, activeRace, longMin) }
    seed.events = mergeManualEvents(seed.events, workspace.manualCalendars?.[seed.key ?? 'personal'] ?? [], starterScenario(seed).days)
    offlineSeed.events = mergeManualEvents([], workspace.manualCalendars?.personal ?? [], starterScenario(offlineSeed).days)
    const personal = starterScenario(offlineSeed)
    const initial = starterScenario(seed)
    const journal = { starter: seed, startBufferMin: seed.setup.bufferMin, actions: [] }
    const replaceEmpty = scenario.id === initial.id && canReviewEmptyPlan(workspace)
    const existing = !replaceEmpty && sessions[initial.id]
    const personalId = replaceEmpty && seed.key && workspace.personalId ? workspace.personalId : personal.id
    const offline = personalId === personal.id && !sessions[personal.id] ? { [personal.id]: { ...journal, starter: offlineSeed } } : {}
    const plans = { ...sessions, ...offline,
      [initial.id]: existing || journal }
    const nextScenario = existing ? journalScenario(initial.id, existing) ?? initial : initial
    const started = openScenario(nextScenario, plans, seed.setup.bufferMin, initial.profile.race, workspace.sampleId, Boolean(seed.key), personalId,
      true, seed.setup, workspace.manualCalendars)
    return seed.key && existing ? appendAction(started, { type: 'sync-calendar', now: seed.startedAt, events: seed.events }) : started
  }
  if (action.type === 'tick') {
    if (scenario.source !== 'personal') return workspace
    const last = scenario.days.at(-1)
    const previous = sessions[scenario.id]?.starter
    if (last && previous && action.now >= dayRange(last.id, last.zone).end) {
      const setup = { ...(workspace.upcomingSetup ?? previous.setup), bufferMin: settings.bufferMin }
      const history = workspaceHistory(workspace, undefined, true, action.now - 30 * 1440 * MIN)
      const training = trainingBasis(setup, history.map((row) => row.log), action.now)
      const seed: PlanSeed = { zone: previous.zone, startedAt: action.now, events: [], setup, training, race: race ?? undefined, policy: 'race-aware' as const,
        carryPreparation: carriedPreparation(workspace, race ?? current.race, longAim(setup, training)) }
      seed.events = mergeManualEvents([], manualEventsFor(workspace), starterScenario(seed).days)
      const next = starterScenario(seed)
      return openScenario(next, { ...sessions, [next.id]: { starter: seed, startBufferMin: settings.bufferMin, actions: [] } },
        settings.bufferMin, race, workspace.sampleId, false, next.id, workspace.started, setup, workspace.manualCalendars)
    }
    return appendAction(workspace, { type: 'sync-calendar', now: action.now })
  }
  if (action.type === 'leave-calendar' || action.type === 'personal-plan') {
    if (action.type === 'leave-calendar' && !workspace.calendarMode) return workspace
    const sample = scenarios.find((s) => s.id === workspace.sampleId) ?? scenarios[0]!
    const starter = workspace.personalId && sessions[workspace.personalId]?.starter
    return openScenario(starter ? starterScenario(starter) : sample, sessions, settings.bufferMin, race, sample.id, false,
      workspace.personalId, workspace.started, workspace.upcomingSetup, workspace.manualCalendars)
  }
  if (action.type === 'calendar-snapshot') {
    if (!workspace.calendarMode && !action.enter) return workspace
    const now = action.now
    if (calendarKey(sessions[scenario.id]) === action.key && now < current.now) return workspace
    const seed = { key: action.key, zone: action.zone, startedAt: now }
    if (!liveSeed(seed)) return workspace
    const setup = workspace.upcomingSetup ?? (workspace.personalId ? sessions[workspace.personalId]?.starter?.setup : undefined)
    if (!setup && !workspace.calendarMode) return workspace
    const fallback = liveCalendarScenario(seed.key, now, seed.zone)
    const existing = sessions[fallback.id]
    // Version 1 stored some connected demo weeks. Replay a saved journal as-is, but do not
    // create another demo week from an OAuth session.
    if (!existing && !setup) return workspace
    let live = existing ? journalScenario(fallback.id, existing) ?? fallback : fallback
    let connected = workspace
    if (live.id !== scenario.id) {
      const currentSetup = setup && { ...setup, bufferMin: settings.bufferMin }
      const recent = !existing && currentSetup ? workspaceHistory(workspace, seed.key, false, now - 30 * 1440 * MIN) : []
      const training = !existing && currentSetup ? trainingBasis(currentSetup, recent.map((row) => row.log), now) : undefined
      const starter = currentSetup && training ? { ...seed, setup: currentSetup,
        events: mergeManualEvents(action.events, workspace.manualCalendars?.[seed.key] ?? [], fallback.days), race: race ?? undefined,
        training, policy: 'race-aware' as const,
        carryPreparation: carriedPreparation(workspace, race ?? raceFrom(currentSetup), longAim(currentSetup, training), seed.key) } : undefined
      if (starter) live = starterScenario(starter)
      connected = openScenario(live, { ...sessions, [live.id]: existing ?? { startBufferMin: settings.bufferMin, actions: [], calendar: seed, starter } },
        settings.bufferMin, race, workspace.sampleId, true, workspace.personalId, workspace.started, workspace.upcomingSetup, workspace.manualCalendars)
    }
    const events = mergeManualEvents(action.events, manualEventsFor(connected), connected.current.scenario.days)
    const sameEvents = JSON.stringify(connected.current.events) === JSON.stringify(events)
    return appendAction(connected, { type: 'sync-calendar', now, events: sameEvents ? undefined : events })
  }

  if (action.type === 'import-workout-file') {
    if (!instant(action.start) || action.start > current.now || !Number.isInteger(action.minutes) || action.minutes < 1 || action.minutes > 1440 ||
        !Number.isInteger(action.effort) || action.effort < 1 || action.effort > 10) return workspace
    if (workspaceHistory(workspace).some(({ log }) => log.fileImport?.provider === 'garmin-tcx' && log.fileImport.start === action.start)) return workspace
    const archive = action.scenarioId === scenario.id ? current : previousWeek(workspace)
    if (archive?.scenario.id !== action.scenarioId) return workspace
    const workout = archive.plan.workouts.find((workout) => workout.id === action.workoutId && workout.status === 'planned' &&
      workout.start !== null && workout.start <= current.now)
    const day = archive.scenario.days.find(({ id }) => id === workout?.dayId)
    if (!workout || !day || localDate(action.start, day.zone) !== day.id) return workspace
    const input: CheckInInput = { outcome: action.minutes < workout.durationMin ? 'shortened' : 'completed', actualMin: action.minutes,
      effort: action.effort, fileImport: { provider: 'garmin-tcx', start: action.start } }
    return updateWorkspace(workspace, archive === current ? { type: 'check-in', workoutId: action.workoutId, input }
      : { type: 'check-in-archived', scenarioId: action.scenarioId, workoutId: action.workoutId, input })
  }

  if (action.type === 'check-in-archived') {
    const archive = previousWeek(workspace)
    const journal = archive && sessions[archive.scenario.id]
    const last = archive?.scenario.days.at(-1)
    if (!archive || !journal || !last || archive.scenario.id !== action.scenarioId) return workspace
    const clock = { type: 'sync-calendar' as const, now: dayRange(last.id, last.zone).end - 1 }
    const log = { type: 'check-in' as const, workoutId: action.workoutId, input: action.input }
    const onLastDay = reduce(archive, clock)
    const checked = reduce(onLastDay, log)
    if (checked === onLastDay) return workspace
    const next = reconcilePreparation({ ...workspace, sessions: { ...sessions,
      [archive.scenario.id]: { ...journal, actions: [...journal.actions, clock, log] },
    } })
    return { ...next, current: { ...next.current, notice: 'checkin-saved' } }
  }

  if (action.type === 'correct-prep-record' || action.type === 'correct-workout-record') {
    const entry = historyScope(workspace).find(({ id }) => id === action.scenarioId)
    if (!entry || (action.type === 'correct-prep-record' && !validPrepKinds(action.completed))) return workspace
    const correction = action.type === 'correct-workout-record'
      ? { type: 'correct-workout' as const, workoutId: action.workoutId, input: action.input }
      : { type: 'correct-preparation' as const, workoutId: action.workoutId, completed: action.completed }
    const notice = action.type === 'correct-workout-record' ? 'checkin-saved' : 'task-saved'
    if (entry.id === scenario.id) {
      const updated = appendAction(workspace, correction)
      if (updated === workspace) return workspace
      const corrected = reconcilePreparation(updated)
      return { ...corrected, current: { ...corrected.current, notice } }
    }
    const past = journalScenario(entry.id, entry.journal)
    if (!past) return workspace
    const archived = replay(past, entry.journal)
    if (reduce(archived, correction) === archived) return workspace
    let corrected = reconcilePreparation({ ...workspace, sessions: {
      ...sessions, [entry.id]: { ...entry.journal, actions: [...entry.journal.actions, correction] },
    } })
    const seed = corrected.sessions[scenario.id]?.starter
    if (action.type === 'correct-workout-record' && seed?.policy === 'race-aware') {
      const history = workspaceHistory(corrected, undefined, undefined, current.now - 30 * 1440 * MIN).map((row) => row.log)
      const basis = trainingBasis(seed.setup, history, current.now)
      corrected = appendAction(corrected, { type: 'refresh-training', basis, longTarget: longAim(seed.setup, basis) })
    }
    return { ...corrected, current: { ...corrected.current, notice } }
  }
  if (action.type === 'load') {
    const next = scenarios.find((s) => s.id === action.scenarioId)
    return next && (next.id !== scenario.id || !workspace.started)
      ? openScenario(next, sessions, settings.bufferMin, race, next.id, false, workspace.personalId, true, workspace.upcomingSetup, workspace.manualCalendars) : workspace
  }
  if (action.type === 'reset') {
    if (scenario.source) return workspace
    return openScenario(scenario, { ...sessions, [scenario.id]: undefined }, settings.bufferMin, race, workspace.sampleId, false,
      workspace.personalId, workspace.started, workspace.upcomingSetup, workspace.manualCalendars)
  }

  if (action.type === 'set-goal') {
    if (scenario.profile.raceAwareScheduling) {
      const goal = { ...action.race, id: action.race.id ?? raceKey(current.race) }
      if (sameGoal(goal, current.race)) return workspace
      const next = appendAction(workspace, { type: 'set-goal', race: goal })
      return next === workspace ? workspace : reconcilePreparation({ ...next, race: next.current.race })
    }
    const next = reduce(current, action)
    return next === current ? workspace : { ...workspace, current: next, race: next.race }
  }
  const next = appendAction(workspace, action)
  return next !== workspace && action.type === 'check-in' ? reconcilePreparation(next) : next
}

function appendAction(workspace: Workspace, action: SessionAction): Workspace {
  const { current, sessions } = workspace
  const { scenario } = current
  const next = reduce(current, action)
  if (next === current) return workspace
  const journal = sessions[scenario.id]!
  return {
    ...workspace,
    current: next,
    sessions: { ...sessions, [scenario.id]: { ...journal, actions: [...journal.actions, action] } },
  }
}
