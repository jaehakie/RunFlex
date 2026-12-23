import { ArrowRight, CalendarDays, Clock3, Flag, Sparkles, Target } from 'lucide-react'
import { briefingOf } from '../../core/briefing'
import { sameWorkout } from '../../core/planner'
import { LONG_SHARE_GUIDE, longRunShare } from '../../core/rules'
import { dayRange, localDate, MIN, overlaps } from '../../core/time'
import type { Ui } from '../App'
import { canCheckIn } from '../../core/checkIn'
import { contextOf } from '../../core/engine'
import { eventTitle, reasonText, runnerMade, workoutWhen } from '../text/describe'
import { cityOf, fmtDay, fmtTime, pick, subjectParticle } from '../text/i18n'
import { FeatureLink, MoreLink } from '../components/ScreenLayout'
import { destinationName, travelZone } from '../state/travel'
import { QuickRun } from '../components/QuickRun'
import { RunWeather, TravelCareNote } from '../components/RunCare'
import { estimateKm, mainEffort, paceRange } from '../../data/paceGuide'
import { DEFAULT_PACE_SEC, fmtPace } from '../state/runnerPrefs'

export function TodayView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t, navigate } = ui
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
  const canLog = state.plan.workouts.some((w) => canCheckIn(contextOf(state), w))
  const localDay = localDate(state.now, zone)
  const day = dayRange(localDay, zone)
  const timeline = [
    ...state.events.filter((event) => overlaps(event, day)).map((event) => ({ id: event.id, name: pick(event.title, lang),
      start: Math.max(event.start, day.start), end: Math.min(event.end, day.end), isWorkout: false,
      tag: event.status === 'tentative' ? t.week.tentative : lang === 'ko' ? '일정' : 'Calendar event', warn: event.status === 'tentative',
    })),
    ...state.plan.workouts.filter((w) => w.start !== null && localDate(w.start, zone) === localDay && w.status !== 'dropped').map((w) => ({
      id: w.id, name: t.workout[w.type], start: w.start!, end: w.start! + w.durationMin * MIN, isWorkout: true,
      tag: state.conflicts.some((conflict) => conflict.workoutId === w.id) ? (lang === 'ko' ? '일정 충돌' : 'Conflict')
        : w.status === 'completed' ? t.week.completed : t.week.accepted,
      warn: state.conflicts.some((conflict) => conflict.workoutId === w.id),
    })),
  ].sort((a, c) => a.start - c.start)
  const todayPlan = (workout: typeof acceptedRun, status: typeof accepted.status) => workout
    ? `${t.workout[workout.type]} · ${t.min(workout.durationMin)} · ${fmtTime(workout.start!, zone)}`
    : status === 'done' ? t.today.done : status === 'check-in' ? t.checkIn.ready : t.today.rest

  const ko = lang === 'ko'
  const restText = b.status === 'done' ? t.today.done : b.status === 'check-in' ? t.checkIn.ready : t.today.rest
  const headline: [string, string] = run
    ? ko ? ['오늘은', `${t.min(run.workout.durationMin)} ${t.workout[run.workout.type]}${subjectParticle(t.workout[run.workout.type])} 있어요`]
      : ['Today you have a', `${t.min(run.workout.durationMin)} ${t.workout[run.workout.type].toLowerCase()}`]
    : b.status === 'done' ? (ko ? ['오늘 운동을', '잘 마쳤어요'] : ['Today’s run', 'is done'])
    : b.status === 'check-in' ? (ko ? ['오늘 운동은', '어땠나요?'] : ['How did', 'your run go?'])
    : (ko ? ['오늘은', '쉬어가는 날이에요'] : ['Today is', 'a rest day'])
  const review = () => { dispatch({ type: 'review' }); navigate(ui.destination ? 'travel-plan' : 'coach') }
  const hasRaceDay = state.race.goal === 'finish' || Object.keys(ui.raceDays).length > 0
  const paceSec = ui.prefs.paceSec ?? DEFAULT_PACE_SEC

  return (
    <div className="stack today-layout">
      <div className="page-heading">
        <p className="hero-date">
          <CalendarDays size={15} aria-hidden="true" />
          {fmtDay(localDate(state.now, zone), lang)} · {t.now} {fmtTime(state.now, zone)}
          {(ui.destination || zone !== homeZone) && ` (${t.localTime(ui.destination ? destinationName(ui.destination, lang) : cityOf(zone, lang))})`}
        </p>
        <h1>{headline[0]}{' '}<br />{headline[1]}</h1>
        {todayChanged && reason && <p>{reasonText(state, lang, reason)}</p>}
        {state.scenario.source === 'google' && <p>{t.calendar.live}</p>}
        {!state.scenario.source && <p>{ko ? '샘플 일정' : 'Sample calendar'} · {pick(state.scenario.title, lang)}</p>}
      </div>

      <section className="hero-card" aria-labelledby="today-title">
        <h2 id="today-title">{todayChanged ? t.today.recommendation : t.today.title}</h2>
        {b.status === 'run' && !state.pending && <button type="button" className="hero-go" aria-hidden="true" tabIndex={-1} onClick={() => navigate('workout-detail')}><ArrowRight size={18} /></button>}
        {run ? (
          <>
            <p className="workout-title">
              <strong>{t.workout[run.workout.type]}</strong>
              <span>{t.min(run.workout.durationMin)}</span>
            </p>
            <p className="workout-purpose">{ko ? '약' : 'About'} {estimateKm(run.workout.type, run.workout.durationMin, paceSec).toLocaleString(lang)} km · {run.steps.length > 1 ? (ko ? '본 운동 ' : 'main part ') : ''}{paceRange(mainEffort(run.workout.type, run.workout.durationMin), paceSec).map(fmtPace).join('–')} /km</p>
            <p className="workout-time">
              <span><Clock3 size={16} aria-hidden="true" />{fmtTime(run.workout.start!, zone)}–{fmtTime(run.workout.start! + run.workout.durationMin * MIN, zone)}</span>
              {state.settings.bufferMin > 0 && <small>{t.today.prepWindow(fmtTime(run.block.start, zone), fmtTime(run.block.end, zone))}</small>}
            </p>
          </>
        ) : (
          <>
            <p className="workout-title is-rest">{restText}</p>
            <p className="workout-purpose">{b.next ? t.today.next(`${t.workout[b.next.type]} · ${workoutWhen(state, lang, b.next, displayZone)}`) : t.today.noNext}</p>
          </>
        )}

        {todayChanged && <dl className="today-plan-comparison">
          <div><dt>{t.week.accepted}</dt><dd>{todayPlan(acceptedRun, accepted.status)}</dd></div>
          <div><dt>{t.week.proposed}</dt><dd>{todayPlan(proposedRun, preview.status)}</dd></div>
        </dl>}
        <div className="hero-notes">
          {b.status === 'conflict' && run?.conflict ? (
            <div className="alert">
              <p>{t.today.conflict(t.workout[run.workout.type], fmtTime(run.workout.start!, zone), eventTitle(state, lang, run.conflict.eventId))}</p>
              {!state.pending && <p>{t.today.dismissedHint}</p>}
            </div>
          ) : run && <>
            {run.certainty.level === 'candidate' && (
              <p>{run.certainty.why === 'tentative-event'
                ? t.today.tentative(eventTitle(state, lang, run.certainty.eventId))
                : t.today.outside}</p>
            )}
          </>}
        </div>
        {!state.pending && (b.status === 'check-in' || !!(state.conflicts.length || state.dismissed)) && <div className="row">
          {b.status === 'check-in' && <button type="button" className="primary" onClick={() => navigate('checkin')}>{t.checkIn.title}<ArrowRight size={16} aria-hidden="true" /></button>}
          {!!(state.conflicts.length || state.dismissed) && <button type="button" className="primary" onClick={review}>{t.today.review}</button>}
        </div>}
      </section>
      {b.status === 'run' && !state.pending && <MoreLink center onClick={() => navigate('workout-detail')}>{t.today.openWorkout}</MoreLink>}
      {run && b.status === 'run' && <><TravelCareNote ui={ui} workout={run.workout} /><RunWeather ui={ui} workout={run.workout} quiet /></>}

      {state.pending && <FeatureLink icon={Sparkles} title={runnerMade(state.pending) ? (ko ? '확인할 변경안이 있어요' : 'Your change is waiting for review') : (ko ? '일정에 맞춘 새 계획이 있어요' : 'Your coach has a new plan')}
        description={ko ? '어떻게 달라지는지 확인해 보세요' : t.today.compare} onClick={() => navigate(ui.destination ? 'travel-plan' : 'coach')} />}
      {!state.pending && (state.conflicts.length > 0 || state.plan.workouts.some((w) => w.plannedType === 'long' && w.status === 'dropped')) &&
        <FeatureLink icon={CalendarDays} title={ko ? '일정을 맞추기 어려울 때' : 'Why a run does not fit'}
          description={ko ? '겹친 일정과 할 수 있는 선택을 확인해요' : 'See what overlaps and what you can do'} onClick={() => navigate('conflict')} />}

      <QuickRun ui={ui} />

      <section className="today-timeline" aria-labelledby="today-schedule">
        <div className="section-heading split-heading">
          <h2 id="today-schedule">{ko ? '오늘의 일정' : 'Today’s schedule'}</h2>
          <MoreLink onClick={() => navigate('week')}>{t.week.title}</MoreLink>
        </div>
        {timeline.length ? <ul className="plain timeline">{timeline.map((event) => <li key={(event.isWorkout ? 'workout-' : 'event-') + event.id} className="timeline-item">
          <span className={event.isWorkout ? 'timeline-dot is-run' : 'timeline-dot'} aria-hidden="true" />
          <div><strong>{event.name}</strong><p className="muted small">{fmtTime(event.start, zone)}–{event.end === day.end ? '24:00' : fmtTime(event.end, zone)}</p></div>
          <span className={`pill${event.warn ? ' warn' : event.isWorkout ? ' accent' : ''}`}>{event.tag}</span>
        </li>)}</ul> : <p className="muted small">{ko ? '오늘은 일정이 비어 있어요.' : 'There are no events on this day.'}</p>}
      </section>
      {canLog && b.status !== 'check-in' && <MoreLink center onClick={() => navigate('checkin')}>{ko ? '운동 체크인 열기' : t.checkIn.title}</MoreLink>}

      <section className="card race-card" aria-label={t.today.contribution}>
        <div className="section-icon sage"><Flag size={19} strokeWidth={1.8} aria-hidden="true" /></div>
        <div className="race-content">
          <h2>{state.race.date ? t.raceIn(pick(state.race.name, lang), b.daysToRace) : pick(state.race.name, lang)}</h2>
          <p className="muted small">{t.week.progress(doneCount, totalCount, doneMin, totalMin)}</p>
          {totalCount > 0 && <progress value={doneCount} max={totalCount} aria-label={t.week.title} />}
        </div>
      </section>
      <section className="card feature-menu" aria-label={ko ? '대회 준비 바로가기' : 'Race shortcuts'}>
        <FeatureLink icon={Target} title={t.tasks.title} description={ko ? '롱런과 함께 연습하는 준비 과제' : 'Tasks to rehearse on your long run'} onClick={() => navigate('tasks')} />
        {hasRaceDay && <FeatureLink icon={Flag} title={ko ? '나의 레이스' : 'My race'} description={ko ? '출발부터 대회 후 기록까지' : 'From the start line to your reflection'} onClick={() => navigate('race-day')} />}
      </section>

      {(upcoming.length > 0 || (share !== null && share > LONG_SHARE_GUIDE)) && (
        <section className="card" aria-labelledby="rest-title">
          <h2 id="rest-title">{t.today.upcoming}</h2>
          <ul className="plain upcoming">
            {upcoming.map((w) => {
              const conflict = state.conflicts.find((c) => c.workoutId === w.id)
              return (
                <li key={w.id}>
                  <span className={`badge type-${w.type}`}>{t.workout[w.type]}</span>
                    <span>{workoutWhen(state, lang, w, travelZone(ui.trips, ui.destination, w.start))}</span>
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
