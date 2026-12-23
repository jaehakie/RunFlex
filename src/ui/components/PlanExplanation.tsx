import { useEffect, useRef, useState } from 'react'
import { taskStatus } from '../../core/tasks'
import type { Workout } from '../../core/types'
import type { Ui } from '../App'
import { integrationJson } from '../state/calendar'
import { reasonText } from '../text/describe'
import { checkInContext } from '../../data/explanationContext'

const workout = (w: Workout | null) => w && w.status !== 'dropped' ? { type: w.type, minutes: w.durationMin } : null

export function PlanExplanation({ ui }: { ui: Ui }) {
  const { state, lang, t, calendar } = ui
  const proposal = state.pending!
  const copy = t.calendar
  const [result, setResult] = useState<{ pending: boolean; explanation?: string; failed?: boolean; calendarContextUsed?: boolean }>({ pending: false })
  const [includeNotes, setIncludeNotes] = useState(false)
  const [includeCalendar, setIncludeCalendar] = useState(false)
  const request = useRef<AbortController | null>(null)
  const ko = lang === 'ko'
  const related = new Set([
    ...proposal.changes.map(({ reason }) => reason.eventId),
    ...proposal.questions.flatMap((question) => question.kind === 'tentative-event' ? [question.eventId] : []),
  ])
  const snapshot = calendar.snapshot
  const linked = calendar.freshness === 'current' && snapshot?.contextKey &&
    state.scenario.id === `google-${snapshot.key}-${state.scenario.days[0]?.id}`
    ? snapshot.events.filter(({ id, start, end, status }) => related.has(id) && /^[a-f0-9]{24}$/.test(id) &&
        state.events.some((event) => event.id === id && event.start === start && event.end === end && event.status === status))
      .slice(0, 6).map(({ id }) => id) : []
  const tags = checkInContext(state.history.at(-1)?.note)
  const labels = ko ? { fatigue: '피로', sleep: '수면' } : { fatigue: 'fatigue', sleep: 'sleep' }
  useEffect(() => {
    setResult({ pending: false })
    setIncludeNotes(false)
    setIncludeCalendar(false)
    return () => { request.current?.abort(); request.current = null }
  }, [proposal.signature, lang])

  async function ask() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setResult({ pending: true })
    try {
      const response = await integrationJson<{ explanation: string; calendarContextUsed?: boolean }>('/api/explain', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({
          lang, needsConfirmation: proposal.questions.length > 0,
          questions: [...new Set(proposal.questions.map((question) => question.kind))],
          ...(includeNotes && tags.length ? { context: tags } : {}),
          ...(includeCalendar && snapshot?.contextKey && linked.length ? {
            calendarContext: { consent: true, snapshot: snapshot.contextKey, eventIds: linked },
          } : {}),
          changes: proposal.changes.map((c) => ({ kind: c.kind, reason: c.reason.code, before: workout(c.before), after: workout(c.after) })),
          tasks: state.tasks.filter((task) => !state.preparation || task.result !== 'done').map((task) => ({
            kind: task.kind, before: taskStatus(task, state.plan.workouts, state.now), after: taskStatus(task, proposal.workouts, state.now),
          })),
        }),
      })
      if (!controller.signal.aborted) setResult({ pending: false, explanation: response.explanation, calendarContextUsed: response.calendarContextUsed })
    } catch {
      if (!controller.signal.aborted) setResult({ pending: false, failed: true })
    } finally { if (request.current === controller) request.current = null }
  }

  return (
    <section className="question" aria-label={copy.aiLabel}>
      {result.explanation ? (
        <><h3>{copy.aiLabel}</h3><p role="status">{result.explanation}</p>
          {result.calendarContextUsed === false && <p className="muted small">{ko ? '관련 일정의 분류 태그를 확인하지 못해 기본 정보로 설명했어요.' : 'The explanation uses plan details because no related calendar category was available.'}</p>}
        </>
      ) : (
        <>
          <p className="small muted">{copy.aiDisclosure}</p>
          {linked.length > 0 && <label className="prep-choice"><input type="checkbox" checked={includeCalendar} disabled={result.pending}
            onChange={(event) => setIncludeCalendar(event.target.checked)} /><span>{ko ? '이 설명에 관련 Google 일정의 분류 태그 사용' : 'Use categories from related Google events for this explanation'}
            <small className="muted">{ko ? 'RunFlex가 관련 일정 제목을 읽어 시험·업무·여행 중 해당하는 태그만 OpenAI에 보내요.' : 'RunFlex reads related event titles and sends OpenAI only matching exam, work, or travel tags.'}</small></span></label>}
          {tags.length > 0 && <label className="prep-choice"><input type="checkbox" checked={includeNotes} disabled={result.pending}
            onChange={(event) => setIncludeNotes(event.target.checked)} /><span>{ko ? '이 설명에 체크인 메모 태그 보내기' : 'Include check-in note tags for this explanation'}
            <small className="muted">{tags.map((tag) => labels[tag]).join(' · ')}</small></span></label>}
          {result.failed && <div role="status"><p>{copy.aiFailed}</p><ul className="plain">{proposal.changes.map((change) =>
            <li key={change.workoutId}>{reasonText(state, lang, change.reason)}</li>)}</ul></div>}
          <button type="button" className="link" disabled={result.pending} onClick={() => { void ask() }}>
            {result.pending ? copy.aiLoading : copy.aiButton}
          </button>
        </>
      )}
    </section>
  )
}
