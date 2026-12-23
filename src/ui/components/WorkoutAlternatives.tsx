import { workoutAlternatives } from '../../core/alternatives'
import { minutesOfDay } from '../../core/time'
import type { Workout } from '../../core/types'
import type { Ui } from '../App'
import { workoutWhen, zoneOfDay } from '../text/describe'

export function WorkoutAlternatives({ ui, workout }: { ui: Ui; workout: Workout }) {
  const { lang, state, t, dispatch, navigate } = ui
  // The run itself and resting are already on the screen above, so only real alternatives are listed.
  const rows = workoutAlternatives(state, workout).filter((row) => row.kind === 'short' || row.kind === 'move')
  if (rows.length === 0) return null
  const ko = lang === 'ko'
  const names = { keep: '', rest: '', short: ko ? '오늘 가볍게 달리기' : 'An easier run today', move: ko ? '다른 날로 옮기기' : 'Move to another day' }
  return <section className="card stack">
    <h2>{ko ? '다르게 할 수도 있어요' : 'Other ways to do it'}</h2>
    <ul className="plain week-archive-list">
      {rows.map((row) => <li key={row.kind}>
        <div><strong>{names[row.kind]}</strong>
          <p className="muted small">{row.kind === 'short' && `${t.workout[row.workout.type]} · `}{workoutWhen(state, lang, row.workout)}{row.confirm && (ko ? ' · 일정 확인 필요' : ' · needs a calendar check')}</p></div>
        <button type="button" className="link" onClick={() => {
          const target = row.workout
          dispatch({ type: 'open-workout-editor', workoutId: workout.id })
          dispatch({ type: 'edit', workoutId: workout.id, workoutType: target.type, dayId: target.dayId!, durationMin: target.durationMin,
            startMin: minutesOfDay(target.start!, zoneOfDay(state, target.dayId!)) })
          navigate('coach')
        }}>{ko ? '검토하기' : 'Review'}<span className="visually-hidden"> {names[row.kind]}</span></button>
      </li>)}
    </ul>
  </section>
}
