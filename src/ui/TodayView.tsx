import { ArrowRight, CalendarDays, ChevronDown, CircleCheck, ClipboardCheck, Clock3, Flag, Moon } from 'lucide-react'
import { useRef } from 'react'
import { briefingOf } from '../core/briefing'
import { sameWorkout } from '../core/planner'
import { LONG_SHARE_GUIDE, longRunShare } from '../core/rules'
import { localDate, MIN } from '../core/time'
import type { Ui } from './App'
import { CheckInCard } from './CheckInCard'
import { eventTitle, reasonText, workoutWhen } from './describe'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'
import { ProposalCard } from './ProposalCard'
import { TaskCard } from './TaskCard'
import { TravelCard } from './TravelCard'
import { destinationName } from './travel'

export function TodayView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const details = useRef<HTMLDetailsElement>(null)
  const displayZone = ui.destination?.zone
  const accepted = briefingOf(state, undefined, displayZone)
  const preview = state.pending ? briefingOf(state, state.pending.workouts, displayZone) : null
  const acceptedRun = accepted.today?.workout
  const proposedRun = preview?.today?.workout
  const todayChanged = preview && (acceptedRun && proposedRun ? !sameWorkout(acceptedRun, proposedRun) : acceptedRun !== proposedRun)
  const b = todayChanged ? preview : accepted
  const run = b.today
  const reasons = state.pending?.reasons ?? {}
  const restReason = Object.values(reasons).find((r) => r.code === 'rest-chosen')
  const reason = proposedRun ? reasons[proposedRun.id] : restReason ?? (acceptedRun && reasons[acceptedRun.id])
  const zone = b.day?.zone ?? state.scenario.profile.homeZone
  const homeZone = state.scenario.profile.homeZone
  const share = longRunShare(state.plan.workouts)
  const upcoming = state.plan.workouts
    .filter((w) => w.status === 'planned' && w.start !== null && w.start >= state.now &&
      (displayZone ? localDate(w.start, displayZone) : w.dayId) !== b.day?.id)
    .sort((a, c) => a.start! - c.start!)
  const { doneCount, totalCount, doneMin, totalMin } = accepted.week

  return (
    <div className="stack today-layout">
      <div className="page-heading">
        <p className="hero-date">
          <CalendarDays size={16} aria-hidden="true" />
          {fmtDay(localDate(state.now, zone), lang)} · {t.now} {fmtTime(state.now, zone)}
          {(ui.destination || zone !== homeZone) && ` (${t.localTime(ui.destination ? destinationName(ui.destination, lang) : cityOf(zone, lang))})`}
        </p>
        <h1>{t.today.page}</h1>
        {state.scenario.source === 'google' && <p className="muted small">{t.calendar.live}</p>}
      </div>

      <section className="workout-card card" aria-labelledby="today-title">
        <div className={`workout-hero${run ? ' has-run' : ''}`}>
          {run ? (
            <img className="workout-photo" src="/runflex-runner.webp" alt="" fetchPriority="high" />
          ) : (
            <div className="workout-symbol" aria-hidden="true">
              {b.status === 'done' ? <CircleCheck size={48} /> : b.status === 'check-in' ? <ClipboardCheck size={48} /> : <Moon size={48} />}
            </div>
          )}
          <div className="workout-hero-content">
            <h2 id="today-title" className={todayChanged ? undefined : 'visually-hidden'}>
              {todayChanged ? t.today.recommendation : t.today.title}
            </h2>
            {run ? (
              <>
                <p className="workout-title">
                  <strong>{t.workout[run.workout.type]}</strong>
                  <span>{t.min(run.workout.durationMin)}</span>
                </p>
                <p className="workout-time">
                  <Clock3 size={16} aria-hidden="true" />
                  {fmtTime(run.workout.start!, zone)}–{fmtTime(run.workout.start! + run.workout.durationMin * MIN, zone)}
                </p>
              </>
            ) : (
              <p className="workout-title is-rest">{b.status === 'done' ? t.today.done : b.status === 'check-in' ? t.checkIn.ready : t.today.rest}</p>
            )}
          </div>
        </div>

        <div className="workout-body">
          {run && <p className="buffer-window">{t.today.prepWindow(fmtTime(run.block.start, zone), fmtTime(run.block.end, zone))}</p>}
          {b.status === 'conflict' && run?.conflict ? (
            <div className="alert">
              <p>{t.today.conflict(t.workout[run.workout.type], fmtTime(run.workout.start!, zone), eventTitle(state, lang, run.conflict.eventId))}</p>
              {!state.pending && <p>{t.today.dismissedHint}</p>}
            </div>
          ) : (
            <>
              {todayChanged && reason && <p>{reasonText(state, lang, reason)}</p>}
              {run ? (
                <div className="fit-note">
                  {run.window && <p>{t.today.fits(fmtTime(run.window.start, zone), fmtTime(run.window.end, zone), state.settings.bufferMin)}</p>}
                  {run.certainty.level === 'candidate' && (
                    <p>{run.certainty.why === 'tentative-event'
                      ? t.today.tentative(eventTitle(state, lang, run.certainty.eventId))
                      : t.today.outside}</p>
                  )}
                </div>
              ) : (
                <p>{b.next ? t.today.next(`${t.workout[b.next.type]} · ${workoutWhen(state, lang, b.next, displayZone)}`) : t.today.noNext}</p>
              )}
            </>
          )}

          {state.pending ? (
            <a className="primary workout-action" href="#proposal">{t.today.compare}<ArrowRight size={17} aria-hidden="true" /></a>
          ) : (
            <div className="workout-controls">
              {b.status === 'check-in' && <a className="primary" href="#check-in">{t.checkIn.title}</a>}
              {b.status === 'run' && (
                <>
                  <a className="primary" href="#workout-details" onClick={() => { if (details.current) details.current.open = true }}>
                    {t.today.openWorkout}<ArrowRight size={16} aria-hidden="true" />
                  </a>
                  <button type="button" onClick={() => dispatch({ type: 'rest-today', workoutId: displayZone ? run?.workout.id : undefined })}>{t.proposal.rest}</button>
                </>
              )}
              {!!(state.conflicts.length || state.dismissed) && (
                <button type="button" onClick={() => dispatch({ type: 'review' })}>{t.today.review}</button>
              )}
            </div>
          )}
        </div>
      </section>

      {state.pending && <ProposalCard key={state.pending.id} ui={ui} />}

      {b.status === 'check-in' && <CheckInCard key={state.scenario.id} ui={ui} />}

      <section className="race-card card" aria-label={t.today.contribution}>
        <div className="section-icon sage"><Flag size={20} aria-hidden="true" /></div>
        <div className="race-content">
          <h2>{t.raceIn(pick(state.race.name, lang), b.daysToRace)}</h2>
          <p className="muted small">{t.week.progress(doneCount, totalCount, doneMin, totalMin)}</p>
          {totalCount > 0 && <progress value={doneCount} max={totalCount} aria-label={t.week.title} />}
        </div>
      </section>

      {run && (
        <details id="workout-details" className="card workout-details" ref={details} tabIndex={-1}>
          <summary><span>{t.today.details}</span><ChevronDown size={17} aria-hidden="true" /></summary>
          <dl className="facts">
            <dt>{t.today.purpose}</dt>
            <dd>{t.purpose[run.workout.type]}</dd>
            <dt>{t.today.structure}</dt>
            <dd>
              <ol className="steps">
                {run.steps.map((s, i) => (
                  <li key={i}>
                    <strong>{t.step(s)}</strong> {t.min(s.minutes)}
                    <span className="muted small"> · {t.effort[s.effort]}</span>
                  </li>
                ))}
              </ol>
            </dd>
            <dt>{t.today.contribution}</dt>
            <dd>{t.contribution[run.workout.type]}</dd>
            {run.tasks.length > 0 && (
              <>
                <dt>{t.today.carries}</dt>
                <dd>
                  <ul className="plain">
                    {run.tasks.map((task) => (
                      <li key={task.id}><strong>{t.tasks.kind[task.kind]}</strong> · {t.tasks.detail[task.kind]}</li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
          </dl>
        </details>
      )}

      {b.status !== 'check-in' && <CheckInCard key={state.scenario.id} ui={ui} />}

      <TaskCard ui={ui} />

      <TravelCard ui={ui} />

      {(upcoming.length > 0 || (share !== null && share > LONG_SHARE_GUIDE)) && (
        <section className="card" aria-labelledby="rest-title">
          <h2 id="rest-title">{t.today.upcoming}</h2>
          <ul className="plain upcoming">
            {upcoming.map((w) => {
              const conflict = state.conflicts.find((c) => c.workoutId === w.id)
              return (
                <li key={w.id}>
                  <span className={`badge type-${w.type}`}>{t.workout[w.type]}</span>
                  <span>{workoutWhen(state, lang, w, displayZone)}</span>
                  {conflict && <span className="pill warn">{t.week.conflict(eventTitle(state, lang, conflict.eventId))}</span>}
                </li>
              )
            })}
          </ul>
          {share !== null && share > LONG_SHARE_GUIDE && <p className="muted small">{t.week.longShare(Math.round(share * 100))}</p>}
        </section>
      )}
    </div>
  )
}
