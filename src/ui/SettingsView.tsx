import { Clock3, Info, Languages, Settings } from 'lucide-react'
import type { Lang } from '../core/types'
import type { Ui } from './App'

const BUFFERS = [0, 10, 15, 20, 30]

export function SettingsView({ ui, lang, setLang }: { ui: Ui; lang: Lang; setLang: (l: Lang) => void }) {
  const { state, dispatch, t } = ui
  return (
    <div className="stack">
      <header className="page-heading feature-heading week-heading">
        <div className="section-icon sage"><Settings size={23} aria-hidden="true" /></div>
        <h1>{t.settings.title}</h1>
      </header>
      <section className="card">
        <label className="field">
          <span className="field-title"><Languages size={19} aria-hidden="true" />{t.settings.language}</span>
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            <option value="ko">한국어</option>
            <option value="en">English</option>
          </select>
        </label>
        <label className="field">
          <span className="field-title"><Clock3 size={19} aria-hidden="true" />{t.settings.buffer}</span>
          <select
            value={state.settings.bufferMin}
            onChange={(e) => dispatch({ type: 'set-buffer', bufferMin: Number(e.target.value) })}
          >
            {BUFFERS.map((b) => (
              <option key={b} value={b}>
                {t.min(b)}
              </option>
            ))}
          </select>
          <span className="muted small">{t.settings.bufferHint}</span>
        </label>
      </section>
      <section className="card info-card">
        <div className="section-icon peach"><Info size={20} aria-hidden="true" /></div>
        <div>
          <h2>{t.settings.about}</h2>
          <p className="muted small">{t.settings.aboutText}</p>
        </div>
      </section>
    </div>
  )
}
