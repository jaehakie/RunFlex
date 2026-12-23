import { CalendarDays, ClipboardCheck, Flag, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { raceKey, taskStatus } from '../../core/tasks'
import type { PrepTaskKind, RaceGoal } from '../../core/types'
import type { Ui } from '../App'
import { fmtDay, fmtTime } from '../text/i18n'
import { FeatureLink, MoreLink, PageIntro } from '../components/ScreenLayout'
import { TaskCard } from '../components/TaskCard'
import type { HistoryEntry } from '../state/workspace'

export function PreparationView({ ui }: { ui: Ui }) {
  const { state, lang, t, navigate } = ui
  const missed = ui.preparationMiss?.()
  const open = state.tasks.filter((task) => taskStatus(task, state.plan.workouts, state.now) === 'open')
  const proposal = open.some((task) => state.pending && taskStatus(task, state.pending.workouts, state.now) === 'scheduled')
  const ko = lang === 'ko'
  const missedLabels = {
    skipped: ko ? '건너뛴 롱런' : 'Skipped long run',
    canceled: ko ? '취소된 롱런' : 'Canceled long run',
    unlogged: ko ? '기록 없이 지난 롱런' : 'Long run without a check-in',
  }
  return <>
    <PageIntro title={missed && open.length ? (ko ? '놓친 준비도 이어서 하면 돼요' : 'Pick up where you left off')
      : (ko ? '레이스 전에 미리 연습해요' : 'Get ready for race day')}
      kicker={state.tasks.length > 0 ? `${state.race.name[lang]}${state.race.date ? ` · ${fmtDay(state.race.date, lang)}` : ''}` : undefined}>
      {ko ? '롱런을 하면서 대회 당일에 필요한 것들을 연습해요.' : 'Practice what race day needs during your long runs.'}
    </PageIntro>
    {missed && open.length > 0 && <section className="card prep-context">
      <div className="section-icon peach"><CalendarDays size={20} aria-hidden="true" /></div>
      <div>
        <h2>{missedLabels[missed.reason]}</h2>
        <p className="muted small">{fmtDay(missed.dayId, lang)}{missed.start !== null && ` · ${fmtTime(missed.start, missed.zone)}`}</p>
      </div>
    </section>}
    <TaskCard ui={ui} showProgress />
    {proposal ? <FeatureLink icon={Sparkles} title={ko ? '준비 과제 재배치 보기' : 'Review the new preparation slot'} onClick={() => navigate('coach')} />
      : open.length > 0 && <div className="card prep-note">
        {state.dismissed ? <><p>{ko ? '현재 계획을 유지하고 있어요. 원하면 변경안을 다시 열 수 있어요.' : 'Your current plan is in place. You can reopen the suggestion.'}</p>
          <button type="button" className="link" onClick={() => { ui.dispatch({ type: 'review' }); navigate('coach') }}>{t.today.review}</button></>
          : <><p>{ko ? '아직 남은 과제를 연습할 롱런 시간이 없어요. 시간이 열리면 새로 제안할게요.' : 'There is no suitable long-run slot yet. Check back after your availability changes.'}</p>
            {state.scenario.source === 'google' && <button type="button" className="link" disabled={ui.calendar.syncing} onClick={() => { void ui.calendar.sync(false, true) }}>{t.calendar.refresh}</button>}</>}
      </div>}
    <section className="card feature-menu" aria-label={ko ? '더 보기' : 'More'}>
      <FeatureLink icon={ClipboardCheck} title={t.checkIn.title} description={ko ? '달린 뒤 과제 결과를 남겨요' : 'Record task results after your run'} onClick={() => navigate('checkin')} />
      <FeatureLink icon={Flag} title={ko ? '준비 과제 완료 기록' : 'Preparation records'} onClick={() => navigate('prep-history')} />
    </section>
  </>
}

export function PreparationHistory({ ui }: { ui: Ui }) {
  const { lang } = ui
  const groups = new Map<string, { race: RaceGoal; entries: HistoryEntry[] }>()
  for (const entry of ui.history()) {
    const race = entry.log.preparation?.race
    if (!race) continue
    const id = raceKey(race)
    const group = groups.get(id)
    if (group) group.entries.push(entry)
    else groups.set(id, { race: id === raceKey(ui.state.race) ? ui.state.race : race, entries: [entry] })
  }
  if (!groups.size) return <p className="card muted">{lang === 'ko' ? '롱런을 체크인하면 대회별 준비 기록이 여기에 표시돼요.' : 'Check in after a long run to see your preparation records by race.'}</p>
  return <>{Array.from(groups, ([id, { race, entries }]) => <section className="card" key={id}>
    <div className="prep-context">
      <div className="section-icon sage"><Flag size={20} aria-hidden="true" /></div>
      <div><h2>{race.name[lang]}</h2><p className="muted small">{fmtDay(race.date, lang)}</p></div>
    </div>
    <ul className="plain workout-history">
      {entries.map((entry) => <PreparationRecord key={`${entry.scenarioId}:${entry.log.workoutId}`} ui={ui} entry={entry} />)}
    </ul>
  </section>)}</>
}

function PreparationRecord({ ui, entry }: { ui: Ui; entry: HistoryEntry }) {
  const { log, scenarioId, zone } = entry
  const { lang, t, dispatch } = ui
  const tasks = log.preparation!.tasks
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<PrepTaskKind[]>([])
  const completed = log.outcome === 'skipped' ? [] : tasks.filter((task) => log.taskResults?.[task.id] === 'done').map((task) => task.kind)
  return <li className="prep-record">
    <div><strong>{t.workout.long}</strong> <span className="pill">{t.checkIn.outcome[log.outcome]}</span></div>
    <p className="muted small">{fmtDay(log.dayId, lang)} · {fmtTime(log.start, zone)}{log.outcome !== 'skipped' && ` · ${t.min(log.actualMin)}`}</p>
    {editing ? <form className="checkin-form" onSubmit={(event) => {
      event.preventDefault()
      dispatch({ type: 'correct-prep-record', scenarioId, workoutId: log.workoutId, completed: selected })
      setEditing(false)
    }}>
      <fieldset className="checkin-tasks">
        <legend>{t.checkIn.taskResults}</legend>
        {tasks.map((task) => <label className="prep-choice" key={task.id}>
          <input type="checkbox" checked={selected.includes(task.kind)} onChange={(event) => setSelected(
            event.target.checked ? [...selected, task.kind] : selected.filter((kind) => kind !== task.kind),
          )} /><span>{t.tasks.kind[task.kind]}</span>
        </label>)}
      </fieldset>
      <div className="actions"><button className="primary" type="submit">{lang === 'ko' ? '준비 과제 기록 저장하기' : 'Save preparation record'}</button>
        <button type="button" onClick={() => setEditing(false)}>{lang === 'ko' ? '취소' : 'Cancel'}</button></div>
    </form> : <>
      <ul className="plain prep-results">
        {tasks.map((task) => <li key={task.id}>
          <span>{t.tasks.kind[task.kind]}</span><span className="pill">{completed.includes(task.kind) ? t.checkIn.taskDone : t.checkIn.taskOpen}</span>
        </li>)}
      </ul>
      {log.outcome !== 'skipped' && <MoreLink onClick={() => { setSelected(completed); setEditing(true) }}>{lang === 'ko' ? '과제 기록 정정' : 'Correct preparation record'}</MoreLink>}
    </>}
  </li>
}
