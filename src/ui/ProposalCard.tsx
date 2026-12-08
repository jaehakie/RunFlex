import { ArrowRight, CircleHelp, GitCompareArrows, PencilLine } from 'lucide-react'
import { useState } from 'react'
import { briefingOf } from '../core/briefing'
import type { Change } from '../core/engine'
import { MIN_RUN_MIN } from '../core/rules'
import { taskStatus } from '../core/tasks'
import { formatHM, localDate, minutesOfDay, parseHM, type Interval } from '../core/time'
import type { Ui } from './App'
import { changeLabel, eventTitle, range, reasonText, violationText, when, workoutWhen, zoneOfDay } from './describe'
import { PlanExplanation } from './PlanExplanation'
import { fmtDay, fmtTime } from './i18n'

export function ProposalCard({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t, calendar } = ui
  const p = state.pending!
  const [editing, setEditing] = useState<string | null>(null)

  const today = briefingOf(state, p.workouts, ui.destination?.zone).today?.workout
  const destination = ui.destination
  const localRange = (interval: Interval) => {
    const zone = destination!.zone
    const start = localDate(interval.start, zone)
    const end = localDate(interval.end, zone)
    return `${fmtDay(start, lang)} ${fmtTime(interval.start, zone)}–${end !== start ? `${fmtDay(end, lang)} ` : ''}${fmtTime(interval.end, zone)}`
  }
  const blocking = p.violations.filter((v) => v.severity === 'block')
  const applyHint = p.questions.length > 0 ? t.proposal.answerFirst : blocking.length > 0 ? t.proposal.fixFirst : null

  return (
    <section id="proposal" className="card proposal" aria-labelledby="proposal-title" tabIndex={-1}>
      <div className="card-head">
        <div className="section-heading">
          <div className="section-icon coral"><GitCompareArrows size={20} aria-hidden="true" /></div>
          <h2 id="proposal-title">{t.proposal.title}</h2>
        </div>
        {p.edited && <span className="pill">{t.proposal.edited}</span>}
      </div>
      <p className="muted small">{t.proposal.intro}</p>

      {p.changes.length > 0 && (
        <ul className="changes">
          {p.changes.map((c) => (
            <ChangeRow key={c.workoutId} ui={ui} change={c} editing={editing === c.workoutId} onEdit={setEditing} />
          ))}
        </ul>
      )}

      {state.scenario.source === 'google' && calendar.status?.aiConfigured && calendar.status.calendarConnected &&
        p.changes.length > 0 && blocking.length === 0 && (
          <PlanExplanation key={JSON.stringify([lang, p.signature, p.reasons])} ui={ui} />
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
        const r = destination ? localRange(q.block) : when(state, lang, q.dayId, q.block.start, range(state, q.dayId, q.block))
        const tentative = q.kind === 'tentative-event'
        const event = tentative && state.scenario.source === 'google' ? state.events.find((e) => e.id === q.eventId) : undefined
        const zone = zoneOfDay(state, q.dayId)
        const eventTime = event && (destination ? localRange(event) : localDate(event.start, zone) === localDate(event.end, zone)
          ? when(state, lang, localDate(event.start, zone), event.start, range(state, q.dayId, event))
          : `${when(state, lang, localDate(event.start, zone), event.start)} – ${when(state, lang, localDate(event.end, zone), event.end)}`)
        const question = eventTime ? t.calendar.tentativeQuestion(eventTime, r)
          : tentative ? t.proposal.askTentative(eventTitle(state, lang, q.eventId), r) : t.proposal.askOutside(r)
        return (
          <div key={q.id} className="question">
            <p className="question-label"><CircleHelp size={17} aria-hidden="true" />{t.proposal.question}</p>
            <p>{question}</p>
            <div className="row">
              <button type="button" onClick={() => dispatch({ type: 'answer', questionId: q.id, free: true })}>
                {tentative ? t.proposal.tentativeFree : t.proposal.outsideYes}
              </button>
              <button type="button" onClick={() => dispatch({ type: 'answer', questionId: q.id, free: false })}>
                {tentative ? t.proposal.tentativeBusy : t.proposal.outsideNo}
              </button>
            </div>
          </div>
        )
      })}

      {state.tasks.length > 0 && (
        <div className="task-effects">
          <h3>{t.proposal.taskEffect}</h3>
          <ul>
            {state.tasks.map((task) => {
              const status = taskStatus(task, p.workouts)
              const carrier = p.workouts.find((w) => w.id === task.workoutId)
              const whenText = carrier ? workoutWhen(state, lang, carrier, ui.destination?.zone) : ''
              const statusText = status === 'open' && task.result === 'not-done' ? t.tasks.notDone : t.tasks.status[status](whenText)
              return (
                <li key={task.id} className={`task-${status}`}>
                  <strong>{t.tasks.kind[task.kind]}</strong> {statusText}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="proposal-footer">
        {applyHint && <p id="apply-hint" className="muted small">{applyHint}</p>}
        <button type="button" className="primary" disabled={applyHint !== null || (state.scenario.source === 'google' && calendar.syncing)} aria-describedby={applyHint ? 'apply-hint' : undefined} onClick={() => dispatch({ type: 'apply', proposalId: p.id })}>
          {t.proposal.apply}<ArrowRight size={17} aria-hidden="true" />
        </button>
        <div className="actions">
          {today && (
            <button type="button" onClick={() => dispatch({ type: 'rest-today', workoutId: destination ? today.id : undefined })}>
              {t.proposal.rest}
            </button>
          )}
          <button type="button" onClick={() => dispatch({ type: 'dismiss' })}>
            {t.proposal.dismiss}
          </button>
        </div>
      </div>
    </section>
  )
}

function ChangeRow({ ui, change: c, editing, onEdit }: { ui: Ui; change: Change; editing: boolean; onEdit: (id: string | null) => void }) {
  const { state, dispatch, lang, t } = ui
  const type = c.after.status === 'dropped' && c.before ? c.before.type : c.after.type
  const editable = c.after.status === 'planned' && c.after.start !== null && c.after.dayId !== null
  const zone = editable ? zoneOfDay(state, c.after.dayId!) : ''
  const durations: number[] = []
  for (let d = MIN_RUN_MIN; d <= Math.max(c.after.plannedDurationMin, c.after.durationMin) + 15; d += 5) durations.push(d)

  return (
    <li className={`change change-${c.kind}`}>
      <div className="change-head">
        <span className={`badge type-${type}`}>{t.workout[type]}</span>
        <span className="change-kind">{changeLabel(lang, c)}</span>
      </div>
      <div className="change-times">
        {c.before && <div className="before"><span>{t.week.accepted}</span><span>{c.kind === 'convert' && `${t.workout[c.before.type]} · `}{workoutWhen(state, lang, c.before, ui.destination?.zone)}</span></div>}
        <div className="after"><span>{t.week.proposed}</span><span>{c.kind === 'convert' && `${t.workout[c.after.type]} · `}{workoutWhen(state, lang, c.after, ui.destination?.zone)}</span></div>
      </div>
      <p className="reason">{reasonText(state, lang, c.reason)}</p>

      {editable && !editing && (
        <button type="button" className="link" onClick={() => onEdit(c.workoutId)}>
          <PencilLine size={14} aria-hidden="true" />{t.proposal.edit}
        </button>
      )}
      {editable && editing && (
        <div className="editor">
          <label>
            {t.proposal.start}{ui.destination && ui.destination.zone !== zone && ` (${zone})`}
            <input
              type="time"
              step={300}
              value={formatHM(minutesOfDay(c.after.start!, zone))}
              onChange={(e) => {
                if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                  dispatch({ type: 'edit', workoutId: c.workoutId, startMin: parseHM(e.target.value) })
                }
              }}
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
          <button type="button" className="link" onClick={() => onEdit(null)}>
            {t.proposal.done}
          </button>
        </div>
      )}
    </li>
  )
}
