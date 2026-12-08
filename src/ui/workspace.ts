import { isRaceGoal } from '../core/checkIn'
import { DEFAULT_SETTINGS, initState, reduce, type Action, type AppState, type Scenario } from '../core/engine'
import type { CalendarEvent, RaceGoal } from '../core/types'
import { liveCalendarScenario, scenarios } from '../data/scenarios'

export const WORKSPACE_KEY = 'runflex.workspace'
const VERSION = 1

type SessionAction = Exclude<Action, { type: 'reset' | 'set-goal' }>

interface Journal {
  startBufferMin: number
  actions: SessionAction[]
  calendar?: { key: string; zone: string; startedAt: number }
}

interface SavedWorkspace {
  version: typeof VERSION
  scenarioId: string
  bufferMin: number
  race: RaceGoal | null
  calendarMode?: boolean
  sessions: Partial<Record<string, Journal>>
}

export interface Workspace {
  current: AppState
  race: RaceGoal | null
  calendarMode: boolean
  sampleId: string
  sessions: SavedWorkspace['sessions']
}

export type WorkspaceAction = Exclude<Action, { type: 'sync-calendar' }> | { type: 'load'; scenarioId: string } |
  { type: 'calendar-snapshot'; key: string; zone: string; now: number; events: CalendarEvent[]; enter?: boolean } | { type: 'leave-calendar' }

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validBuffer(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value % 5 === 0
}

function instant(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 4_102_444_800_000
}

function liveSeed(value: unknown): value is NonNullable<Journal['calendar']> {
  if (!record(value) || typeof value.key !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.key) ||
      typeof value.zone !== 'string' || !instant(value.startedAt)) return false
  try { new Intl.DateTimeFormat('en', { timeZone: value.zone }); return true } catch { return false }
}

function isEvent(value: unknown): value is CalendarEvent {
  return record(value) && typeof value.id === 'string' && instant(value.start) && instant(value.end) && value.start < value.end &&
    (value.status === 'busy' || value.status === 'tentative') && record(value.title) &&
    typeof value.title.en === 'string' && typeof value.title.ko === 'string'
}

function isSessionAction(value: unknown): value is SessionAction {
  if (!record(value)) return false
  switch (value.type) {
    case 'play-step':
    case 'advance-day':
    case 'dismiss':
    case 'review':
      return true
    case 'rest-today':
      return value.workoutId === undefined || typeof value.workoutId === 'string'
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
        (value.durationMin === undefined || Number.isInteger(value.durationMin) && Number(value.durationMin) > 0 && Number(value.durationMin) <= 1440)
    case 'set-buffer':
      return validBuffer(value.bufferMin)
    case 'check-in':
      return typeof value.workoutId === 'string' && record(value.input) &&
        (value.input.taskResults === undefined || record(value.input.taskResults))
    case 'set-task-result':
      return typeof value.taskId === 'string' && (value.result === 'done' || value.result === 'not-done')
    default:
      return false
  }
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
    if (calendar ? liveCalendarScenario(calendar.key, calendar.startedAt, calendar.zone).id !== id : !scenarios.some((s) => s.id === id)) continue
    sessions[id] = { startBufferMin: journal.startBufferMin, actions: journal.actions, calendar }
  }
  return {
    version: VERSION,
    scenarioId: typeof data.scenarioId === 'string' ? data.scenarioId : '',
    bufferMin: data.bufferMin,
    race: isRaceGoal(data.race) ? data.race : null,
    calendarMode: data.calendarMode === true,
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
): Workspace {
  const journal = sessions[scenario.id] ?? { startBufferMin: bufferMin, actions: [] }
  const initial = initState(scenario, { bufferMin: journal.startBufferMin }, race ?? scenario.profile.race)
  const current = journal.actions.reduce(reduce, initial)
  const workspace = { current, race, sessions: { ...sessions, [scenario.id]: journal }, sampleId, calendarMode }
  return current.settings.bufferMin === bufferMin ? workspace : updateWorkspace(workspace, { type: 'set-buffer', bufferMin })
}

export function loadWorkspace(): Workspace {
  try {
    const saved = readSaved(localStorage)
    if (saved) {
      const scenario = scenarios.find((s) => s.id === saved.scenarioId) ?? scenarios[0]!
      return openScenario(scenario, saved.sessions, saved.bufferMin, saved.race, scenario.id, Boolean(saved.calendarMode))
    }
  } catch {
    // A blocked or corrupt storage area should still allow the sample to run.
  }
  return openScenario(scenarios[0]!, {}, DEFAULT_SETTINGS.bufferMin, null)
}

export function saveWorkspace(workspace: Workspace): boolean {
  const { current, race, sessions, sampleId, calendarMode } = workspace
  const saved: SavedWorkspace = {
    version: VERSION,
    scenarioId: sampleId,
    bufferMin: current.settings.bufferMin,
    race,
    sessions,
    calendarMode,
  }
  try {
    const json = JSON.stringify(saved)
    if (localStorage.getItem(WORKSPACE_KEY) !== json) localStorage.setItem(WORKSPACE_KEY, json)
    return true
  } catch {
    return false
  }
}

export function updateWorkspace(workspace: Workspace, action: WorkspaceAction): Workspace {
  const { current, sessions, race } = workspace
  const { scenario, settings } = current
  if (action.type === 'leave-calendar') {
    if (!workspace.calendarMode) return workspace
    const sample = scenarios.find((s) => s.id === workspace.sampleId) ?? scenarios[0]!
    return openScenario(sample, sessions, settings.bufferMin, race)
  }
  if (action.type === 'calendar-snapshot') {
    if (!workspace.calendarMode && !action.enter) return workspace
    const now = action.now
    const seed = { key: action.key, zone: action.zone, startedAt: now }
    if (!liveSeed(seed)) return workspace
    let live = liveCalendarScenario(seed.key, now, seed.zone)
    const saved = sessions[live.id]?.calendar
    let connected = workspace
    if (live.id !== scenario.id) {
      if (saved) live = liveCalendarScenario(saved.key, saved.startedAt, saved.zone)
      connected = openScenario(live, { ...sessions, [live.id]: sessions[live.id] ?? { startBufferMin: settings.bufferMin, actions: [], calendar: seed } },
        settings.bufferMin, race, workspace.sampleId, true)
    }
    const sameEvents = JSON.stringify(connected.current.events) === JSON.stringify(action.events)
    return appendAction(connected, { type: 'sync-calendar', now, events: sameEvents ? undefined : action.events })
  }
  if (action.type === 'load') {
    const next = scenarios.find((s) => s.id === action.scenarioId)
    return next && next.id !== scenario.id ? openScenario(next, sessions, settings.bufferMin, race) : workspace
  }
  if (action.type === 'reset') {
    if (scenario.source === 'google') return workspace
    return openScenario(scenario, { ...sessions, [scenario.id]: undefined }, settings.bufferMin, race)
  }

  if (action.type === 'set-goal') {
    const next = reduce(current, action)
    return next === current ? workspace : { ...workspace, current: next, race: next.race }
  }
  return appendAction(workspace, action)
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
