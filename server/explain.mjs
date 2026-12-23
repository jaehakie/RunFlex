const WORKOUTS = new Set(['easy', 'recovery', 'long', 'tempo', 'intervals'])
const CHANGES = new Set(['move', 'resize', 'move-resize', 'convert', 'drop', 'restore', 'add'])
const REASONS = new Set(['conflict', 'race-date', 'swap', 'filler', 'opportunity', 'user-edit', 'rest-chosen', 'high-effort', 'fatigue', 'preferences', 'quick-time', 'restore-plan'])
const TASKS = new Set(['fueling-rehearsal', 'late-run-check'])
const TASK_STATUS = new Set(['open', 'scheduled', 'ran', 'done'])
const CONTEXT = new Set(['exam', 'work', 'travel', 'fatigue', 'sleep'])
const QUESTIONS = new Set(['tentative-event', 'outside-preferred'])

const validWorkout = (value) => value === null || (value && WORKOUTS.has(value.type) &&
  Number.isInteger(value.minutes) && value.minutes > 0 && value.minutes <= 1440)

export function verifiedFacts(data) {
  if (!data || !['ko', 'en'].includes(data.lang) || typeof data.needsConfirmation !== 'boolean' ||
      !Array.isArray(data.changes) || !data.changes.length || data.changes.length > 12 ||
      !Array.isArray(data.tasks) || data.tasks.length > 2) return null
  if (data.context !== undefined && (!Array.isArray(data.context) || data.context.length > CONTEXT.size ||
      data.context.some((tag) => !CONTEXT.has(tag)))) return null
  if (data.questions !== undefined && (!Array.isArray(data.questions) || data.questions.length > QUESTIONS.size ||
      data.questions.some((kind) => !QUESTIONS.has(kind)) || Boolean(data.questions.length) !== data.needsConfirmation)) return null
  if (!data.changes.every((c) => c && CHANGES.has(c.kind) && REASONS.has(c.reason) &&
      validWorkout(c.before) && validWorkout(c.after) && (c.before !== null || c.after !== null)) ||
      !data.tasks.every((t) => t && TASKS.has(t.kind) && TASK_STATUS.has(t.before) && TASK_STATUS.has(t.after))) return null
  const workout = (w) => w && { type: w.type, minutes: w.minutes }
  return {
    lang: data.lang,
    needsConfirmation: data.needsConfirmation,
    changes: data.changes.map(({ kind, reason, before, after }) => ({ kind, reason, before: workout(before), after: workout(after) })),
    tasks: data.tasks.map(({ kind, before, after }) => ({ kind, before, after })),
    ...(data.context?.length ? { context: [...new Set(data.context)] } : {}),
    ...(data.questions?.length ? { questions: [...new Set(data.questions)] } : {}),
  }
}

export async function explainPlan(facts, { apiKey, model }, fetcher) {
  const response = await fetcher('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      model, store: false, max_output_tokens: 500,
      instructions: [
        'Explain an already checked running-plan proposal, using only the supplied facts.',
        'Write one or two short sentences in Korean (해요체) for ko, or English for en.',
        'Use qualitative descriptions. Never include dates, clock times, numbers, names, links, medical advice, or invented workout or calendar details.',
        'The proposal has not been applied. If it needs confirmation, do not imply that its slots are confirmed.',
        'Explain whether a supplied question concerns an uncertain event or time outside the preferred schedule. Never answer it for the runner.',
        'Context tags are optional user-approved hints. Do not derive new schedule details or health conclusions from them.',
        'Mention changed race preparation only if it follows from the given task statuses.',
      ].join(' '),
      input: JSON.stringify(facts),
      text: { format: { type: 'json_schema', name: 'plan_explanation', strict: true, schema: {
        type: 'object', properties: { explanation: { type: 'string' } }, required: ['explanation'], additionalProperties: false,
      } } },
    }),
  })
  if (!response.ok) return null
  const body = await response.json()
  if (body.status !== 'completed' || !Array.isArray(body.output)) return null
  const content = body.output.filter((item) => item.type === 'message').flatMap((item) => item.content ?? [])
  if (content.some((item) => item.type === 'refusal')) return null
  try {
    const { explanation } = JSON.parse(content.find((item) => item.type === 'output_text')?.text ?? '')
    const text = typeof explanation === 'string' && explanation.trim()
    return text && text.length <= 300 && !/[\p{N}<>\r\n]|https?:|www\./iu.test(text) ? text : null
  } catch {
    return null
  }
}
