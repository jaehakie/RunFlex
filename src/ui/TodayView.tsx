import { briefingOf } from '../core/briefing'
import { sameWorkout } from '../core/planner'
import { LONG_SHARE_GUIDE, longRunShare } from '../core/rules'
import { localDate, MIN } from '../core/time'
import type { Ui } from './App'
import { eventTitle, reasonText, workoutWhen } from './describe'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'
import { ProposalCard } from './ProposalCard'
import { TaskCard } from './TaskCard'

export function TodayView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const accepted = briefingOf(state)
  const preview = state.pending ? briefingOf(state, state.pending.workouts) : null
  const a = accepted.today?.workout
  const p = preview?.today?.workout
  const todayChanged = preview && (a && p ? !sameWorkout(a, p) : a !== p)
  const b = todayChanged ? preview : accepted
  const reasons = state.pending?.reasons ?? {}
  const restReason = Object.values(reasons).find((r) => r.code === 'rest-chosen')
  const reason = p ? reasons[p.id] : restReason ?? (a && reasons[a.id])
  const zone = b.day?.zone ?? state.scenario.profile.homeZone
  const homeZone = state.scenario.profile.homeZone
  const share = longRunShare(state.plan.workouts)
  const upcoming = state.plan.workouts
    .filter((w) => w.status === 'planned' && w.start !== null && w.start >= state.now && w.dayId !== b.day?.id)
    .sort((a, c) => a.start! - c.start!)

  return (
    <div className="stack">
      <section className="hero">
        <p className="hero-date">
          {fmtDay(localDate(state.now, zone), lang)} · {t.now} {fmtTime(state.now, zone)}
          {zone !== homeZone && ` (${t.localTime(cityOf(zone, lang))})`}
        </p>
        <p className="hero-race">{t.raceIn(pick(state.scenario.profile.race.name, lang), b.daysToRace)}</p>
      </section>

      <section className="card" aria-labelledby="today-title">
        <h2 id="today-title">{todayChanged ? t.today.recommendation : t.today.title}</h2>
        {todayChanged && reason && <p>{reasonText(state, lang, reason)}</p>}

        {b.today && (
          <>
            <p className="workout-title">
              <span className={`badge type-${b.today.workout.type}`}>{t.workout[b.today.workout.type]}</span>
              <span>{t.min(b.today.workout.durationMin)}</span>
            </p>

            {b.status === 'conflict' && b.today.conflict && (
              <div className="alert">
                <p>
                  {t.today.conflict(
                    t.workout[b.today.workout.type],
                    fmtTime(b.today.workout.start!, zone),
                    eventTitle(state, lang, b.today.conflict.eventId),
                  )}
                </p>
                {state.pending ? (
                  <p>{t.today.seeProposal}</p>
                ) : (
                  <>
                    <p>{t.today.dismissedHint}</p>
                    <button type="button" onClick={() => dispatch({ type: 'review' })}>
                      {t.today.review}
                    </button>
                  </>
                )}
              </div>
            )}

            <p>
              {t.today.timing(
                fmtTime(b.today.workout.start!, zone),
                fmtTime(b.today.workout.start! + b.today.workout.durationMin * MIN, zone),
                fmtTime(b.today.block.start, zone),
                fmtTime(b.today.block.end, zone),
              )}
            </p>
            {state.pending && <a className="compare-link" href="#proposal">{t.today.compare}</a>}

            <dl className="facts">
              <dt>{t.today.purpose}</dt>
              <dd>{t.purpose[b.today.workout.type]}</dd>
              <dt>{t.today.structure}</dt>
              <dd>
                <ol className="steps">
                  {b.today.steps.map((s, i) => (
                    <li key={i}>
                      <span className="step-name">{t.step(s)}</span> <span>{t.min(s.minutes)}</span>
                      <span className="muted small"> · {t.effort[s.effort]}</span>
                    </li>
                  ))}
                </ol>
              </dd>
              {b.status === 'run' && (
                <>
                  <dt>{t.today.whyFits}</dt>
                  <dd>
                    {b.today.window &&
                      t.today.fits(fmtTime(b.today.window.start, zone), fmtTime(b.today.window.end, zone), state.settings.bufferMin)}
                    {b.today.certainty.level === 'candidate' &&
                      (b.today.certainty.why === 'tentative-event'
                        ? ` ${t.today.tentative(eventTitle(state, lang, b.today.certainty.eventId))}`
                        : ` ${t.today.outside}`)}
                  </dd>
                </>
              )}
              <dt>{t.today.contribution}</dt>
              <dd>{t.contribution[b.today.workout.type]}</dd>
              {b.today.tasks.length > 0 && (
                <>
                  <dt>{t.today.carries}</dt>
                  <dd>
                    <ul className="plain">
                      {b.today.tasks.map((task) => (
                        <li key={task.id}>
                          <strong>{t.tasks.kind[task.kind]}</strong>: {t.tasks.detail[task.kind]}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              )}
            </dl>
          </>
        )}

        {!b.today && (
          <>
            <p className="workout-title">{b.status === 'done' ? t.today.done : t.today.rest}</p>
            <p>{b.next ? t.today.next(`${t.workout[b.next.type]} · ${workoutWhen(state, lang, b.next)}`) : t.today.noNext}</p>
          </>
        )}
        {state.pending && !b.today && <a className="compare-link" href="#proposal">{t.today.compare}</a>}
        {!state.pending && b.status === 'run' && (
          <button type="button" onClick={() => dispatch({ type: 'rest-today' })}>{t.proposal.rest}</button>
        )}
        {!state.pending && !b.today?.conflict && (state.conflicts.length > 0 || state.dismissed) && (
          <button type="button" onClick={() => dispatch({ type: 'review' })}>{t.today.review}</button>
        )}
      </section>

      {state.pending && <ProposalCard key={state.pending.id} ui={ui} />}

      <TaskCard ui={ui} />

      <section className="card" aria-labelledby="rest-title">
        <h2 id="rest-title">{t.week.title}</h2>
        <p>{t.week.progress(accepted.week.doneCount, accepted.week.totalCount, accepted.week.doneMin, accepted.week.totalMin)}</p>
        {upcoming.length > 0 && (
          <ul className="plain upcoming">
            {upcoming.map((w) => {
              const conflict = state.conflicts.find((c) => c.workoutId === w.id)
              return (
                <li key={w.id}>
                  <span className={`badge type-${w.type}`}>{t.workout[w.type]}</span> {workoutWhen(state, lang, w)}
                  {conflict && <p className="small">{t.week.conflict(eventTitle(state, lang, conflict.eventId))}</p>}
                </li>
              )
            })}
          </ul>
        )}
        {share !== null && share > LONG_SHARE_GUIDE && <p className="muted small">{t.week.longShare(Math.round(share * 100))}</p>}
      </section>
    </div>
  )
}
