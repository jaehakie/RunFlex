import { CalendarDays, ChevronRight, FlaskConical, House, Settings, X } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import { initState, reduce, type Action, type AppState } from '../core/engine'
import type { Lang } from '../core/types'
import { scenarios } from '../data/scenarios'
import { messages, type Messages } from './i18n'
import { SettingsView } from './SettingsView'
import { SimulateView } from './SimulateView'
import { TodayView } from './TodayView'
import { WeekView } from './WeekView'

export type UiAction = Action | { type: 'load'; scenarioId: string }

export interface Ui {
  state: AppState
  dispatch: (action: UiAction) => void
  lang: Lang
  t: Messages
}

function uiReduce(s: AppState, action: UiAction): AppState {
  if (action.type !== 'load') return reduce(s, action)
  const scenario = scenarios.find((x) => x.id === action.scenarioId)
  return scenario ? initState(scenario, s.settings) : s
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
  const [state, rawDispatch] = useReducer(uiReduce, scenarios[0]!, (scenario) => initState(scenario))
  const [lang, setLang] = useState<Lang>(initialLang)
  const [tab, setTab] = useState<Tab>('today')
  const [noticeOpen, setNoticeOpen] = useState(false)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    document.documentElement.lang = lang
    try {
      localStorage.setItem(LANG_KEY, lang)
    } catch {
      // Not saving the language is fine.
    }
  }, [lang])

  const dispatch = (action: UiAction) => {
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
  const ui: Ui = { state, dispatch, lang, t }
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
