import { CalendarDays, Flag, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { localDate } from '../../core/time'
import type { Ui } from '../App'
import { workoutWhen } from '../text/describe'
import { fmtDay, fmtTime } from '../text/i18n'
import { ProposalCard } from '../components/ProposalCard'
import { TravelCareNote } from '../components/RunCare'
import { FeatureLink, PageIntro } from '../components/ScreenLayout'
import { TaskCard } from '../components/TaskCard'
import { destinationName, inTrip, travelZone, tripRange } from '../state/travel'

export function TravelPlanView({ ui }: { ui: Ui }) {
  const { state, lang, t, destination, navigate, trip } = ui
  const [showProposal, setShowProposal] = useState(true)
  const pending = state.pending
  const location = destination && `${fmtDay(localDate(state.now, destination.zone), lang)} ${fmtTime(state.now, destination.zone)} · ${destinationName(destination, lang)}`
  const workouts = state.plan.workouts.filter((w) => w.status === 'planned' && w.start !== null && w.start >= state.now)
    .sort((a, b) => a.start! - b.start!)
  const scheduledTrip = trip && trip.destination.id === destination?.id ? trip : null
  const range = scheduledTrip && tripRange(scheduledTrip)
  const view = scheduledTrip && range ? [
    { label: lang === 'ko' ? '여행 전' : 'Before the trip', rows: workouts.filter((w) => w.start! < range.start) },
    { label: lang === 'ko' ? '여행 중' : 'During the trip', rows: workouts.filter((w) => inTrip(scheduledTrip, w.start!)) },
    { label: lang === 'ko' ? '여행 후' : 'After the trip', rows: workouts.filter((w) => w.start! >= range.end) },
  ] : [{ label: t.week.accepted, rows: workouts }]

  return (
    <div className="stack">
      <PageIntro kicker={location ?? undefined} title={lang === 'ko' ? '여행 일정에 맞춰 훈련을 조정해요' : 'Fit your training around the trip'}>
        {scheduledTrip ? `${fmtDay(scheduledTrip.from, lang)} – ${fmtDay(scheduledTrip.to, lang)} · ${scheduledTrip.destination.zone}` : pending && showProposal ? t.proposal.intro : undefined}
      </PageIntro>
      {pending && <div className="segmented" role="group" aria-label={lang === 'ko' ? '여행 중 계획 비교' : 'Compare plans while traveling'}>
        <button type="button" aria-pressed={!showProposal} onClick={() => setShowProposal(false)}>{t.week.accepted}</button>
        <button type="button" aria-pressed={showProposal} onClick={() => setShowProposal(true)}>{lang === 'ko' ? '여행 중 제안' : 'Travel proposal'}</button>
      </div>}
      {pending && showProposal ? <ProposalCard key={pending.id} ui={ui} /> : <>
        <section className="card travel-accepted" aria-labelledby="travel-accepted-title">
          <h2 id="travel-accepted-title">{t.week.accepted}</h2>
          {view.map((group) => <div className="trip-plan-group" key={group.label}>
            {scheduledTrip && <h3>{group.label}</h3>}
            {group.rows.length ? <ul className="plain workout-history">{group.rows.map((workout) => (
              <li key={workout.id}><strong>{t.workout[workout.type]}</strong><p className="muted small">{workoutWhen(state, lang, workout, travelZone(ui.trips, destination, workout.start))}</p>
                <TravelCareNote ui={ui} workout={workout} /></li>
            ))}</ul> : <p className="muted small">{scheduledTrip ? (lang === 'ko' ? '이 기간에 잡힌 운동이 없어요.' : 'No workouts in this period.') : t.today.noNext}</p>}
          </div>)}
        </section>
        <TaskCard ui={ui} compare={false} />
      </>}
      {!pending && Boolean(state.conflicts.length || state.dismissed) && <FeatureLink icon={Sparkles} title={t.today.review} onClick={() => ui.dispatch({ type: 'review' })} />}
      <section className="card feature-menu" aria-label={lang === 'ko' ? '더 보기' : 'More'}>
        <FeatureLink icon={Flag} title={t.tasks.title} onClick={() => navigate('tasks')} />
        <FeatureLink icon={CalendarDays} title={t.week.title} onClick={() => navigate('week')} />
      </section>
    </div>
  )
}
