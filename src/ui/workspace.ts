import { isRaceGoal } from '../core/checkIn'
import { DEFAULT_SETTINGS, initState, reduce, type Action, type AppState, type Scenario } from '../core/engine'
import type { RaceGoal } from '../core/types'
import { scenarios } from '../data/scenarios'

export const WORKSPACE_KEY = 'runflex.workspace'
const VERSION = 1

type SessionAction = Exclude<Action, { type: 'reset' | 'set-goal' }>

interface Journal {
  startBufferMin: number
  actions: SessionAction[]
}

interface SavedWorkspace {
  version: typeof VERSION
  scenarioId: string
  bufferMin: number
  race: RaceGoal | null
  sessions: Partial<Record<string, Journal>>
}

export interface Workspace {
  current: AppState
  race: RaceGoal | null
  sessions: SavedWorkspace['sessions']
}

export type WorkspaceAction = Action | { type: 'load'; scenarioId: string }

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validBuffer(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value % 5 === 0
}

function isSessionAction(value: unknown): value is SessionAction {
  if (!record(value)) return false
  switch (value.type) {
    case 'play-step':
    case 'advance-day':
    case 'dismiss':
    case 'review':
    case 'rest-today':
      return true
    case 'apply':
      return value.proposalId === undefined || typeof value.proposalId === 'string'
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
  for (const { id } of scenarios) {
    const journal = data.sessions[id]
    if (record(journal) && validBuffer(journal.startBufferMin) && Array.isArray(journal.actions) && journal.actions.every(isSessionAction)) {
      sessions[id] = { startBufferMin: journal.startBufferMin, actions: journal.actions }
    }
  }
  return {
    version: VERSION,
    scenarioId: typeof data.scenarioId === 'string' ? data.scenarioId : '',
    bufferMin: data.bufferMin,
    race: isRaceGoal(data.race) ? data.race : null,
    sessions,
  }
}

/** Save runner decisions in order so proposal validation is replayed on reload. */
function openScenario(
  scenario: Scenario,
  sessions: Workspace['sessions'],
  bufferMin: number,
  race: RaceGoal | null,
): Workspace {
  const journal = sessions[scenario.id] ?? { startBufferMin: bufferMin, actions: [] }
  const initial = initState(scenario, { bufferMin: journal.startBufferMin }, race ?? scenario.profile.race)
  const current = journal.actions.reduce(reduce, initial)
  const workspace = { current, race, sessions: { ...sessions, [scenario.id]: journal } }
  return current.settings.bufferMin === bufferMin ? workspace : updateWorkspace(workspace, { type: 'set-buffer', bufferMin })
}

export function loadWorkspace(): Workspace {
  try {
    const saved = readSaved(localStorage)
    if (saved) {
      const scenario = scenarios.find((s) => s.id === saved.scenarioId) ?? scenarios[0]!
      return openScenario(scenario, saved.sessions, saved.bufferMin, saved.race)
    }
  } catch {
    // A blocked or corrupt storage area should still allow the sample to run.
  }
  return openScenario(scenarios[0]!, {}, DEFAULT_SETTINGS.bufferMin, null)
}

export function saveWorkspace(workspace: Workspace): boolean {
  const { current, race, sessions } = workspace
  const saved: SavedWorkspace = {
    version: VERSION,
    scenarioId: current.scenario.id,
    bufferMin: current.settings.bufferMin,
    race,
    sessions,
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
  if (action.type === 'load') {
    const next = scenarios.find((s) => s.id === action.scenarioId)
    return next && next.id !== scenario.id ? openScenario(next, sessions, settings.bufferMin, race) : workspace
  }
  if (action.type === 'reset') {
    return openScenario(scenario, { ...sessions, [scenario.id]: undefined }, settings.bufferMin, race)
  }

  const next = reduce(current, action)
  if (next === current) return workspace
  if (action.type === 'set-goal') return { ...workspace, current: next, race: next.race }

  const journal = sessions[scenario.id]!
  return {
    ...workspace,
    current: next,
    sessions: { ...sessions, [scenario.id]: { ...journal, actions: [...journal.actions, action] } },
  }
}
