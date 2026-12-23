import { ArrowRight, BookOpen, CalendarDays, ChevronRight, CircleHelp, Ellipsis, Flag, History, House, Send, Sparkles, UserRound, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useReducer, useRef, useState } from 'react'
import { contextOf, type AppState } from '../core/engine'
import { canCheckIn } from '../core/checkIn'
import type { CalendarEvent, Lang, PrepMiss } from '../core/types'
import { calendarProblemText, useCalendar } from './state/calendar'
import { runnerMade } from './text/describe'
import { messages, type Messages } from './text/i18n'
import { RaceSettings, SettingsView } from './screens/SettingsView'
import { TodayView } from './screens/TodayView'
import { sydney, type Destination } from './state/travel'
import { loadPrefs, savePrefs, type RunnerPrefs } from './state/runnerPrefs'
import { WeekView } from './screens/WeekView'
import { canReviewEmptyPlan, changeHistory, loadWorkspace, manualEventsFor, preparationMiss, previousWeek, saveWorkspace, updateWorkspace, workspaceHistory, type HistoryEntry, type WorkspaceAction } from './state/workspace'
import { briefingOf } from '../core/briefing'
import { Brand, FeatureLink, MoreLink, PageIntro, TopBar } from './components/ScreenLayout'
import { ProposalCard } from './components/ProposalCard'
import { CheckInCard } from './components/CheckInCard'
import { WorkoutHistory } from './components/WorkoutHistory'
import { CalendarSettings } from './components/CalendarSettings'
import { useAccount } from './state/useAccount'
import { PushSettings, usePushAlerts } from './components/pushAlerts'
import { PreparationHistory, PreparationView } from './screens/PreparationView'
import { TravelCard } from './components/TravelCard'
import { TravelPlanView } from './screens/TravelPlanView'
import { Onboarding } from './screens/Onboarding'
import { ConnectionView, ConflictView, NotificationView, ProfileView, WorkoutDetail } from './screens/JourneyViews'
import { inTrip, loadTrips, saveTrips, tripAt, tripKey, type Trip } from './state/travel'
import { calendarWeek } from '../data/scenarios'
import type { TrainingSetup } from '../data/trainingSetup'
import type { RaceDayRecord } from '../data/raceDay'

const CalendarFileImport = lazy(() => import('./components/CalendarFileImport').then((module) => ({ default: module.CalendarFileImport })))
const WorkoutFileImport = lazy(() => import('./components/WorkoutFileImport').then((module) => ({ default: module.WorkoutFileImport })))
const AccountPanel = lazy(() => import('./components/AccountPanel').then((module) => ({ default: module.AccountPanel })))
const ChangeHistory = lazy(() => import('./screens/FinalExperiences').then((module) => ({ default: module.ChangeHistory })))
const RaceDay = lazy(() => import('./screens/FinalExperiences').then((module) => ({ default: module.RaceDay })))
const SchedulePreview = lazy(() => import('./screens/FinalExperiences').then((module) => ({ default: module.SchedulePreview })))
const SimulateView = lazy(() => import('./screens/SimulateView').then((module) => ({ default: module.SimulateView })))

export interface Ui {
  state: AppState
  dispatch: (action: WorkspaceAction) => void
  lang: Lang
  t: Messages
  calendar: ReturnType<typeof useCalendar>
  destination: Destination | null
  setDestination: (destination: Destination | null) => void
  trip: Trip | null
  trips: Trip[]
  setTrips: (trips: Trip[]) => boolean
  selectTrip: (trip: Trip) => void
  /** Choices kept on this device: easy pace, home area and saved routes. */
  prefs: RunnerPrefs
  setPrefs: (prefs: RunnerPrefs) => boolean
  hasPersonalPlan: boolean
  history: (since?: number) => HistoryEntry[]
  preparationMiss?: () => PrepMiss | undefined
  previousWeek: () => AppState | undefined
  changeHistory: () => ReturnType<typeof changeHistory>
  raceDays: Record<string, RaceDayRecord>
  upcomingSetup?: TrainingSetup
  reviewEmptyPlan?: () => void
  calendarProblem: string | null
  manualEvents?: CalendarEvent[]
  onCalendarSetup?: () => void
  online: boolean
  restoreChecking?: boolean
  restoreAccountError?: boolean
  /** The workout whose editor is open in the pending proposal. Kept here so it survives a visit to another tab. */
  editing: string | null
  setEditing: (workoutId: string | null) => void
  navigate: (screen: Screen) => void
}

const LANG_KEY = 'runflex.lang'

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY)
    if (saved === 'en' || saved === 'ko') return saved
  } catch {
    // Storage can be unavailable in private windows; fall back to the browser language.
  }
  return typeof navigator !== 'undefined' && navigator.language?.startsWith('ko') ? 'ko' : 'en'
}

const TAB_ICONS = { today: House, week: CalendarDays, coach: Sparkles, travel: Send, settings: Ellipsis }
type Tab = keyof typeof TAB_ICONS
const TABS = Object.keys(TAB_ICONS) as Tab[]
export type Screen = Tab | 'simulate' | 'tasks' | 'prep-history' | 'checkin' | 'history' | 'calendar' | 'travel-plan' |
  'profile' | 'notifications' | 'connection' | 'workout-detail' | 'conflict' | 'travel-setup' | 'schedule-preview' | 'change-history' | 'race-day'

export function App() {
  const account = useAccount()
  const [lang, setLang] = useState<Lang>(initialLang)
  const [accountOpen, setAccountOpen] = useState(false)
  useEffect(() => { if (account.importRequired) setAccountOpen(true) }, [account.importRequired])
  return <>
    <RunFlex key={`${account.user?.id ?? 'guest'}:${account.epoch}`} account={account} lang={lang} setLang={setLang} openAccount={() => setAccountOpen(true)} />
    {accountOpen && <Suspense fallback={<p className="visually-hidden" role="status">{lang === 'ko' ? '계정 화면을 불러오는 중이에요.' : 'Loading account settings…'}</p>}>
      <AccountPanel account={account} lang={lang} onClose={() => setAccountOpen(false)} />
    </Suspense>}
  </>
}

function RunFlex({ account, lang, setLang, openAccount }: {
  account: ReturnType<typeof useAccount>; lang: Lang; setLang: (lang: Lang) => void; openAccount: () => void
}) {
  const [workspace, rawDispatch] = useReducer(updateWorkspace, account.storage, loadWorkspace)
  const state = workspace.current
  const push = usePushAlerts(account.user?.id, state, lang)
  const [storageError, setStorageError] = useState(false)
  const [travelChoice, setDestination] = useState<Destination | null>()
  const [selectedTripKey, setSelectedTripKey] = useState<string>()
  const [trips, changeTrips] = useState(() => loadTrips(account.storage))
  const [online, setOnline] = useState(() => navigator.onLine)
  const [prefs, changePrefs] = useState(() => loadPrefs())
  const [openEditor, setOpenEditor] = useState<{ key: string; workoutId: string | null }>()
  const [fromCalendar] = useState(() => new URLSearchParams(window.location.search).has('calendar'))
  const [settingUp, setSettingUp] = useState(() => {
    try { return fromCalendar && sessionStorage.getItem('runflex.setup-draft') !== null } catch { return false }
  })
  const [calendarNeedsProfile, setCalendarNeedsProfile] = useState(false)
  const [emptyPlanSetup, setEmptyPlanSetup] = useState<TrainingSetup>()
  const [screen, setScreen] = useState<Screen>(() => fromCalendar ? 'calendar' : 'today')
  const [previous, setPrevious] = useState<Screen>('today')
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [restoreChecking, setRestoreChecking] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState('')
  const confirming = useRef(false)
  const main = useRef<HTMLElement>(null)
  const focusedScreen = useRef(screen)
  const onboarding = !workspace.started || settingUp
  const personalSeed = workspace.personalId ? workspace.sessions[workspace.personalId]?.starter : undefined
  const activeJournal = state.scenario.source === 'google' ? workspace.sessions[state.scenario.id] : undefined
  const activeKey = activeJournal?.starter?.key ?? activeJournal?.calendar?.key
  const calendar = useCalendar(workspace.calendarMode, (action) => {
    if (!onboarding && action.type === 'calendar-snapshot' && !workspace.personalId) {
      const { monday } = calendarWeek(action.now, action.zone)
      if (!workspace.calendarMode || !workspace.sessions[`google-${action.key}-${monday}`]) {
        setCalendarNeedsProfile(true)
        setSettingUp(true)
        return
      }
    }
    if (!onboarding) rawDispatch(action)
    setNoticeOpen(true)
  }, personalSeed?.zone ?? (workspace.calendarMode ? state.scenario.profile.homeZone : undefined), activeKey)

  useEffect(() => {
    setStorageError(!saveWorkspace(workspace, account.storage))
  }, [workspace, account.storage])

  useEffect(() => {
    document.documentElement.lang = lang
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      // Not saving the language is fine.
    }
  }, [lang])

  useEffect(() => {
    const check = () => setOnline(navigator.onLine)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => {
      window.removeEventListener('online', check)
      window.removeEventListener('offline', check)
    }
  }, [])

  useEffect(() => {
    if (state.scenario.source !== 'personal') return
    const tick = () => rawDispatch({ type: 'tick', now: Date.now() })
    tick()
    const timer = window.setInterval(tick, 30_000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick) }
  }, [state.scenario.id, state.scenario.source])

  const dispatch = (action: WorkspaceAction) => {
    if (action.type === 'apply' && state.scenario.source) {
      const proposal = state.pending
      if (!proposal || (action.proposalId && action.proposalId !== proposal.id) || confirming.current) return
      const restoring = proposal.intent?.kind === 'restore'
      if (restoring && !navigator.onLine) return
      const confirmation = { type: 'confirm-proposal' as const, proposalId: proposal.id, scenarioId: state.scenario.id, signature: proposal.signature }
      const google = state.scenario.source === 'google'
      if (google || (restoring && account.user)) {
        confirming.current = true
        if (restoring) { setRestoreChecking(true); setRestoreFailed('') }
        void (async () => {
          if (restoring && account.user && !(await account.verifyRestoreBase())) {
            setRestoreFailed(`${state.scenario.id}:${proposal.id}`)
            return
          }
          if (google && !(await calendar.sync(false, true))) return
          if (!restoring || navigator.onLine) rawDispatch(google ? confirmation : { ...confirmation, now: Date.now() })
        })().finally(() => { confirming.current = false; if (restoring) setRestoreChecking(false) })
      } else rawDispatch({ ...confirmation, now: Date.now() })
      setNoticeOpen(true)
      return
    }
    if (action.type === 'apply' && state.pending?.intent?.kind === 'restore' && !navigator.onLine) return
    rawDispatch(action.type === 'dismiss' && state.scenario.source ? { ...action, at: Date.now() } : action)
    // Saving race-day notes reports inline, so it must not reopen an older notice.
    if (action.type !== 'save-race-day') setNoticeOpen(action.type !== 'load' && action.type !== 'reset')
  }
  const navigate = (destination: Screen) => {
    if (screen === destination) return
    setPrevious(screen)
    setScreen(destination)
  }
  useEffect(() => {
    if (focusedScreen.current === screen) return
    focusedScreen.current = screen
    main.current?.focus({ preventScroll: true })
    document.documentElement.scrollTop = 0
  }, [screen])

  useEffect(() => {
    if ((screen === 'coach' || screen === 'travel-plan') && (state.notice === 'applied' || state.notice === 'dismissed') && noticeOpen) {
      setScreen(screen === 'coach' ? 'today' : 'travel')
    }
  }, [noticeOpen, screen, state.notice])

  const t = messages[lang]
  const sampleTravel = state.scenario.id === 'travel-weekend' && briefingOf(state).day?.zone === 'Australia/Sydney'
  const travelScreen = screen === 'travel' || screen === 'travel-plan' || screen === 'travel-setup'
  const viewedTrip = travelScreen && selectedTripKey ? trips.find((item) => tripKey(item) === selectedTripKey) : undefined
  const trip = viewedTrip ?? tripAt(trips, state.now) ?? (travelScreen ? trips[0] ?? null : null)
  const plannedDestination = trip && (inTrip(trip, state.now) || travelScreen) ? trip.destination : null
  const whereNow = plannedDestination ?? (sampleTravel ? sydney(lang) : null)
  // A place picked in the travel tab is somewhere to look at, so only the travel screens follow its clock. The other
  // screens stay on the runner's own time, which is local time only while a saved trip is under way.
  const destination = travelChoice === undefined || (travelChoice && !travelScreen) ? whereNow : travelChoice
  const setTrips = (next: Trip[]) => {
    if (!saveTrips(next, account.storage)) return false
    changeTrips(next)
    setDestination(undefined)
    return true
  }
  // Opening the editor for another workout, or a new proposal, starts from that proposal's own target again.
  const editKey = `${state.scenario.id}:${state.pending?.id}:${state.pending?.editTarget ?? ''}`
  const editing = openEditor?.key === editKey ? openEditor.workoutId : state.pending?.editTarget ?? null
  const ui: Ui = { state, dispatch, lang, t, calendar, destination, trip, trips, setTrips, navigate,
    editing, setEditing: (workoutId) => setOpenEditor({ key: editKey, workoutId }),
    setDestination: (next) => { setSelectedTripKey(undefined); setDestination(next) },
    selectTrip: (next) => { setDestination(undefined); setSelectedTripKey(tripKey(next)) },
    prefs, setPrefs: (next) => { const kept = savePrefs(next); changePrefs(next); return kept },
    hasPersonalPlan: Boolean(workspace.personalId), calendarProblem: calendar.problem, online, restoreChecking,
    restoreAccountError: restoreFailed === `${state.scenario.id}:${state.pending?.id}`,
    upcomingSetup: workspace.upcomingSetup, history: (since) => workspaceHistory(workspace, undefined, undefined, since), preparationMiss: () => preparationMiss(workspace),
    previousWeek: () => previousWeek(workspace), changeHistory: () => changeHistory(workspace), raceDays: workspace.raceDays ?? {}, manualEvents: manualEventsFor(workspace),
    onCalendarSetup: () => {
      try { sessionStorage.removeItem('runflex.setup-draft') } catch { /* Draft storage is optional. */ }
      setEmptyPlanSetup(undefined)
      setCalendarNeedsProfile(true)
      setSettingUp(true)
    },
    reviewEmptyPlan: canReviewEmptyPlan(workspace) ? () => {
      const setup = workspace.upcomingSetup!
      setEmptyPlanSetup({ ...setup, date: state.race.date, bufferMin: state.settings.bufferMin })
      setSettingUp(true)
    } : undefined }
  const quiet = state.notice === 'proposal-unchanged' || state.notice === 'still-dismissed' || state.notice === 'plan-still-valid'
  const ownChange = runnerMade(state.pending)
  const notice = !noticeOpen || !state.notice || quiet ? null
    : state.notice === 'new-proposal' && ownChange ? (lang === 'ko' ? '고른 내용으로 변경안을 만들었어요. 확인한 뒤 적용해 주세요.' : 'Your change is ready to review.')
    : t.notice[state.notice]
  const canReviewFromNotice = screen === 'week' || screen === 'settings' || screen === 'calendar' || screen === 'tasks'
  const labels = {
    coach: lang === 'ko' ? '코치' : 'Coach', travel: lang === 'ko' ? '여행' : 'Travel',
    settings: lang === 'ko' ? '더보기' : 'More', today: t.tabs.today, week: lang === 'ko' ? '주간 계획' : t.tabs.week,
  }
  const activeTab = screen === 'travel-plan' || screen === 'travel-setup' ? 'travel' : screen === 'tasks' || screen === 'prep-history' || screen === 'schedule-preview' ? 'week'
    : screen === 'workout-detail' || screen === 'checkin' || screen === 'race-day' ? 'today' : screen === 'conflict' || screen === 'change-history' ? 'coach'
    : ['simulate', 'calendar', 'history', 'profile', 'notifications', 'connection'].includes(screen) ? 'settings' : screen
  const ko = lang === 'ko'
  const canLog = state.plan.workouts.some((w) => canCheckIn(contextOf(state), w))
  const back = (fallback: Tab) => () => navigate(TABS.includes(previous as Tab) ? previous : fallback)
  const historyTitle = ko ? '운동 기록과 목표' : 'History and goals'
  const preparationHistoryTitle = ko ? '준비 과제 완료 기록' : 'Preparation records'
  const bars: Record<Exclude<Screen, 'today'>, { title: string; back?: () => void }> = {
    week: { title: labels.week },
    coach: { title: ko ? '계획 확인' : 'Plan review', back: back('today') },
    travel: { title: ko ? '여행 모드' : 'Travel mode', back: back('today') },
    settings: { title: labels.settings, back: back('today') },
    'schedule-preview': { title: ko ? '내 일정으로 미리보기' : 'Preview my schedule', back: back('week') },
    'change-history': { title: ko ? '계획 변경 이력' : 'Plan change history', back: back('coach') },
    'race-day': { title: ko ? '나의 레이스' : 'My race', back: () => navigate(previous === 'history' ? 'history' : 'today') },
    simulate: { title: t.simulate.title, back: back('settings') },
    calendar: { title: ko ? '캘린더 연결' : 'Calendar', back: back('settings') },
    history: { title: ko ? '운동 기록' : 'Training log', back: back('settings') },
    checkin: { title: t.checkIn.title, back: back('today') },
    tasks: { title: t.tasks.title, back: back('week') },
    'prep-history': { title: ko ? '준비 기록' : 'Preparation records', back: () => navigate(previous === 'history' ? 'history' : 'tasks') },
    'travel-setup': { title: ko ? '여행 설정' : 'Trip settings', back: () => navigate('travel') },
    'travel-plan': { title: ko ? '여행 중 훈련' : 'Training while traveling', back: back('travel') },
    'workout-detail': { title: ko ? '운동 상세' : 'Workout details', back: back('today') },
    conflict: { title: ko ? '일정 충돌 해결' : 'Schedule conflict', back: () => navigate(previous === 'conflict' ? 'coach' : previous) },
    profile: { title: ko ? '프로필과 데이터' : 'Profile and data', back: back('settings') },
    notifications: { title: ko ? '알림 설정' : 'Notifications', back: back('settings') },
    connection: { title: ko ? '연결 상태' : 'Connection status', back: back('settings') },
  }
  const importLoading = <p className="card muted" role="status">{lang === 'ko' ? '파일 가져오기를 준비하고 있어요.' : 'Preparing file import…'}</p>
  const loading = <p className="card muted" role="status">{lang === 'ko' ? '화면을 불러오는 중이에요.' : 'Loading…'}</p>

  return (
    <div className="app">
      <a className="skip-link" href={onboarding ? '#onboarding' : '#primary-navigation'}>{onboarding
        ? (lang === 'ko' ? '본문으로 이동' : 'Skip to content')
        : (lang === 'ko' ? '하단 메뉴로 이동' : 'Skip to navigation')}</a>
      {!onboarding && <header className={screen === 'today' ? 'topbar is-home' : 'topbar'}>
        {screen === 'today' ? <><Brand />
          <button type="button" className="avatar" aria-label={ko ? 'RunFlex 계정' : 'RunFlex account'} onClick={openAccount}>
            {account.user?.handle.slice(0, 1) ?? <UserRound size={18} aria-hidden="true" />}
          </button></> : <TopBar lang={lang} title={bars[screen].title} onBack={bars[screen].back} />}
      </header>}

      {storageError && <p className="storage-warning alert" role="alert">{t.storageError}</p>}
      {onboarding ? <Onboarding ui={ui} setLang={setLang} fromCalendar={fromCalendar} needsProfile={calendarNeedsProfile} initialSetup={emptyPlanSetup} onAccount={openAccount} onFinish={(seed) => {
        rawDispatch({ type: 'start-plan', seed })
        setCalendarNeedsProfile(false)
        setEmptyPlanSetup(undefined)
        setSettingUp(false)
        navigate('today')
        window.requestAnimationFrame(() => main.current?.focus())
      }} useSample={() => {
        try { sessionStorage.removeItem('runflex.setup-draft') } catch { /* No draft is needed in the sample. */ }
        rawDispatch({ type: 'load', scenarioId: state.scenario.id })
        navigate('today')
      }}
        onCancel={settingUp ? () => {
          try { sessionStorage.removeItem('runflex.setup-draft') } catch { /* The draft is already unavailable. */ }
          setCalendarNeedsProfile(false)
          setEmptyPlanSetup(undefined)
          setSettingUp(false)
        } : undefined} /> : <>
      {state.scenario.source === 'google' && calendar.problem && <div className="storage-warning alert" role="status">
        {calendar.problemDetail ? calendarProblemText(calendar.problemDetail, lang) : t.calendar.syncFailed}{' '}
        <button type="button" className="link" onClick={() => navigate('connection')}>{lang === 'ko' ? '연결 상태' : 'Connection status'}</button>
        {calendar.problem === 'sync' && online && <button type="button" className="link" disabled={calendar.syncing} onClick={() => { void calendar.sync(false, true) }}>{t.calendar.refresh}</button>}
      </div>}
      {!online && <div className="storage-warning alert"><span>{lang === 'ko' ? '오프라인이에요. 저장된 계획을 볼 수 있어요.' : 'You’re offline. Your saved plan is still available.'}</span>{' '}
        <button className="link" type="button" onClick={() => navigate('connection')}>{lang === 'ko' ? '연결 상태' : 'Connection status'}</button></div>}

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          {state.pending && canReviewFromNotice && (
            <button type="button" className="link notice-link" onClick={() => navigate(destination ? 'travel-plan' : 'coach')}>
              {t.today.review}<ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="notice-close" aria-label={t.close} onClick={() => setNoticeOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      )}

      <main className="content" ref={main} tabIndex={-1}>
        {screen === 'today' && <TodayView ui={ui} />}
        {screen === 'week' && <WeekView ui={ui} />}
        {screen === 'schedule-preview' && <div className="stack"><Suspense fallback={loading}><SchedulePreview ui={ui} /></Suspense></div>}
        {screen === 'change-history' && <div className="stack"><Suspense fallback={loading}><ChangeHistory ui={ui} /></Suspense></div>}
        {screen === 'race-day' && <div className="stack"><Suspense fallback={loading}><RaceDay ui={ui} /></Suspense></div>}
        {screen === 'simulate' && <Suspense fallback={loading}><SimulateView ui={ui} /></Suspense>}
        {screen === 'settings' && <SettingsView ui={ui} lang={lang} setLang={setLang} />}
        {screen === 'calendar' && <div className="stack">
          <PageIntro kicker={ko ? '읽기 전용' : 'Read-only'} title={ko ? '캘린더의 변화도 훈련에 반영해요' : 'Let your calendar shape your training'}>
            {ko ? '일정을 읽기만 해요. RunFlex가 원본 일정을 수정하지 않아요.' : 'RunFlex only reads your calendar and never changes your events.'}
          </PageIntro>
          <CalendarSettings ui={ui} />
          <Suspense fallback={importLoading}><CalendarFileImport ui={ui} /></Suspense>
        </div>}
        {screen === 'history' && <div className="stack">
          <PageIntro kicker={ko ? '나의 러닝' : 'My running'} title={ko ? '달려온 과정을 한눈에 봐요' : 'See how far you have come'}>
            {ko ? '운동 기록과 목표를 같이 볼 수 있어요.' : 'Your workout records and goal in one place.'}
          </PageIntro>
          <WorkoutHistory ui={ui} empty />
          {state.pending && <FeatureLink icon={Sparkles} title={t.today.review} onClick={() => navigate(destination ? 'travel-plan' : 'coach')} />}
          <RaceSettings key={JSON.stringify([lang, state.race])} ui={ui} />
          <Suspense fallback={importLoading}><WorkoutFileImport ui={ui} /></Suspense>
          <section className="card feature-menu" aria-label={ko ? '더 보기' : 'More records'}>
            <FeatureLink icon={Flag} title={ko ? '나의 레이스' : 'My race'} description={ko ? '대회 당일 준비와 대회 후 기록' : 'Race-day plan and reflection'} onClick={() => navigate('race-day')} />
            <FeatureLink icon={BookOpen} title={preparationHistoryTitle} onClick={() => navigate('prep-history')} />
          </section>
        </div>}
        {screen === 'checkin' && <div className="stack">
          {canLog ? <>
            <PageIntro title={ko ? '오늘 운동은 어땠나요?' : 'How was your run?'}>{ko ? '걸린 시간과 몸 상태를 남겨요.' : 'Log your time and how it felt.'}</PageIntro>
            <CheckInCard key={state.scenario.id} ui={ui} />
            {state.pending && <FeatureLink icon={Sparkles} title={t.today.review} onClick={() => navigate(destination ? 'travel-plan' : 'coach')} />}
          </> : <>
            <PageIntro kicker={ko ? '체크인 완료' : 'All caught up'} title={ko ? '남길 기록을 모두 남겼어요' : 'Every run is logged'}>
              {ko ? '다음 운동을 마치면 여기에서 기록할 수 있어요.' : 'Come back here after your next run.'}
            </PageIntro>
            {state.pending ? <button type="button" className="primary" onClick={() => navigate(destination ? 'travel-plan' : 'coach')}>{ko ? '코치의 제안 확인하기' : 'Review the coach’s suggestion'}<ArrowRight size={16} aria-hidden="true" /></button>
              : <button type="button" className="primary" onClick={() => navigate('today')}>{ko ? '오늘 화면으로 돌아가기' : 'Back to Today'}<ArrowRight size={16} aria-hidden="true" /></button>}
          </>}
          <MoreLink center onClick={() => navigate('history')}>{historyTitle}</MoreLink>
        </div>}
        {screen === 'tasks' && <div className="stack"><PreparationView ui={ui} /></div>}
        {screen === 'prep-history' && <div className="stack">
          <PageIntro title={ko ? '준비한 것도 기록해 둘게요' : 'Your preparation records'}>{ko ? '완료한 과제는 목표 대회별 준비 기록에 남아요.' : 'Completed tasks are kept with each race.'}</PageIntro>
          <PreparationHistory ui={ui} />
        </div>}
        {screen === 'travel' && <TravelCard ui={ui} />}
        {screen === 'travel-setup' && <TravelCard ui={ui} setup />}
        {screen === 'travel-plan' && <TravelPlanView ui={ui} />}
        {screen === 'workout-detail' && <WorkoutDetail ui={ui} />}
        {screen === 'conflict' && <ConflictView ui={ui} />}
        {screen === 'profile' && <ProfileView ui={ui} onAccount={openAccount} account={account.user?.handle}
          onSetup={!workspace.personalId && !workspace.calendarMode ? () => setSettingUp(true) : undefined} />}
        {screen === 'notifications' && <NotificationView ui={ui}><PushSettings push={push} lang={lang} openAccount={openAccount} /></NotificationView>}
        {screen === 'connection' && <ConnectionView ui={ui} />}
        {screen === 'coach' && <div className="stack">
          <PageIntro kicker={state.pending ? (ownChange ? (ko ? '내가 고른 변경' : 'Your change') : (ko ? '새로운 제안' : 'New suggestion')) : (ko ? '나의 계획' : 'My plan')} title={state.pending
            ? (state.pending.intent?.kind === 'restore' ? (ko ? '되돌리기 전에 복구안을 확인해요' : 'Review the restoration')
              : state.pending.intent?.kind === 'quick' ? (ko ? '지금 달릴 수 있는 계획을 찾았어요' : 'A run that fits your time now')
              : ownChange ? (state.pending.changes.length > 0 && state.pending.changes.every((change) => change.reason.code === 'rest-chosen')
                ? (ko ? '쉬어가는 계획을 확인해요' : 'Review your rest day')
                : state.pending.editTarget && state.pending.changes.length === 0 ? (ko ? '운동을 어떻게 바꿀까요?' : 'How should this workout change?')
                : (ko ? '직접 바꾼 계획을 확인해요' : 'Review your own change'))
              : state.pending.changes.some((change) => change.reason.code === 'opportunity')
              ? (ko ? '다시 달릴 시간이 생겼어요' : 'A new slot for your race preparation')
              : (ko ? '바뀐 일정에 맞춰 계획을 조정했어요' : 'A plan that fits your schedule'))
            : (ko ? '지금 계획대로 달리면 돼요' : 'Your plan is on track')}>
            {state.pending ? t.proposal.intro : (ko ? '일정이 바뀌어 조정이 필요하면 여기에서 알려드려요.' : 'When your schedule changes, suggested updates appear here.')}
          </PageIntro>
          {state.pending ? <ProposalCard key={state.pending.id} ui={ui} /> : <>
            {!!(state.conflicts.length || state.dismissed) && <button type="button" className="primary" onClick={() => dispatch({ type: 'review' })}>{t.today.review}</button>}
          </>}
          <section className="card feature-menu" aria-label={ko ? '더 보기' : 'More'}>
            {(state.conflicts.length > 0 || (state.pending?.workouts ?? state.plan.workouts).some((w) => w.plannedType === 'long' && w.status === 'dropped')) &&
              <FeatureLink icon={CircleHelp} title={ko ? '일정을 맞추기 어려울 때' : 'Why a run does not fit'} description={ko ? '겹친 일정과 할 수 있는 선택' : 'What overlaps and what you can do'} onClick={() => navigate('conflict')} />}
            {!state.pending && <FeatureLink icon={CalendarDays} title={labels.week} description={ko ? '확정된 이번 주 운동 보기' : 'See this week’s confirmed runs'} onClick={() => navigate('week')} />}
            <FeatureLink icon={History} title={ko ? '계획 변경 이력' : 'Plan change history'} description={ko ? '적용하거나 유지한 결정 다시 보기' : 'Review past decisions'} onClick={() => navigate('change-history')} />
          </section>
        </div>}
      </main>

      <nav id="primary-navigation" tabIndex={-1} className="tabbar" aria-label={t.navigation}>
        {TABS.map((id) => {
          const Icon = TAB_ICONS[id]
          return (
            <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined} onClick={() => { setNoticeOpen(false); navigate(id) }}>
              <span className="tab-icon" aria-hidden="true">
                <Icon size={21} strokeWidth={1.9} />
                {id === 'coach' && state.pending && <span className="dot" />}
              </span>
              {labels[id]}
            </button>
          )
        })}
      </nav>
      </>}
    </div>
  )
}
