import { CalendarDays, ChevronRight, FlaskConical, House, Settings, X } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import type { AppState } from '../core/engine'
import type { Lang } from '../core/types'
import { useCalendar } from './calendar'
import { messages, type Messages } from './i18n'
import { SettingsView } from './SettingsView'
import { SimulateView } from './SimulateView'
import { TodayView } from './TodayView'
import { sydney, type Destination } from './travel'
import { WeekView } from './WeekView'
import { loadWorkspace, saveWorkspace, updateWorkspace, type WorkspaceAction } from './workspace'
import { briefingOf } from '../core/briefing'

export interface Ui {
  state: AppState
  dispatch: (action: WorkspaceAction) => void
  lang: Lang
  t: Messages
  calendar: ReturnType<typeof useCalendar>
  destination: Destination | null
  setDestination: (destination: Destination | null) => void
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

type Tab = 'today' | 'week' | 'simulate' | 'settings'
const TABS: Tab[] = ['today', 'week', 'simulate', 'settings']
const TAB_ICONS = { today: House, week: CalendarDays, simulate: FlaskConical, settings: Settings }

export function App() {
  const [workspace, rawDispatch] = useReducer(updateWorkspace, undefined, loadWorkspace)
  const state = workspace.current
  const [storageError, setStorageError] = useState(false)
  const [lang, setLang] = useState<Lang>(initialLang)
  const [travelChoice, setDestination] = useState<Destination | null>()
  const [tab, setTab] = useState<Tab>(() => new URLSearchParams(window.location.search).has('calendar') ? 'settings' : 'today')
  const [noticeOpen, setNoticeOpen] = useState(false)
  const main = useRef<HTMLElement>(null)
  const calendar = useCalendar(workspace.calendarMode, (action) => {
    rawDispatch(action)
    setNoticeOpen(true)
  })

  useEffect(() => {
    setStorageError(!saveWorkspace(workspace))
  }, [workspace])

  useEffect(() => {
    document.documentElement.lang = lang
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      // Not saving the language is fine.
    }
  }, [lang])

  const dispatch = (action: WorkspaceAction) => {
    if (action.type === 'apply' && state.scenario.source === 'google') {
      const proposal = state.pending
      if (!proposal) return
      void calendar.sync(false, true).then((synced) => {
        if (synced) rawDispatch({ ...action, scenarioId: state.scenario.id, signature: proposal.signature })
      })
      setNoticeOpen(true)
      return
    }
    rawDispatch(action)
    setNoticeOpen(action.type !== 'load' && action.type !== 'reset')
  }
  const navigate = (destination: Tab) => {
    if (tab === destination) return
    setTab(destination)
    main.current?.focus({ preventScroll: true })
    document.documentElement.scrollTop = 0
  }

  const t = messages[lang]
  const sampleTravel = state.scenario.id === 'travel-weekend' && briefingOf(state).day?.zone === 'Australia/Sydney'
  const destination = travelChoice === undefined ? (sampleTravel ? sydney(lang) : null) : travelChoice
  const ui: Ui = { state, dispatch, lang, t, calendar, destination, setDestination }
  const quiet = state.notice === 'proposal-unchanged' || state.notice === 'still-dismissed' || state.notice === 'plan-still-valid'
  const notice = noticeOpen && state.notice && !quiet ? t.notice[state.notice] : null

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" width="34" height="34" alt="" />
          <span className="brand-name">{t.appName}</span>
        </div>
        <div className="lang-toggle" role="group" aria-label={t.settings.language}>
          {(['ko', 'en'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l === 'ko' ? '한국어' : 'EN'}
            </button>
          ))}
        </div>
      </header>

      {storageError && <p className="storage-warning alert" role="alert">{t.storageError}</p>}
      {state.scenario.source === 'google' && calendar.problem === 'sync' && <p className="storage-warning alert" role="alert">{t.calendar.syncFailed}</p>}

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          {state.pending && tab !== 'today' && (
            <button type="button" className="link notice-link" onClick={() => navigate('today')}>
              {t.today.review}<ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="notice-close" aria-label={t.close} onClick={() => setNoticeOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      )}

      <main className="content" ref={main} tabIndex={-1}>
        {tab === 'today' && <TodayView ui={ui} />}
        {tab === 'week' && <WeekView ui={ui} />}
        {tab === 'simulate' && <SimulateView ui={ui} />}
        {tab === 'settings' && <SettingsView ui={ui} lang={lang} setLang={setLang} />}
      </main>

      <nav className="tabbar" aria-label={t.navigation}>
        {TABS.map((id) => {
          const Icon = TAB_ICONS[id]
          return (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => navigate(id)}>
              <span className="tab-icon" aria-hidden="true">
                <Icon size={21} strokeWidth={1.9} />
                {id === 'today' && state.pending && <span className="dot" />}
              </span>
              {t.tabs[id]}
            </button>
          )
        })}
      </nav>
    </div>
  )
}
