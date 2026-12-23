import { useState } from 'react'
import { addDays, DAY_MIN, daysBetween, MIN } from '../../core/time'
import { trainingOutlook, type ForecastWeek } from '../../data/trainingOutlook'
import type { Ui } from '../App'
import { fmtDay, pick } from '../text/i18n'
import { MoreLink } from '../components/ScreenLayout'

export function TrainingOutlookView({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const ko = lang === 'ko'
  const [page, setPage] = useState(0)
  const setup = state.scenario.source ? ui.upcomingSetup : undefined
  const recent = ui.history(state.now - 30 * DAY_MIN * MIN).map(({ log }) => log)
  const model = trainingOutlook(state, setup, recent, page)
  const { race } = state
  const date = model.remainingDays !== null && new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(race.date))
  const weeksLeft = Math.ceil((model.remainingDays ?? 0) / 7)
  const statusCopy = {
    'no-race': ko ? '대회 목표를 설정하면 대회일까지의 주별 전망을 볼 수 있어요.' : 'Set a race goal to see the full outlook.',
    passed: ko ? '목표일이 지났어요. 새 대회나 러닝 목표를 설정해 보세요.' : 'Your target date has passed. Set a new race or running goal.',
    'race-today': ko ? '오늘이 대회 날이에요. 새 목표를 정하면 이후의 훈련 전망을 볼 수 있어요.' : 'It’s race day. Set a new goal when you’re ready to see what comes next.',
    'this-week': ko ? '이번 주가 대회 주간이에요. 남은 운동은 이번 주 확정 계획에서 확인할 수 있어요.' : 'It’s race week. See your remaining workouts in this week’s confirmed plan.',
    upcoming: ko ? `대회까지 약 ${weeksLeft}주 남았어요.` : `${weeksLeft} ${weeksLeft === 1 ? 'week' : 'weeks'} to race day, approximately.`,
  }
  const range = (start: string, end: string) => `${fmtDay(start, lang)} – ${fmtDay(end, lang)}`
  const directions = {
    train: ko ? '평소 훈련 이어가기' : 'Keep training steadily',
    build: ko ? '조금씩 늘려가기' : 'Build up a little',
    recover: ko ? '짧고 편하게 회복하기' : 'Keep runs short and easy',
    taper: ko ? '대회 전 훈련량 줄이기' : 'Ease off before race day',
    rest: ko ? '러닝 시간 다시 확인하기' : 'Review your running availability',
  }

  const weekDetails = (row: ForecastWeek) => <>
    <p><strong>{directions[row.direction]}</strong></p>
    {row.minutes > 0 && <p className="muted small">{[
      row.easyCount > 0 && (ko ? `이지런 ${row.easyCount}회` : `${row.easyCount} easy ${row.easyCount === 1 ? 'run' : 'runs'}`),
      row.longMin && `${t.workout.long} ${t.min(row.longMin)}`,
      row.stretchMin && (ko ? `가장 긴 달리기 ${t.min(row.stretchMin)}` : `longest ${t.min(row.stretchMin)}`),
      row.tempoMin && `${t.workout.tempo} ${t.min(row.tempoMin)}`,
      ko ? `예상 합계 ${t.min(row.minutes)}` : `About ${t.min(row.minutes)} total`,
    ].filter(Boolean).join(' · ')}</p>}
    {row.longMin && <p className="muted small">{ko ? `전체 운동 시간 중 롱런 ${row.longShare}%` : `Long run: ${row.longShare}% of running time`}</p>}
    {row.direction === 'recover' && <p className="muted small">{ko ? '최근 기록에 높은 체감 강도나 피로가 있어요.' : 'Your latest check-in shows high effort or fatigue.'}</p>}
    {row.direction === 'taper' && <p className="muted small">{ko ? '대회까지 7일 미만 남으면 롱런을 쉬어요.' : 'Skip long runs when race day is less than a week away.'}</p>}
    {row.direction === 'rest' && <p className="muted small">{ko ? '선호 시간에 준비·정리를 포함할 여유가 있는지 확인해 주세요.' : 'Check that your preferred windows leave enough time for the run and its buffer.'}</p>}
    {row.reducedLoad && <p className="muted small">{ko ? '최근 단축하거나 건너뛴 운동을 반영해 예상 시간을 줄였어요.' : 'Recent shortened or skipped runs reduce the estimated training time.'}</p>}
  </>

  return <>
    <section className="card week-outlook-goal" aria-labelledby="outlook-title">
      <h2 id="outlook-title">{ko ? '대회까지 훈련 전망' : 'Training outlook to race day'}</h2>
      {date && <p><strong>{pick(race.name, lang)}</strong> · <time dateTime={race.date}>{date}</time></p>}
      <p>{statusCopy[model.status]}</p>
      {model.status === 'upcoming' && model.peakMin > 0 && <p className="muted small">{ko ? `계획대로 달리면 대회 전 가장 긴 달리기는 ${t.min(model.peakMin)}이에요.`
        : `Run to plan and your longest run before race day is ${t.min(model.peakMin)}.`}</p>}
      {(model.status === 'no-race' || model.status === 'passed' || model.status === 'race-today') &&
        <MoreLink onClick={() => ui.navigate('history')}>{ko ? '목표 설정 보기' : 'View goal settings'}</MoreLink>}
    </section>
    {model.next && <section className="card" aria-labelledby="next-week-title">
      <div className="section-title"><h2 id="next-week-title">{ko ? '다음 주 예상 훈련' : 'Next week’s training estimate'}</h2>
        <span>{range(model.next.start, model.next.end)}</span></div>
      {weekDetails(model.next)}
      <p className="muted small week-forecast-note">{ko ? '계획대로 달린다고 보고, 가장 긴 달리기를 한 주에 5분 또는 10%까지 늘려 예상했어요. 실제 계획은 그 주의 체크인과 일정에 맞춰 제안해요.'
        : 'This assumes you run to plan, with the longest run growing by up to 5 minutes or 10% a week. Each week’s actual plan follows your check-ins and calendar.'}</p>
    </section>}
    {model.tasks.length > 0 && <section className="card" aria-labelledby="outlook-tasks-title">
      <h2 id="outlook-tasks-title">{ko ? '남은 준비 과제' : 'Remaining preparation tasks'}</h2>
      <ul className="plain week-prep-list week-prep-notes">
        {model.tasks.map(({ kind, weekStart }) => <li key={kind}>
          <strong>{t.tasks.kind[kind]}</strong>
          <span className="muted small">{weekStart ? (ko ? `연습 가능 · ${range(weekStart, addDays(weekStart, 6))}` : `Possible in the week of ${fmtDay(weekStart, lang)}`)
            : (ko ? '대회 전 연습할 롱런 기회가 아직 없어요.' : 'No suitable long-run window before race day yet.')}</span>
        </li>)}
      </ul>
      <MoreLink onClick={() => ui.navigate('tasks')}>{ko ? '레이스 준비 보기' : 'View race preparation'}</MoreLink>
    </section>}
    {model.totalWeeks > 1 && <section className="card" aria-labelledby="later-weeks-title">
      <h2 id="later-weeks-title">{ko ? '이후 주별 전망' : 'Outlook for later weeks'}</h2>
      <ol className="plain week-outlook-list">
        {model.weeks.filter((row) => row.start !== model.next?.start).map((row) => <li key={row.start}>
          <h3>{range(row.start, row.end)}</h3>{weekDetails(row)}
        </li>)}
      </ol>
      {model.pageCount > 1 && <div className="actions week-pager">
        <button type="button" disabled={model.page === 0} onClick={() => setPage(model.page - 1)}>{ko ? '이전 전망' : 'Earlier outlook'}</button>
        <span className="muted small" aria-live="polite">{model.page + 1} / {model.pageCount}</span>
        <button type="button" disabled={model.page + 1 === model.pageCount} onClick={() => setPage(model.page + 1)}>{ko ? '이후 전망' : 'Later outlook'}</button>
      </div>}
    </section>}
  </>
}

export function TrainingBasisSummary({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const basis = state.trainingRevision?.basis ?? state.scenario.trainingBasis
  const evidence = basis?.evidence
  if (!basis || !evidence) return null
  const ko = lang === 'ko'
  // The longer run is named only while the plan holds it: a full day, the runner's own edit or a revised basis can leave the week without it.
  const stretch = state.plan.workouts.some((w) => w.status !== 'dropped' && w.durationMin === basis.stretch) ? basis.stretch : undefined
  const raceWeekEasy = basis.raceWeekEasy !== undefined && basis.raceWeekEasy < basis.easy && state.race.goal === 'finish' && state.plan.workouts.some((w) =>
    w.status !== 'dropped' && w.dayId !== null && daysBetween(w.dayId, state.race.date) < 7 && w.durationMin === basis.raceWeekEasy) ? basis.raceWeekEasy : undefined
  const source = { logs: ko ? '최근 체크인' : 'recent check-ins', reported: ko ? '직접 입력' : 'your reported time', default: ko ? '경험 수준 기본값' : 'default for your experience' }
  return <section className="card" aria-label={ko ? '이번 주 훈련 추천 기준' : 'Basis for this week’s training'}>
    <h2>{ko ? '이번 주 훈련 추천 기준' : 'Basis for this week’s training'}</h2>
    {evidence.recovery && <p>{evidence.recovery.reason === 'fatigue'
      ? (ko ? `${fmtDay(evidence.recovery.day, lang)} 피로로 운동을 건너뛴 기록을 반영해 주 초반에 짧은 회복 운동을 우선했어요.` : `The ${fmtDay(evidence.recovery.day, lang)} fatigue check-in prioritizes short recovery runs early in the week.`)
      : (ko ? `${fmtDay(evidence.recovery.day, lang)} 체감 강도가 높았던 기록을 반영해 주 초반에 짧은 회복 운동을 우선했어요.` : `The high-effort check-in on ${fmtDay(evidence.recovery.day, lang)} prioritizes short recovery runs early in the week.`)}</p>}
    <p className="muted small">{ko ? `최장 러닝 ${t.min(basis.longest)} (${source[evidence.longest]}) · 평소 이지런 ${t.min(basis.easy)} (${source[evidence.easy]})`
      : `Longest run ${t.min(basis.longest)} (${source[evidence.longest]}) · Easy run ${t.min(basis.easy)} (${source[evidence.easy]})`}</p>
    {stretch && <p className="muted small">{ko ? `이번 주에는 한 번을 ${t.min(stretch)}으로 조금 더 길게 달려요. 최장 러닝보다 5분 넘게 늘리지 않아요.`
      : `One run this week goes a little longer, to ${t.min(stretch)}: no more than 5 minutes past your longest run.`}</p>}
    {raceWeekEasy && <p className="muted small">{ko ? `대회 전 마지막 6일의 이지런은 ${t.min(raceWeekEasy)}으로 줄였어요.`
      : `Easy runs in the last 6 days before the race are cut to ${t.min(raceWeekEasy)}.`}</p>}
    {evidence.runs === 0 && <p className="muted small">{ko ? '최근 30일간 완주·단축 기록이 없어서 입력한 시간과 경험 수준을 사용했어요.' : 'No completed or shortened runs were logged in the past 30 days, so the estimate uses your reported times and experience.'}</p>}
  </section>
}
