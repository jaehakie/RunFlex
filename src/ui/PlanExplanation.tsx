import { useEffect, useRef, useState } from 'react'
import { taskStatus } from '../core/tasks'
import type { Workout } from '../core/types'
import type { Ui } from './App'
import { integrationJson } from './calendar'

const workout = (w: Workout | null) => w && w.status !== 'dropped' ? { type: w.type, minutes: w.durationMin } : null

export function PlanExplanation({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const proposal = state.pending!
  const copy = t.calendar
  const [result, setResult] = useState<{ pending: boolean; explanation?: string; failed?: boolean }>({ pending: false })
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function ask() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setResult({ pending: true })
    try {
      const response = await integrationJson<{ explanation: string }>('/api/explain', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({
          lang, needsConfirmation: proposal.questions.length > 0,
          changes: proposal.changes.map((c) => ({ kind: c.kind, reason: c.reason.code, before: workout(c.before), after: workout(c.after) })),
          tasks: state.tasks.map((task) => ({ kind: task.kind, before: taskStatus(task, state.plan.workouts), after: taskStatus(task, proposal.workouts) })),
        }),
      })
      if (!controller.signal.aborted) setResult({ pending: false, explanation: response.explanation })
    } catch {
      if (!controller.signal.aborted) setResult({ pending: false, failed: true })
    } finally { request.current = null }
  }

  return (
    <section className="question" aria-label={copy.aiLabel}>
      {result.explanation ? (
        <><h3>{copy.aiLabel}</h3><p role="status">{result.explanation}</p></>
      ) : (
        <>
          <p className="small muted">{copy.aiDisclosure}</p>
          {result.failed && <p role="status">{copy.aiFailed}</p>}
          <button type="button" className="link" disabled={result.pending} onClick={() => { void ask() }}>
            {result.pending ? copy.aiLoading : copy.aiButton}
          </button>
        </>
      )}
    </section>
  )
}
