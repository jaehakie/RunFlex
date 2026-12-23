import { ArrowRight, CalendarDays, Check, Clock3, FileText, Footprints, Route, Sparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Lang } from '../../core/types'
import { initState } from '../../core/engine'
import { localDate, weekdayOf } from '../../core/time'
import { buffers, defaultSetup, experiences, goalNames, goals, isReportedRunMin, isSetup, MAX_REPORTED_RUN_MIN, starterScenario, times, trainingBasis, type PlanSeed, type TrainingSetup } from '../../data/trainingSetup'
import type { Ui } from '../App'
import { workoutWhen } from '../text/describe'
import { pick } from '../text/i18n'
import { Brand, Chips, FieldRow, Note, PageIntro, TopBar } from '../components/ScreenLayout'

const DRAFT_KEY = 'runflex.setup-draft'
const days = {
  ko: ['일', '월', '화', '수', '목', '금', '토'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
}
const dayOrder = [1, 2, 3, 4, 5, 6, 0]
const words = {
  ko: {
    experience: ['이제 시작해요', '꾸준히 달리고 있어요', '대회 경험이 있어요'],
    time: ['아침', '낮', '저녁'],
  },
  en: {
    experience: ['Just starting', 'Running regularly', 'Race experience'],
    time: ['Morning', 'Daytime', 'Evening'],
  },
}

type Step = 'welcome' | 'sign-in' | 'goal' | 'availability' | 'calendar' | 'preview'

function restoreDraft(): TrainingSetup {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null')
    if (isSetup(draft)) return draft
  } catch { /* Continue with the default form if storage is unavailable. */ }
  return defaultSetup
}

function Next({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button className="primary journey-action" type="button" onClick={onClick} disabled={disabled}>{children}<ArrowRight size={17} aria-hidden="true" /></button>
}

export function Onboarding({ ui, fromCalendar, needsProfile, initialSetup, onFinish, onCancel, useSample, onAccount, setLang }: {
  ui: Ui; fromCalendar: boolean; needsProfile: boolean; initialSetup?: TrainingSetup;
  onFinish: (seed: PlanSeed) => void; onCancel?: () => void; useSample: () => void; onAccount: () => void; setLang: (lang: Lang) => void
}) {
  const { calendar, lang, t } = ui
  const ko = lang === 'ko'
  const say = (kor: string, eng: string) => ko ? kor : eng
  const [draft, setDraft] = useState(() => initialSetup ?? restoreDraft())
  const [step, setStep] = useState<Step>(needsProfile || initialSetup ? 'goal' : fromCalendar ? 'calendar' : 'welcome')
  const [preview, setPreview] = useState<PlanSeed | null>(null)
  const [goalChecked, setGoalChecked] = useState(false)
  const fieldsId = useId()
  const root = useRef<HTMLElement>(null)
  const focusedStep = useRef(step)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const today = localDate(Date.now(), zone)
  const dateError = !draft.date && draft.goal !== 'habit'
    ? say('하프 또는 풀코스 목표를 선택했다면 레이스 날짜를 입력해 주세요.', 'Enter a race date for a half marathon or marathon goal.')
    : draft.date && draft.date < today ? say('레이스 날짜는 오늘 이후로 선택해 주세요.', 'Choose today or a future date.') : null
  const minutesMessage = say(`0~${MAX_REPORTED_RUN_MIN}분 사이의 정수를 입력하거나 비워두세요.`,
    `Enter a whole number from 0 to ${MAX_REPORTED_RUN_MIN} minutes, or leave it blank.`)
  const longestError = goalChecked && !isReportedRunMin(draft.recentLongestMin)
  const easyError = goalChecked && !isReportedRunMin(draft.usualEasyMin)
  const goalInvalid = !isSetup({ ...draft, days: defaultSetup.days }) || Boolean(dateError)
  const prev: Partial<Record<Step, Step>> = { 'sign-in': 'welcome', goal: 'welcome', availability: 'goal', calendar: 'availability', preview: 'calendar' }
  useEffect(() => {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) } catch { /* Keep this tab's draft in memory. */ }
  }, [draft])
  useEffect(() => {
    if (focusedStep.current !== step) {
      focusedStep.current = step
      root.current?.focus()
    }
  }, [step])

  function prepare(connected: boolean) {
    if (goalInvalid) {
      setGoalChecked(true)
      setStep('goal')
      return
    }
    if (!isSetup(draft)) {
      setStep('availability')
      return
    }
    const snapshot = connected ? calendar.snapshot : null
    if (connected && !snapshot) return
    const startedAt = snapshot?.now ?? Date.now()
    const setup = { ...draft, recentReportedAt: draft.recentLongestMin === undefined ? undefined : startedAt }
    const sameGoal = initialSetup && draft.goal === initialSetup.goal && draft.date === ui.state.race.date
    setPreview({ setup, startedAt, zone: snapshot?.zone ?? zone, training: trainingBasis(setup, [], startedAt),
      events: snapshot?.events ?? [], key: snapshot?.key, race: sameGoal ? ui.state.race : undefined, policy: 'race-aware' })
    setStep('preview')
  }

  function continueToAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGoalChecked(true)
    if (!goalInvalid) {
      setStep('availability')
      return
    }
    event.currentTarget.querySelector<HTMLElement>(dateError ? '[name="raceDate"]'
      : !isReportedRunMin(draft.recentLongestMin) ? '[name="recentLongestMin"]'
        : !isReportedRunMin(draft.usualEasyMin) ? '[name="usualEasyMin"]' : 'input')?.focus()
  }

  function finish(seed: PlanSeed) {
    try { sessionStorage.removeItem(DRAFT_KEY) } catch { /* The confirmed preferences are stored with the plan. */ }
    onFinish(seed)
  }

  const firstPlan = preview && step === 'preview' ? initState(starterScenario(preview), { bufferMin: draft.bufferMin }) : null
  const runs = firstPlan?.plan.workouts.filter((w) => w.status === 'planned').sort((a, b) => a.start! - b.start!) ?? []
  const order: Step[] = ['goal', 'availability', 'calendar', 'preview']
  const titles: Record<Step, string> = {
    welcome: 'RunFlex', 'sign-in': say('로그인', 'Sign in'), goal: say('목표 설정', 'Your goal'), availability: say('가능한 시간', 'Availability'),
    calendar: say('캘린더 연결', 'Calendar'), preview: say('첫 계획 확인', 'First plan'),
  }
  const stepNo = order.indexOf(step) + 1
  const kicker = stepNo ? `STEP ${String(stepNo).padStart(2, '0')} / 04` : undefined
  const goBack = prev[step] || onCancel ? () => {
    const previous = prev[step]
    if (previous) setStep(previous)
    else onCancel?.()
  } : undefined
  const selectedDays = dayOrder.filter((day) => draft.days.includes(day)).map((day) => days[lang][day]).join(' · ')
  return <>
    <header className={goBack ? 'topbar' : 'topbar is-home'}>
      {goBack ? <TopBar lang={lang} title={titles[step]} onBack={goBack} step={stepNo ? { index: stepNo, total: order.length } : undefined} /> : <Brand />}
    </header>
    <main className="content journey" tabIndex={-1} ref={root} id="onboarding">
    {step === 'welcome' && <div className="welcome-flow">
      <div className="welcome-art" aria-hidden="true">
        <span className="welcome-orbit orbit-one" /><span className="welcome-orbit orbit-two" />
        <span className="welcome-track"><Route size={40} strokeWidth={1.6} /></span><span className="welcome-dot" />
        <span className="welcome-tag tag-one">YOUR PACE</span><span className="welcome-tag tag-two">YOUR DAYS</span>
      </div>
      <div className="page-heading">
        <p className="eyebrow">Run with your life</p>
        <h1>{say('일정에 맞춰 달리는', 'Run with your schedule')}<br />{say('나만의 러닝 코치', 'Your running coach')}</h1>
        <p>{say('바쁜 하루가 달라져도 괜찮아요. 내 일상에 맞는 계획을 함께 찾아요.', 'When your day changes, find a running plan that fits.')}</p>
      </div>
      <div className="journey-actions">
        <Next onClick={() => setStep('sign-in')}>{say('로그인하고 시작하기', 'Sign in to get started')}</Next>
        <button className="secondary journey-action" type="button" onClick={() => setStep('goal')}>{say('먼저 둘러보기', 'Get started without an account')}</button>
        <div className="welcome-footer">
          {!onCancel && <button className="link" type="button" onClick={useSample}>{say('샘플 일정으로 둘러보기', 'Explore a sample schedule')}</button>}
          <button className="link" type="button" lang={ko ? 'en' : 'ko'} onClick={() => setLang(ko ? 'en' : 'ko')}>{ko ? 'English' : '한국어로 보기'}</button>
        </div>
      </div>
    </div>}

    {step === 'sign-in' && <>
      <PageIntro kicker="Welcome to RunFlex" title={say('다시 만난 러닝, 여기서 이어가요', 'Pick up your running here')}>
        {say('기록과 계획을 여러 기기에서 이어볼 수 있어요.', 'Keep your plans and records across devices.')}
      </PageIntro>
      <section className="card sage journey-card">
        <span className="avatar" aria-hidden="true">R</span>
        <div className="row-copy"><strong>{say('내 기록은 그대로', 'Your records stay with you')}</strong>
          <small>{say('RunFlex 계정으로 계획과 운동 기록을 동기화해요.', 'A RunFlex account syncs your plans and workout history.')}</small></div>
        <Sparkles size={18} aria-hidden="true" />
      </section>
      <div className="journey-actions">
        <Next onClick={onAccount}>{say('RunFlex 계정으로 계속하기', 'Open RunFlex account')}</Next>
        <p className="divider">{say('또는', 'or')}</p>
        <button className="secondary journey-action" type="button" onClick={() => setStep('goal')}>{say('로그인 없이 시작하기', 'Continue as a guest')}</button>
      </div>
      <p className="muted small">{say('로그인하지 않아도 이 기기에 계획과 기록을 저장해요.', 'Without an account, your plan and records stay on this device.')}</p>
    </>}

    {step === 'goal' && <form className="journey-goal-form" noValidate onSubmit={continueToAvailability}>
      <PageIntro kicker={kicker} title={say('어떤 목표를 향해 달리고 있나요?', 'What are you running toward?')}>
        {say('지금의 목표에 맞는 계획을 준비해요.', 'Your plan starts from the goal you choose.')}
      </PageIntro>
      <Chips title={say('나의 목표', 'Running goal')} values={goals} selected={[draft.goal]}
        onSelect={(goal) => setDraft({ ...draft, goal })} label={(goal) => pick(goalNames[goal], lang)} />
      <div className="form-section">
        <label className="form-label" htmlFor={`${fieldsId}-race-input`}>{draft.goal === 'habit' ? say('목표 날짜', 'Target date') : say('레이스 날짜', 'Race date')}{draft.goal === 'habit' && <small>{say('선택', 'optional')}</small>}</label>
        <input id={`${fieldsId}-race-input`} name="raceDate" type="date" min={today} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })}
          required={draft.goal !== 'habit'} aria-invalid={goalChecked && Boolean(dateError)}
          aria-describedby={goalChecked && dateError ? `${fieldsId}-date` : undefined} />
        {goalChecked && dateError && <small className="alert" id={`${fieldsId}-date`} role="alert">{dateError}</small>}
      </div>
      <Chips title={say('요즘 러닝은 어떤가요?', 'Running experience')} values={experiences} selected={[draft.experience]}
        onSelect={(experience) => setDraft({ ...draft, experience })} label={(_, i) => words[lang].experience[i]!} />
      <div className="form-section">
        <p className="form-label">{say('최근 러닝', 'Recent running')}<small>{say('선택', 'optional')}</small></p>
        <div className="field-group">
          <FieldRow htmlFor={`${fieldsId}-longest-input`} hint={say('가장 길게 달린 한 번의 시간', 'Your single longest run')}
            label={<>{say('최근 30일 최장 러닝', 'Longest run in the last 30 days')}<span className="visually-hidden">{say(' (분, 선택)', ' (minutes, optional)')}</span></>}>
            <span className="unit-input"><input id={`${fieldsId}-longest-input`} name="recentLongestMin" type="number" inputMode="numeric" min={0} max={MAX_REPORTED_RUN_MIN} step={1} value={draft.recentLongestMin ?? ''}
              aria-invalid={longestError} aria-describedby={longestError ? `${fieldsId}-longest` : undefined}
              onChange={(e) => setDraft({ ...draft, recentLongestMin: e.target.value === '' ? undefined : Number(e.target.value) })} /><span aria-hidden="true">{say('분', 'min')}</span></span>
            {longestError && <small className="alert" id={`${fieldsId}-longest`} role="alert">{minutesMessage}</small>}
          </FieldRow>
          <FieldRow htmlFor={`${fieldsId}-easy-input`} hint={say('보통 한 번에 달리는 시간', 'A typical relaxed run')}
            label={<>{say('평소 편하게 달리는 시간', 'Usual easy run')}<span className="visually-hidden">{say(' (분, 선택)', ' (minutes, optional)')}</span></>}>
            <span className="unit-input"><input id={`${fieldsId}-easy-input`} name="usualEasyMin" type="number" inputMode="numeric" min={0} max={MAX_REPORTED_RUN_MIN} step={1} value={draft.usualEasyMin ?? ''}
              aria-invalid={easyError} aria-describedby={easyError ? `${fieldsId}-easy` : undefined}
              onChange={(e) => setDraft({ ...draft, usualEasyMin: e.target.value === '' ? undefined : Number(e.target.value) })} /><span aria-hidden="true">{say('분', 'min')}</span></span>
            {easyError && <small className="alert" id={`${fieldsId}-easy`} role="alert">{minutesMessage}</small>}
          </FieldRow>
        </div>
        <Note>{say('비워두면 러닝 경험에 맞춰 계획해요. 목표는 나중에도 바꿀 수 있어요.', 'Leave these blank to plan from your experience. You can change your goal later.')}</Note>
      </div>
      {goalChecked && goalInvalid && !dateError && !longestError && !easyError &&
        <p className="alert" role="alert">{say('목표와 날짜를 다시 확인해 주세요.', 'Check your goal and date.')}</p>}
      <button className="primary journey-action" type="submit">
        {say('가능한 시간 설정하기', 'Set my availability')}<ArrowRight size={17} aria-hidden="true" />
      </button>
    </form>}

    {step === 'availability' && <>
      <PageIntro kicker={kicker} title={say('언제 달리면 가장 편할까요?', 'When is it easiest to run?')}>
        {say('계획을 제안할 때 선호하는 시간을 살펴요.', 'Your plan favors the times you choose.')}
      </PageIntro>
      <Chips title={say('달리기 좋은 요일', 'Preferred days')} values={dayOrder} selected={draft.days} variant="days"
        onSelect={(day) => setDraft({ ...draft, days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day] })}
        label={(day) => days[lang][day]!} />
      <Chips title={say('선호하는 시간대', 'Preferred time of day')} values={times} selected={[draft.time]}
        onSelect={(time) => setDraft({ ...draft, time })} label={(_, i) => words[lang].time[i]!} />
      <Chips title={say('주당 목표 횟수', 'Runs per week')} values={[2, 3, 4] as const} selected={[draft.runs]}
        onSelect={(runs) => setDraft({ ...draft, runs })} label={(runs) => say(`주 ${runs}회`, `${runs} per week`)} />
      <div className="field-group">
        <FieldRow htmlFor={`${fieldsId}-buffer`} label={t.settings.buffer} hint={say('운동 전후 여유 시간이에요', 'Time to get ready and clean up')}>
          <select id={`${fieldsId}-buffer`} value={draft.bufferMin} onChange={(e) => setDraft({ ...draft, bufferMin: Number(e.target.value) })}>
            {buffers.map((n) => <option key={n} value={n}>{t.min(n)}</option>)}
          </select>
        </FieldRow>
      </div>
      {!draft.days.length ? <p className="alert" role="status">{say('달릴 수 있는 요일을 하나 이상 골라 주세요.', 'Choose at least one day when you can run.')}</p>
        : draft.days.length < draft.runs && <Note>{say('고른 요일이 목표 횟수보다 적으면, 달릴 수 있는 횟수만 계획에 넣어요.', 'If you select fewer days than your goal, the plan uses the days you can run.')}</Note>}
      <Next disabled={!draft.days.length} onClick={() => setStep('calendar')}>{say('캘린더 연결 살펴보기', 'Review calendar options')}</Next>
    </>}

    {step === 'calendar' && <>
      <PageIntro kicker={`${kicker} · ${say('선택 사항', 'Optional')}`} title={say('일정까지 고려하면 더 편해요', 'Work around your calendar')}>
        {say('바쁜 시간과 겹치지 않도록 계획을 살펴볼게요.', 'RunFlex plans around the times you are busy.')}
      </PageIntro>
      <div className="journey-consent" aria-hidden="true">
        <span className="section-icon"><CalendarDays size={24} strokeWidth={1.7} /></span><span className="consent-dots">···</span>
        <span className="section-icon solid"><Sparkles size={24} strokeWidth={1.7} /></span>
        <small>{say('내 캘린더', 'My calendar')}</small><small>RunFlex</small>
      </div>
      <ul className="card plain rows">
        <li><span className="section-icon"><FileText size={18} strokeWidth={1.8} aria-hidden="true" /></span>
          <span className="row-copy"><strong>{say('일정은 읽기만 해요', 'Read-only access')}</strong><small>{say('바쁜 시간과 미정 여부만 살펴요. 제목과 메모는 가져오지 않아요.', 'Only busy and tentative times are read. Titles and notes stay in your calendar.')}</small></span></li>
        <li><span className="section-icon"><Check size={18} strokeWidth={1.8} aria-hidden="true" /></span>
          <span className="row-copy"><strong>{say('원본 일정은 수정하지 않아요', 'Your events are never changed')}</strong><small>{say('연결은 나중에 해제할 수 있어요.', 'You can disconnect at any time.')}</small></span></li>
      </ul>
      {calendar.problem && <p className="alert" role="alert">{calendar.problem === 'sync' ? t.calendar.syncFailed : t.calendar.connectionFailed}</p>}
      <div className="journey-actions">
        {!calendar.status ? <p className="muted small" role="status">{t.calendar.loading}</p> : calendar.status.calendarConnected ?
          (calendar.snapshot ? <Next onClick={() => prepare(true)}>{say('내 일정으로 첫 계획 보기', 'Preview with my calendar')}</Next>
            : <Next disabled={calendar.syncing} onClick={() => { void calendar.sync(false, true) }}>{calendar.syncing ? t.calendar.syncing : t.calendar.refresh}</Next>)
          : calendar.status.calendarConfigured ? <Next onClick={() => { void calendar.connect() }}>{t.calendar.connect}</Next>
            : <Note>{t.calendar.notConfigured}</Note>}
        <button type="button" className={calendar.status && !calendar.status.calendarConnected && !calendar.status.calendarConfigured ? 'primary journey-action' : 'secondary journey-action'}
          onClick={() => prepare(false)}>{say('연결 없이 첫 계획 보기', 'Preview without connecting')}</button>
      </div>
    </>}

    {step === 'preview' && firstPlan && preview && <>
      <PageIntro kicker={kicker} title={say('첫 계획을 함께 살펴봐요', 'Review your first plan')}>
        {say('마음에 들면 이 계획으로 시작해요. 설정은 다시 바꿀 수 있어요.', 'Start with this plan if it fits. You can still change your preferences.')}
      </PageIntro>
      <section className="card sage goal-card">
        <p className="eyebrow">My running goal</p>
        <h2>{pick(firstPlan.race.name, lang)}</h2>
        <p>{[draft.date && say(`목표일 ${draft.date.replaceAll('-', '.')}`, `Race day ${draft.date}`), say(`주 ${draft.runs}회`, `${draft.runs} per week`), words[lang].experience[experiences.indexOf(draft.experience)]].filter(Boolean).join(' · ')}</p>
        <p className="goal-card-meta"><Clock3 size={15} aria-hidden="true" /><span>{selectedDays} · {words[lang].time[times.indexOf(draft.time)]}</span></p>
      </section>
      <section className="form-section">
        <div className="section-title"><h2>{say('첫 주 훈련', 'First week')}</h2><span>{t.settings.buffer} {t.min(draft.bufferMin)}</span></div>
        {runs.length > 0 && <ul className="card plain journey-runs">{runs.map((run) => <li key={run.id}>
          <span className="section-icon sage"><Footprints size={18} strokeWidth={1.8} aria-hidden="true" /></span>
          <span><strong>{t.workout[run.type]}</strong><small className="muted">{workoutWhen(firstPlan, lang, run)}</small></span>
          <span className="pill accent">{days[lang][weekdayOf(run.dayId!)]}</span>
        </li>)}</ul>}
        {runs.length < draft.runs && <Note>{!runs.length && firstPlan.race.goal === 'finish' && firstPlan.race.date <= (firstPlan.scenario.days.at(-1)?.id ?? '')
            ? say('대회 전 선호 요일에 운동을 배치하지 못했어요. 목표일이나 달릴 수 있는 요일을 확인해 주세요.',
              'Your first week has no workout on a preferred day before the race. Check your race date and available days.')
          : say('달릴 수 있는 시간이 있는 날만 넣었어요. 요일이나 시간대를 바꾸면 다시 계산해요.',
            'The plan includes days with available time. Change your days or time of day to recalculate.')}</Note>}
        {firstPlan.plan.workouts.some((w) => w.type === 'long' && w.status === 'dropped') &&
          <Note warm>{say('롱런을 넣을 시간이 아직 없어요. 시간이 열리면 다시 제안해요.', 'There is no suitable slot for the long run yet. It comes back when time opens up.')}</Note>}
        {preview.key && <small className="journey-confirmation"><Check size={15} aria-hidden="true" />{say('Google 캘린더 일정을 반영했어요.', 'Includes your Google Calendar availability.')}</small>}
      </section>
      <div className="journey-actions">
        <Next onClick={() => finish(preview)}>{say('이 계획으로 시작하기', 'Confirm plan and go to Today')}</Next>
        <button type="button" className="link" onClick={() => setStep('availability')}>{say('가능한 시간 다시 설정하기', 'Change my availability')}</button>
        <button type="button" className="link" onClick={() => setStep('goal')}>{say('목표와 최근 러닝 다시 설정하기', 'Change my goal or recent running')}</button>
      </div>
    </>}
    </main>
  </>
}
