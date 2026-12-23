import { ArrowRight, Bell, CalendarDays, Clock3, Route, ShieldCheck, Sparkles, Target, UserRound, Wifi, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { briefingOf } from '../../core/briefing'
import { canCheckIn } from '../../core/checkIn'
import { contextOf } from '../../core/engine'
import { taskStatus } from '../../core/tasks'
import { bufferSplit, type Effort } from '../../core/workouts'
import { estimateKm, mainEffort, paceRange } from '../../data/paceGuide'
import type { Ui } from '../App'
import { CalendarSettings } from '../components/CalendarSettings'
import { eventTitle, reasonText, workoutWhen } from '../text/describe'
import { fmtDay, fmtTime, pick } from '../text/i18n'
import { RunWeather, TravelCareNote } from '../components/RunCare'
import { DEFAULT_PACE_SEC, fmtPace } from '../state/runnerPrefs'
import { FeatureLink, MoreLink, Note, PageIntro } from '../components/ScreenLayout'
import { WorkoutEffort } from '../components/WorkoutEffort'
import { WorkoutAlternatives } from '../components/WorkoutAlternatives'

export function WorkoutDetail({ ui }: { ui: Ui }) {
  const { state, lang, t, navigate, destination } = ui
  const ko = lang === 'ko'
  const briefing = briefingOf(state, undefined, destination?.zone)
  const run = briefing.today
  const zone = briefing.day?.zone ?? state.scenario.profile.homeZone
  const checkIn = state.plan.workouts.some((w) => canCheckIn(contextOf(state), w))
  const buffer = bufferSplit(state.settings.bufferMin)
  const upcoming = run && run.workout.start !== null && run.workout.start >= state.now
  const paceSec = ui.prefs.paceSec ?? DEFAULT_PACE_SEC
  const paceText = (effort: Effort) => paceRange(effort, paceSec).map(fmtPace).join('–')
  return <div className="stack">
    <PageIntro kicker={briefing.day ? `${ko ? '오늘의 운동' : 'Today’s workout'} · ${fmtDay(briefing.day.id, lang)}` : undefined}
      title={run ? `${t.workout[run.workout.type]} · ${t.min(run.workout.durationMin)}` : t.today.details}>
      {run && t.purpose[run.workout.type]}
    </PageIntro>
    {run ? <>
      <dl className="card detail-metrics">
        <div><dt>{t.proposal.start}</dt><dd>{fmtTime(run.workout.start!, zone)}</dd></div>
        <div><dt>{ko ? '예상 거리' : 'Distance'}</dt><dd>{ko ? '약' : '~'} {estimateKm(run.workout.type, run.workout.durationMin, paceSec).toLocaleString(lang)} km</dd></div>
        <div><dt>{run.steps.length > 1 ? (ko ? '본 운동 페이스' : 'Main pace') : (ko ? '목표 페이스' : 'Target pace')}</dt><dd>{paceText(mainEffort(run.workout.type, run.workout.durationMin))}</dd></div>
      </dl>
      <TravelCareNote ui={ui} workout={run.workout} />
      <RunWeather ui={ui} workout={run.workout} />
      <section className="form-section">
        <div className="section-title"><h2>{ko ? '이렇게 진행해요' : 'How it goes'}</h2>
          <span>{fmtTime(run.block.start, zone)}–{fmtTime(run.block.end, zone)}</span></div>
        <ol className="step-list">
          {buffer.prepMin > 0 && <li><span>{ko ? '준비' : 'Preparation'}<small>{ko ? '옷을 갈아입고 가볍게 몸을 풀어요' : 'Get changed and loosen up'}</small></span><strong>{t.min(buffer.prepMin)}</strong></li>}
          {run.steps.map((step, i) => <li key={i}><span>{t.step(step)}<small>{t.effort[step.effort].split(':')[0]}{run.steps.length > 1 && ` · ${paceText(step.effort)} /km`}</small></span><strong>{t.min(step.minutes)}</strong></li>)}
          {buffer.cleanupMin > 0 && <li><span>{ko ? '정리' : 'Cleanup'}<small>{ko ? '걷기와 스트레칭으로 마무리해요' : 'Walk, stretch and wrap up'}</small></span><strong>{t.min(buffer.cleanupMin)}</strong></li>}
        </ol>
      </section>
      <Note><WorkoutEffort type={run.workout.type} lang={lang} /></Note>
      <p className="muted small">{ko ? `페이스는 편한 달리기 ${fmtPace(paceSec)} /km 기준이에요.` : `Paces are based on an easy pace of ${fmtPace(paceSec)} /km.`}{' '}
        <button type="button" className="link" onClick={() => navigate('settings')}>{ko ? '바꾸기' : 'Change'}</button></p>
      {run.tasks.length > 0 && <section className="card"><h2>{t.today.carries}</h2>
        <ul className="plain rows">{run.tasks.map((task) => <li key={task.id}><span className="row-copy"><strong>{t.tasks.kind[task.kind]}</strong><small>{t.tasks.detail[task.kind]}</small></span></li>)}</ul>
      </section>}
      {checkIn && <button type="button" className="primary" onClick={() => navigate('checkin')}>{t.checkIn.title}<ArrowRight size={16} aria-hidden="true" /></button>}
      {upcoming && !state.pending && <div className="actions">
        <button type="button" className="secondary" onClick={() => {
          ui.dispatch({ type: 'open-workout-editor', workoutId: run.workout.id }); navigate('coach')
        }}>{ko ? '이 운동 편집하기' : 'Edit this workout'}</button>
        <button type="button" className="secondary" onClick={() => {
          ui.dispatch({ type: 'rest-today', workoutId: destination ? run.workout.id : undefined }); navigate(destination ? 'travel-plan' : 'coach')
        }}>{t.proposal.rest}</button>
      </div>}
      <WorkoutAlternatives ui={ui} workout={run.workout} />
    </> : <>
      <p className="card muted">{briefing.next ? t.today.next(workoutWhen(state, lang, briefing.next, destination?.zone)) : t.today.noNext}</p>
      {checkIn && <button type="button" className="primary" onClick={() => navigate('checkin')}>{t.checkIn.title}<ArrowRight size={16} aria-hidden="true" /></button>}
    </>}
    {destination && <FeatureLink icon={Route} title={ko ? '현지 코스와 날씨' : 'Local routes and weather'} onClick={() => navigate('travel')} />}
  </div>
}

export function ConflictView({ ui }: { ui: Ui }) {
  const { state, lang, t, navigate, dispatch, destination } = ui
  const ko = lang === 'ko'
  const plan = state.pending?.workouts ?? state.plan.workouts
  const removedLong = plan.find((w) => w.plannedType === 'long' && w.status === 'dropped')
  const open = state.tasks.filter((task) => taskStatus(task, plan) === 'open')
  const longReason = removedLong && state.pending?.reasons[removedLong.id]
  const canReview = Boolean(state.pending || state.conflicts.length > 0 || state.dismissed)
  return <div className="stack">
    <PageIntro kicker={ko ? '계획 확인이 필요해요' : 'Your plan needs a look'} title={removedLong ? (ko ? '롱런을 넣을 시간이 아직 없어요' : 'There is no suitable slot for the long run yet')
      : (ko ? '운동 시간이 일정과 겹쳐요' : 'A run overlaps your calendar')} />
    <section className="card conflict-card">
      <span className="section-icon peach"><CalendarDays size={19} strokeWidth={1.8} aria-hidden="true" /></span>
      <div className="stack">
      {longReason && <p>{reasonText(state, lang, longReason)}</p>}
      {!longReason && removedLong && <p>{ko ? '준비와 정리까지 포함해 달릴 수 있는 시간을 찾지 못했어요.' : 'There is no available window for the run and its buffer.'}</p>}
      {!!state.conflicts.length && <ul className="plain">{state.conflicts.map((conflict) => {
        const run = state.plan.workouts.find((w) => w.id === conflict.workoutId)
        return run && <li key={run.id}>{t.workout[run.type]} · {t.week.conflict(eventTitle(state, lang, conflict.eventId))}</li>
      })}</ul>}
      {!removedLong && !state.conflicts.length && <p>{ko ? '지금은 겹치는 일정이 없어요.' : 'Nothing overlaps right now.'}</p>}
      {!!open.length && <p><span className="pill warn">{open.map((task) => t.tasks.kind[task.kind]).join(' · ')} · {ko ? '미해결' : 'Open'}</span></p>}
      </div>
    </section>
    <section className="form-section">
      <h2>{ko ? '이렇게 할 수 있어요' : 'What you can do'}</h2>
      <div className="card feature-menu">
        {canReview && <FeatureLink icon={Clock3} title={ko ? '다른 시간 찾아보기' : 'Look for another time'} description={ko ? '변경 제안에서 가능한 시간을 확인해요' : 'Review the suggested update'} onClick={() => {
          if (!state.pending) dispatch({ type: 'review' })
          navigate(destination ? 'travel-plan' : 'coach')
        }} />}
        <FeatureLink icon={Target} title={ko ? '미해결 과제 확인하기' : 'Check open preparation tasks'} description={ko ? '시간이 열리면 다시 제안해요' : 'They come back when time opens up'} onClick={() => navigate('tasks')} />
      </div>
    </section>
    <button type="button" className="secondary" onClick={() => navigate('week')}>{ko ? '기존 주간 계획 보기' : 'View the current weekly plan'}<ArrowRight size={16} aria-hidden="true" /></button>
    <p className="muted small">{ko ? '변경안을 적용하기 전에는 기존 계획을 유지해요.' : 'Your current plan stays in place until you apply a change.'}</p>
  </div>
}

export function NotificationView({ ui, children }: { ui: Ui; children: ReactNode }) {
  const ko = ui.lang === 'ko'
  return <div className="stack">
    <PageIntro kicker={ko ? '나의 알림' : 'My alerts'} title={ko ? '필요한 소식만 받아볼게요' : 'Only the updates you need'}>
      {ko ? '받고 싶은 알림을 직접 고를 수 있어요.' : 'Choose which alerts you want to receive.'}
    </PageIntro>
    <Note icon={Bell}>{ko ? '일정이나 체크인으로 계획이 바뀌면 앱 화면에서 바로 알려드려요.' : 'RunFlex shows a notice in the app whenever your calendar or a check-in changes the plan.'}</Note>
    {children}
    <MoreLink center onClick={() => ui.navigate('coach')}>{ko ? '코치 화면 보기' : 'Open Coach'}</MoreLink>
  </div>
}

export function ConnectionView({ ui }: { ui: Ui }) {
  const { lang, t, online, navigate } = ui
  const ko = lang === 'ko'
  return <div className="stack">
    <PageIntro kicker={ko ? '연결 상태' : 'Connection'} title={online ? (ko ? '연결 상태를 확인해요' : 'Check your connections') : (ko ? '연결이 잠시 원활하지 않아요' : 'The connection is unstable')}>
      {ko ? '연결이 끊겨도 저장된 계획은 그대로 볼 수 있어요.' : 'Your saved plan stays available even when a connection drops.'}
    </PageIntro>
    <section className="card journey-info" aria-live="polite">
      <span className="section-icon">{online ? <Wifi size={19} strokeWidth={1.8} aria-hidden="true" /> : <WifiOff size={19} strokeWidth={1.8} aria-hidden="true" />}</span>
      <div className="row-copy"><strong>{online ? (ko ? '기기가 온라인이에요' : 'Your device is online') : (ko ? '인터넷 연결이 끊겼어요' : 'Your device is offline')}</strong>
        <small>{online ? (ko ? '일정과 날씨를 새로 확인할 수 있어요.' : 'Calendar and weather can be refreshed.') : (ko ? '다시 연결되면 최신 일정을 확인해요.' : 'RunFlex checks again once you reconnect.')}</small></div>
    </section>
    <CalendarSettings ui={ui} />
    <section className="card feature-menu">
      <FeatureLink icon={Route} title={ko ? '여행 날씨와 코스 다시 확인' : 'Retry travel weather and routes'}
        description={ko ? '조회 결과는 여행 화면에서 볼 수 있어요.' : 'See lookup results on the Travel screen.'} onClick={() => navigate('travel')} />
      <FeatureLink icon={CalendarDays} title={t.week.title} onClick={() => navigate('week')} />
    </section>
  </div>
}

export function ProfileView({ ui, onSetup, onAccount, account }: { ui: Ui; onSetup?: () => void; onAccount: () => void; account?: string }) {
  const { state, lang, navigate } = ui
  const ko = lang === 'ko'
  return <div className="stack">
    <PageIntro kicker="My RunFlex" title={ko ? '내 정보와 기록을 관리해요' : 'Manage your profile and records'}>
      {ko ? '언제든 나에게 맞게 바꿀 수 있어요.' : 'Change anything to suit you, any time.'}
    </PageIntro>
    <section className="card sage journey-card">
      <span className="avatar" aria-hidden="true">{account?.slice(0, 1) ?? <UserRound size={18} />}</span>
      <div className="row-copy"><strong>{account ?? (ko ? '게스트 러너' : 'Guest runner')}</strong>
        <small>{pick(state.race.name, lang)}{state.race.date && ` · ${fmtDay(state.race.date, lang)}`}</small></div>
      <span className="pill accent">{account ? (ko ? '동기화' : 'Synced') : (ko ? '이 기기' : 'This device')}</span>
    </section>
    <section className="form-section">
      <h2>{ko ? '나의 설정' : 'My settings'}</h2>
      <div className="card feature-menu">
        <FeatureLink icon={Target} title={ko ? '목표와 운동 기록' : 'Goal and workout history'} description={ko ? '목표일과 달려온 과정' : 'Race date and your progress'} onClick={() => navigate('history')} />
        {onSetup && <FeatureLink icon={Sparkles} title={ko ? '내 러닝 계획 만들기' : 'Create a personal plan'} description={ko ? '목표와 선호 시간으로 첫 계획을 만들어요' : 'Start from your goal and preferred times'} onClick={onSetup} />}
        <FeatureLink icon={CalendarDays} title={ko ? '연결된 캘린더' : 'Connected calendar'} description={ko ? '읽기 전용 연결 관리' : 'Manage read-only access'} onClick={() => navigate('calendar')} />
      </div>
    </section>
    <section className="form-section">
      <h2>{ko ? '데이터와 계정' : 'Data and account'}</h2>
      <div className="card feature-menu">
        <FeatureLink icon={ShieldCheck} title={ko ? '계정과 데이터 관리' : 'Manage account and data'}
          description={ko ? '로그인, 내보내기와 삭제' : 'Sign in, export and deletion'} onClick={onAccount} />
      </div>
    </section>
  </div>
}
