import { ArrowRight, CircleHelp, Clock3, PencilLine } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { briefingOf } from '../../core/briefing'
import type { Change } from '../../core/engine'
import type { Workout } from '../../core/types'
import { MIN_LONG_MIN, minimumRunMin } from '../../core/rules'
import { taskStatus, taskWorkout } from '../../core/tasks'
import { dayRange, formatHM, localDate, minutesOfDay, parseHM, zonedToInstant, type Interval } from '../../core/time'
import type { WorkoutType } from '../../core/types'
import type { Ui } from '../App'
import { calendarProblemText } from '../state/calendar'
import { changeLabel, eventTitle, range, reasonText, violationText, when, workoutWhen, zoneOfDay } from '../text/describe'
import { fmtDay, fmtTime } from '../text/i18n'
import { travelZone } from '../state/travel'

const PlanExplanation = lazy(() => import('./PlanExplanation').then((module) => ({ default: module.PlanExplanation })))

export function ProposalCard({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t, calendar } = ui
  const p = state.pending!
  const { editing, setEditing } = ui
  const [invalidStart, setInvalidStart] = useState<string | null>(null)
  const original = p.workouts.find((w) => w.id === editing && w.status === 'planned')
  const currentEdit = p.changes.find((change) => change.workoutId === editing && change.after.status === 'planned') ??
    (original ? { workoutId: original.id, before: original, after: original, kind: 'move' as const, reason: { code: 'user-edit' as const } } : undefined)
  const editHeading = useRef<HTMLHeadingElement>(null)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const editingBefore = useRef(false)
  useEffect(() => {
    const isEditing = Boolean(currentEdit)
    if (isEditing !== editingBefore.current) {
      (isEditing ? editHeading : reviewHeading).current?.focus()
      editingBefore.current = isEditing
    }
  }, [currentEdit])

  const today = briefingOf(state, p.workouts, ui.destination?.zone).today?.workout
  const destination = ui.destination
  const localRange = (interval: Interval, zone: string) => {
    const start = localDate(interval.start, zone)
    const end = localDate(interval.end, zone)
    return `${fmtDay(start, lang)} ${fmtTime(interval.start, zone)}–${end !== start ? `${fmtDay(end, lang)} ` : ''}${fmtTime(interval.end, zone)}`
  }
  const blocking = p.violations.filter((v) => v.severity === 'block')
  const blockedCalendar = state.scenario.source === 'google' &&
    (!calendar.status?.calendarConnected || !ui.online || calendar.switching || calendar.mismatched)
  const calendarHint = calendar.switching ? (lang === 'ko' ? '계정 전환이 끝난 뒤 다시 확인해 주세요.' : 'Wait for the account switch to finish.')
    : calendar.problemDetail ? calendarProblemText(calendar.problemDetail, lang)
    : (lang === 'ko' ? '최신 일정을 확인하려면 캘린더 연결을 확인해 주세요.' : 'Check your calendar connection to verify the latest schedule.')
  const applyHint = p.questions.length > 0 ? t.proposal.answerFirst : blocking.length > 0 ? t.proposal.fixFirst
    : p.intent?.kind === 'restore' && !ui.online ? (lang === 'ko' ? '연결한 뒤 최신 일정을 확인해야 복구할 수 있어요.' : 'Reconnect to verify the schedule before restoring.')
    : p.editTarget && p.changes.length === 0 ? (lang === 'ko' ? '변경하려는 운동을 먼저 편집해 주세요.' : 'Edit a workout to create a change.')
    : blockedCalendar ? calendarHint : null
  const visibleTasks = state.tasks.filter((task) => !state.preparation || task.result !== 'done')
  const totalMin = (workouts: Workout[]) => workouts.reduce((total, workout) => total + (workout.status === 'dropped' ? 0 : workout.durationMin), 0)
  function startEditing(id: string | null) {
    setInvalidStart(null)
    setEditing(id)
  }

  return (
    <section id="proposal" className="card proposal" aria-labelledby="proposal-title" tabIndex={-1}>
      <h2 id="proposal-title" className="visually-hidden" ref={reviewHeading} tabIndex={-1}>{t.proposal.title}</h2>
      {currentEdit ? <div className="edit-heading">
        <h3 tabIndex={-1} ref={editHeading}>{lang === 'ko' ? '운동을 내 일정에 맞춰요' : 'Fit the workout to your schedule'}</h3>
        <p className="muted small">{lang === 'ko' ? '편집한 내용은 제안에만 반영해요.' : 'Your edits update the proposal preview.'}</p>
      </div> : p.edited && !p.intent && <p><span className="pill accent">{t.proposal.edited}</span></p>}
      {p.intent && <p className="extra-proposal-total"><strong>{lang === 'ko' ? '주간 운동 시간' : 'Weekly running time'}</strong> · {totalMin(state.plan.workouts) === totalMin(p.workouts)
        ? `${t.min(totalMin(p.workouts))} (${lang === 'ko' ? '그대로' : 'unchanged'})` : `${t.min(totalMin(state.plan.workouts))} → ${t.min(totalMin(p.workouts))}`}</p>}

      {(p.changes.length > 0 || currentEdit) && (
        <ul className="changes">
          {(currentEdit ? [currentEdit] : p.changes).map((c) => (
            <ChangeRow key={c.workoutId} ui={ui} change={c} editing={currentEdit?.workoutId === c.workoutId}
              onEdit={() => startEditing(c.workoutId)} invalidStart={invalidStart} onInvalidStart={setInvalidStart} />
          ))}
        </ul>
      )}

      {!currentEdit && state.scenario.source === 'google' && calendar.status?.aiConfigured && !blockedCalendar &&
        p.changes.length > 0 && blocking.length === 0 && (
          <Suspense fallback={<p className="muted small" role="status">{lang === 'ko' ? '설명 도구를 불러오는 중이에요.' : 'Loading explanation tools…'}</p>}>
            <PlanExplanation key={JSON.stringify([lang, p.signature, p.reasons])} ui={ui} />
          </Suspense>
        )}

      {p.violations.length > 0 && (
        <ul className="violations">
          {p.violations.map((v, i) => (
            <li key={`${v.code}-${v.workoutId}-${i}`} className={v.severity}>
              {violationText(state, lang, v)}
            </li>
          ))}
        </ul>
      )}

      {p.questions.map((q) => {
        const displayZone = travelZone(ui.trips, destination, q.block.start)
        const r = displayZone ? localRange(q.block, displayZone) : when(state, lang, q.dayId, q.block.start, range(state, q.dayId, q.block))
        const tentative = q.kind === 'tentative-event'
        const event = tentative && state.scenario.source === 'google' ? state.events.find((e) => e.id === q.eventId) : undefined
        const zone = zoneOfDay(state, q.dayId)
        const eventTime = event && (displayZone ? localRange(event, displayZone) : localDate(event.start, zone) === localDate(event.end, zone)
          ? when(state, lang, localDate(event.start, zone), event.start, range(state, q.dayId, event))
          : `${when(state, lang, localDate(event.start, zone), event.start)} – ${when(state, lang, localDate(event.end, zone), event.end)}`)
        const question = eventTime ? t.calendar.tentativeQuestion(eventTime, r)
          : tentative ? t.proposal.askTentative(eventTitle(state, lang, q.eventId), r) : t.proposal.askOutside(r)
        return (
          <div key={q.id} className="question">
            <p className="question-label"><CircleHelp size={17} aria-hidden="true" />{t.proposal.question}</p>
            <p>{question}</p>
            <div className="row">
              <button type="button" className="secondary" onClick={() => dispatch({ type: 'answer', questionId: q.id, free: true })}>
                {tentative ? t.proposal.tentativeFree : t.proposal.outsideYes}
              </button>
              <button type="button" className="secondary" onClick={() => dispatch({ type: 'answer', questionId: q.id, free: false })}>
                {tentative ? t.proposal.tentativeBusy : t.proposal.outsideNo}
              </button>
            </div>
          </div>
        )
      })}

      {visibleTasks.length > 0 && (
        <div className="task-effects">
          <h3>{t.proposal.taskEffect}</h3>
          <ul>
            {visibleTasks.map((task) => {
              const status = taskStatus(task, p.workouts, state.now)
              const before = taskStatus(task, state.plan.workouts, state.now)
              const accepted = taskWorkout(task, state.plan.workouts, state.now)
              const carrier = taskWorkout(task, p.workouts, state.now)
              const whenText = carrier ? workoutWhen(state, lang, carrier, travelZone(ui.trips, destination, carrier.start)) : ''
              const statusText = status === 'open' && task.result === 'not-done' ? t.tasks.notDone : t.tasks.status[status](whenText)
              return (
                <li key={task.id} className={`task-${status}`}>
                  <strong>{t.tasks.kind[task.kind]}</strong>
                  {state.preparation && before !== status && <p className="muted small">{t.tasks.accepted} · {t.tasks.status[before](accepted ? workoutWhen(state, lang, accepted, travelZone(ui.trips, destination, accepted.start)) : '')}</p>}
                  <p className="small">{state.preparation && `${t.tasks.proposed} · `}{statusText}</p>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="proposal-footer">
        {applyHint && <p id="apply-hint" className="muted small">{applyHint}</p>}
        {p.intent?.kind === 'restore' && ui.restoreChecking && <p role="status" className="muted small">{lang === 'ko' ? '최신 계획과 일정을 확인하고 있어요.' : 'Checking the latest plan and schedule…'}</p>}
        {p.intent?.kind === 'restore' && ui.restoreAccountError && <p role="alert" className="muted small">{lang === 'ko' ? '계정의 최신 계획을 확인하지 못했어요. 계정 동기화 상태를 확인하고 다시 시도해 주세요.' : 'Could not verify the latest account plan. Check account sync and try again.'}</p>}
        {applyHint && blockedCalendar && !calendar.switching &&
          <button type="button" className="link" onClick={() => ui.navigate('connection')}>{lang === 'ko' ? '연결 상태' : 'Connection status'}</button>}
        {currentEdit ? <button type="button" className="primary" disabled={invalidStart !== null} onClick={() => startEditing(null)}>{lang === 'ko' ? '편집한 제안 보기' : 'Review edited proposal'}<ArrowRight size={17} aria-hidden="true" /></button> : <button type="button" className="primary" disabled={applyHint !== null || ui.restoreChecking || (state.scenario.source === 'google' && calendar.syncing)} aria-describedby={applyHint ? 'apply-hint' : undefined} onClick={() => dispatch({ type: 'apply', proposalId: p.id })}>
          {p.intent?.kind === 'restore' ? (lang === 'ko' ? '복구안 적용하기' : 'Apply restoration') : t.proposal.apply}<ArrowRight size={17} aria-hidden="true" />
        </button>}
        <div className="actions">
          {today && !p.intent && (
            <button type="button" onClick={() => dispatch({ type: 'rest-today', workoutId: destination ? today.id : undefined })}>
              {t.proposal.rest}
            </button>
          )}
          {!currentEdit && <button type="button" onClick={() => dispatch({ type: 'dismiss' })}>
            {t.proposal.dismiss}
          </button>}
        </div>
      </div>
    </section>
  )
}

function ChangeRow({ ui, change: c, editing, onEdit, invalidStart, onInvalidStart }: {
  ui: Ui
  change: Change
  editing: boolean
  onEdit: () => void
  invalidStart: string | null
  onInvalidStart: (value: string | null) => void
}) {
  const { state, dispatch, lang, t } = ui
  const type = c.after.status === 'dropped' && c.before ? c.before.type : c.after.type
  const editable = c.after.status === 'planned' && c.after.start !== null && c.after.dayId !== null
  const zone = editable ? zoneOfDay(state, c.after.dayId!) : ''
  const localZone = travelZone(ui.trips, ui.destination, c.after.start)
  const beforeZone = c.before && travelZone(ui.trips, ui.destination, c.before.start)
  const displayZone = localZone ?? zone
  const displayedDay = editable ? localDate(c.after.start!, displayZone) : ''
  const durations: number[] = []
  for (let d = minimumRunMin(state.scenario.profile, c.after.type); d <= Math.max(c.after.plannedDurationMin, c.after.durationMin) + 15; d += 5) durations.push(d)
  if (!durations.includes(c.after.durationMin)) durations.unshift(c.after.durationMin)
  const dates = state.scenario.days.filter((day) => dayRange(day.id, day.zone).end > state.now)
  // The editor opens on the accepted workout; until something is changed there is no before and after to compare.
  const untouched = c.before === c.after

  function updateStart(value: string) {
    if (!/^\d{2}:\d{2}$/.test(value)) {
      onInvalidStart(value)
      return
    }
    const minute = parseHM(value)
    const instant = zonedToInstant(displayedDay, minute, displayZone)
    const planMinute = minutesOfDay(instant, zone)
    // The planner edits time within the workout's existing day. Reject wall-clock gaps and
    // a repeated time if the planner would resolve it to a different instant.
    if (minutesOfDay(instant, displayZone) !== minute || localDate(instant, zone) !== c.after.dayId ||
        zonedToInstant(c.after.dayId, planMinute, zone) !== instant) {
      onInvalidStart(value)
      return
    }
    onInvalidStart(null)
    dispatch({ type: 'edit', workoutId: c.workoutId, startMin: planMinute })
  }

  return (
    <li className={`change change-${c.kind}`}>
      <div className="change-head">
        <span className={`badge type-${type}`}>{t.workout[type]}</span>
        {!untouched && <span className="change-kind">{changeLabel(lang, c)}</span>}
        {editable && !editing && !state.pending?.intent && (
          <button type="button" className="link" onClick={onEdit}>
            <PencilLine size={13} aria-hidden="true" />{t.proposal.edit}
          </button>
        )}
      </div>
      <div className="change-times">
        {c.before && !untouched && <div className="before"><span>{t.week.accepted}</span><span>{c.kind === 'convert' && `${t.workout[c.before.type]} · `}{workoutWhen(state, lang, c.before, beforeZone ?? undefined)}</span></div>}
        <div className="after"><span>{untouched ? t.week.accepted : t.week.proposed}</span><span>{c.kind === 'convert' && `${t.workout[c.after.type]} · `}{workoutWhen(state, lang, c.after, localZone)}</span></div>
      </div>
      {!untouched && <p className="reason">{reasonText(state, lang, c.reason)}</p>}
      {editable && editing && (
        <div className="editor">
          <label>
            {lang === 'ko' ? '운동 날짜' : 'Workout date'}
            <select value={c.after.dayId!} onChange={(e) => {
              onInvalidStart(null)
              dispatch({ type: 'edit', workoutId: c.workoutId, dayId: e.target.value })
            }}>
              {dates.map((day) => <option key={day.id} value={day.id}>{fmtDay(day.id, lang)}</option>)}
            </select>
          </label>
          <label>
            {lang === 'ko' ? '운동 종류' : 'Workout type'}
            <select value={c.after.type} onChange={(e) => {
              if (e.target.value === 'rest') dispatch({ type: 'rest-today', workoutId: c.workoutId })
              else dispatch({ type: 'edit', workoutId: c.workoutId, workoutType: e.target.value as WorkoutType })
            }}>
              {(Object.keys(t.workout) as WorkoutType[]).map((kind) => <option key={kind} value={kind}>{t.workout[kind]}</option>)}
              <option value="rest">{lang === 'ko' ? '휴식' : 'Rest'}</option>
            </select>
          </label>
          <label>
            {t.proposal.start}{localZone && ` · ${fmtDay(displayedDay, lang)}`}
            <input
              type="time"
              step={300}
              value={invalidStart ?? formatHM(minutesOfDay(c.after.start!, displayZone))}
              aria-invalid={invalidStart !== null}
              aria-describedby={invalidStart !== null ? 'proposal-start-error' : undefined}
              onChange={(e) => updateStart(e.target.value)}
            />
          </label>
          <label>
            {t.proposal.length}
            <select
              value={c.after.durationMin}
              onChange={(e) => dispatch({ type: 'edit', workoutId: c.workoutId, durationMin: Number(e.target.value) })}
            >
              {durations.map((d) => (
                <option key={d} value={d}>
                  {t.min(d)}
                </option>
              ))}
            </select>
          </label>
          {(c.after.type === 'long' || (c.after.plannedType === 'long' && c.after.type === 'easy')) && <p className="editor-total muted small">{c.after.type === 'long'
            ? (lang === 'ko' ? `${t.workout.long}은 ${t.min(MIN_LONG_MIN)}부터예요. 더 짧게 고르면 ${t.workout.easy}으로 바뀌어요.` : `A long run starts at ${t.min(MIN_LONG_MIN)}. Anything shorter becomes an easy run.`)
            : (lang === 'ko' ? `${t.min(MIN_LONG_MIN)}보다 짧아서 ${t.workout.easy}으로 바꿨어요.` : `Shorter than ${t.min(MIN_LONG_MIN)}, so this is now an easy run.`)}</p>}
          <p className="editor-total muted"><Clock3 size={16} aria-hidden="true" />
            {lang === 'ko' ? `총 ${c.after.durationMin + state.settings.bufferMin}분 · 준비·정리 ${state.settings.bufferMin}분 포함` : `${c.after.durationMin + state.settings.bufferMin} min total · ${state.settings.bufferMin} min for prep and cleanup`}</p>
          {invalidStart !== null && <div className="editor-total">
            <p id="proposal-start-error" role="alert">{lang === 'ko' ? '기존 운동 날짜 안에서 변경할 수 있는 시작 시간을 입력해 주세요.' : 'Enter a valid start time within the workout’s assigned day.'}</p>
            <button type="button" className="link" onClick={() => onInvalidStart(null)}>{lang === 'ko' ? '제안 시간 되돌리기' : 'Restore proposed time'}</button>
          </div>}
        </div>
      )}
    </li>
  )
}
