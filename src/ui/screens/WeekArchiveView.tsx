import { useState } from 'react'
import { addDays, dayRange } from '../../core/time'
import type { Ui } from '../App'
import { CheckInCard } from '../components/CheckInCard'
import { fmtDay, fmtTime, pick } from '../text/i18n'
import { WorkoutHistory } from '../components/WorkoutHistory'
import { WeeklyReview } from '../components/WeeklyReview'

export function WeekArchiveView({ ui }: { ui: Ui }) {
  const { lang, t, state } = ui
  const [recording, setRecording] = useState(false)
  const ko = lang === 'ko'
  const archive = ui.previousWeek()
  const first = addDays(state.scenario.days[0]!.id, -7)
  const last = addDays(first, 6)
  const dateRange = `${fmtDay(first, lang)} – ${fmtDay(last, lang)}`
  if (!archive) return <section className="card">
    <h2>{ko ? '지난주에 저장된 계획이 없어요' : 'No saved plan for last week'}</h2>
    <p className="muted small">{dateRange}</p>
  </section>

  const zoneFor = (day: string | null) => archive.scenario.days.find((entry) => entry.id === day)?.zone ?? archive.scenario.profile.homeZone
  const logs = archive.history.toSorted((a, b) => b.start - a.start).map((log) => ({
    log, zone: zoneFor(log.dayId), scenarioId: archive.scenario.id,
  }))
  const workouts = archive.plan.workouts.toSorted((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity))
  const archivedEnd = archive.scenario.days.at(-1)!
  const archivedState = { ...archive, now: dayRange(archivedEnd.id, archivedEnd.zone).end - 1 }
  return <>
    <section className="card" aria-labelledby="week-archive-title">
      <div className="section-title"><h2 id="week-archive-title">{ko ? '지난주 확정 계획' : 'Last week’s confirmed plan'}</h2><span>{dateRange}</span></div>
      <p className="muted small">{pick(archive.race.name, lang)}</p>
      {workouts.length ? <ul className="plain week-archive-list">
        {workouts.map((workout) => {
          const record = archive.history.find((entry) => entry.workoutId === workout.id)
          const start = workout.start ?? record?.start
          const day = workout.dayId ?? record?.dayId
          const status = record ? t.checkIn.outcome[record.outcome] : workout.status === 'dropped' ? (ko ? '취소됨' : 'Canceled')
            : workout.status === 'completed' ? t.week.completed : (ko ? '기록 없음' : 'No check-in')
          return <li key={workout.id}>
            <div><strong>{t.workout[workout.type]} · {t.min(record?.plannedMin ?? workout.durationMin)}</strong>
              {day && start !== undefined && <p className="muted small">{fmtDay(day, lang)} · {fmtTime(start, zoneFor(day))}</p>}
            </div>
            <span className="pill">{status}</span>
          </li>
        })}
      </ul> : <p>{ko ? '지난주에 배치된 운동이 없었어요.' : 'No workouts were scheduled last week.'}</p>}
    </section>
    <WeeklyReview ui={ui} state={archivedState} onLog={() => setRecording(true)} />
    {recording && <>
      <CheckInCard ui={{ ...ui, state: archivedState, dispatch: (action) => {
        if (action.type === 'check-in') {
          ui.dispatch({ type: 'check-in-archived', scenarioId: archive.scenario.id, workoutId: action.workoutId, input: action.input })
          setRecording(false)
        }
      } }} />
      <button type="button" className="link center" onClick={() => setRecording(false)}>{ko ? '기록 닫기' : 'Close check-in'}</button>
    </>}
    <WorkoutHistory ui={ui} entries={logs} empty />
  </>
}
