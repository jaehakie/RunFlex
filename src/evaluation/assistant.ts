/** Explicit, optional comparison against a general-purpose model with a read-only sample calendar tool. */
import type { AppState } from '../core/engine'
import type { WorkoutType } from '../core/types'
import { bufferSplit } from '../core/workouts'

export interface Suggestion {
  changes: { id: string; day: string | null; start: number | null; minutes: number; type: WorkoutType }[]
  openTasks: string[]
  askAbout: string[]
}

const schema = {
  type: 'object', additionalProperties: false, required: ['changes', 'openTasks', 'askAbout'], properties: {
    changes: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['id', 'day', 'start', 'minutes', 'type'],
      properties: { id: { type: 'string' }, day: { type: ['string', 'null'] }, start: { type: ['integer', 'null'] },
        minutes: { type: 'integer' }, type: { enum: ['easy', 'recovery', 'long', 'tempo', 'intervals'] } },
    } },
    openTasks: { type: 'array', items: { type: 'string' } }, askAbout: { type: 'array', items: { type: 'string' } },
  },
}

export async function askAssistant(state: AppState, apiKey: string, model: string): Promise<Suggestion> {
  const tool = { type: 'function', name: 'read_calendar', description: 'Read current fictional calendar intervals with UTC epoch milliseconds.',
    strict: true, parameters: { type: 'object', additionalProperties: false, properties: {}, required: [] } }
  const payload = {
    model, store: false, max_output_tokens: 2200, tools: [tool], parallel_tool_calls: false,
    instructions: `Suggest an update for this fictional runner. Calendar changes are reflected in read_calendar. Keep completed workouts. Preserve race goal and track all race tasks even when no suitable run fits. Reserve the supplied prep and cleanup durations in addition to the run. Stay within daily training hours, one run per local day, one long run per week, no adjacent tempo, interval or long days. Runs must be at least 20 min, long runs at least 60 min, and none may exceed the longest recent run by more than 10% or 5 min, whichever is greater. Respect busy events and prior answers. Ask before using a tentative event or a time outside the preferred windows, unless already confirmed. When a workout log has a recoveryTargetId, ease that workout. Restore open prep tasks when capacity returns. Return proposed changes only. For a dropped run set both day and start to null. A start is UTC epoch milliseconds. openTasks lists task IDs that have no suitable run after the changes. askAbout lists tentative event IDs or workout IDs for outside-preferred times. Nothing is applied on your behalf.`,
    text: { format: { type: 'json_schema', name: 'running_proposal', strict: true, schema } },
  }
  async function call(input: unknown[], tool_choice: 'required' | 'none') {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(40_000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, input, tool_choice }),
    })
    if (!response.ok) throw new Error(`Assistant API returned HTTP ${response.status}`)
    return response.json()
  }
  const input = [{ role: 'user', content: JSON.stringify({ now: state.now, goal: state.race, profile: state.scenario.profile,
    days: state.scenario.days, buffer: bufferSplit(state.settings.bufferMin), answers: state.answers, workouts: state.plan.workouts,
    history: state.history, tasks: state.tasks }) }]
  const first = await call(input, 'required')
  const request = first.output?.find((item: { type: string }) => item.type === 'function_call')
  if (request?.name !== tool.name) throw new Error('Assistant did not read the calendar')
  const second = await call([...input, ...first.output, { type: 'function_call_output', call_id: request.call_id,
    output: JSON.stringify(state.events) }], 'none')
  const message = second.output?.find((item: { type: string }) => item.type === 'message')
  const text = message?.content?.find((item: { type: string }) => item.type === 'output_text')?.text
  if (!text) throw new Error('Assistant returned no structured proposal')
  return JSON.parse(text) as Suggestion
}
