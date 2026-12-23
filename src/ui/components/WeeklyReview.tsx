import type { AppState } from '../../core/engine'
import { weeklyReview } from '../../data/weeklyReview'
import type { Ui } from '../App'

export function WeeklyReview({ ui, state = ui.state, onLog, tasks = true }: { ui: Ui; state?: AppState; onLog?: () => void; tasks?: boolean }) {
  const { lang, t } = ui
  const ko = lang === 'ko'
  const review = weeklyReview(state)
  // Before the first check-in of the current week the card would only show zeros.
  if (state === ui.state && review.actualMin === 0 && review.missing === 0 && Object.values(review.outcomes).every((count) => count === 0)) return null
  return <section className="card" aria-labelledby="weekly-review">
    <h2 id="weekly-review">{ko ? '주간 회고' : 'Weekly review'}</h2>
    <dl className="week-review-metrics">
      <div><dt>{ko ? '계획 시간' : 'Planned time'}</dt><dd>{t.min(review.plannedMin)}</dd></div>
      <div><dt>{ko ? '실제 기록 시간' : 'Logged time'}</dt><dd>{t.min(review.actualMin)}</dd></div>
    </dl>
    <ul className="plain week-review-outcomes">{(['completed', 'shortened', 'skipped'] as const).map((outcome) =>
      <li key={outcome} className="pill">{t.checkIn.outcome[outcome]} · {review.outcomes[outcome]}</li>)}</ul>
    {tasks && review.tasks.length > 0 && <ul className="plain week-prep-list">
      {review.tasks.map(({ id, kind, status }) => <li key={id}>
        <span>{t.tasks.kind[kind]}</span><span className="pill">{status === 'done' ? t.week.completed
          : status === 'scheduled' ? (ko ? '예정' : 'Scheduled') : (ko ? '미해결' : 'Open')}</span>
      </li>)}
    </ul>}
    {review.missing > 0 && <p className="muted small" role="status">{ko ? `아직 기록하지 않은 지난 운동이 ${review.missing}개 있어요.`
      : `${review.missing} past ${review.missing === 1 ? 'workout is' : 'workouts are'} missing a check-in.`}</p>}
    {review.missing > 0 && onLog && <button type="button" className="link" onClick={onLog}>{ko ? '운동 기록 보완하기' : 'Add a missing check-in'}</button>}
  </section>
}
