import { briefingOf } from '../core/briefing'
import { LONG_SHARE_GUIDE, longRunShare } from '../core/rules'
import { localDate, MIN } from '../core/time'
import type { Ui } from './App'
import { eventTitle, when, workoutWhen } from './describe'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'
import { ProposalCard } from './ProposalCard'

export function TodayView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const b = briefingOf(state)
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

      {state.pending && <ProposalCard ui={ui} />}

      <section className="card" aria-labelledby="today-title">
        <h2 id="today-title">{t.today.title}</h2>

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
      </section>

      <section className="card" aria-labelledby="tasks-title">
        <h2 id="tasks-title">{t.tasks.title}</h2>
        <ul className="tasks">
          {b.tasks.map(({ task, status, workout }) => (
            <li key={task.id} className={`task task-${status}`}>
              <p>
                <strong>{t.tasks.kind[task.kind]}</strong>
              </p>
              <p className="muted small">
                {t.tasks.detail[task.kind]} {t.tasks.needs(task.minDurationMin)}
              </p>
              <p>{t.tasks.status[status](workout && workout.start !== null ? workoutWhen(state, lang, workout) : '')}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="rest-title">
        <h2 id="rest-title">{t.week.title}</h2>
        <p>{t.week.progress(b.week.doneCount, b.week.totalCount, b.week.doneMin, b.week.totalMin)}</p>
        {upcoming.length > 0 && (
          <ul className="plain upcoming">
            {upcoming.map((w) => (
              <li key={w.id}>
                <span className={`badge type-${w.type}`}>{t.workout[w.type]}</span> {workoutWhen(state, lang, w)}
              </li>
            ))}
          </ul>
        )}
        {share !== null && share > LONG_SHARE_GUIDE && <p className="muted small">{t.week.longShare(Math.round(share * 100))}</p>}
        {state.conflicts.length > 0 && !state.pending && (
          <p className="muted small">
            {state.conflicts
              .map((c) => {
                const w = state.plan.workouts.find((x) => x.id === c.workoutId)!
                return `${t.workout[w.type]} ${when(state, lang, w.dayId!, w.start!)}: ${t.proposal.reason.conflict(eventTitle(state, lang, c.eventId))}`
              })
              .join(' ')}
          </p>
        )}
      </section>
    </div>
  )
}
