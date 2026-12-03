import type { Lang } from '../core/types'
import type { Ui } from './App'

const BUFFERS = [0, 10, 15, 20, 30]

export function SettingsView({ ui, lang, setLang }: { ui: Ui; lang: Lang; setLang: (l: Lang) => void }) {
  const { state, dispatch, t } = ui
  return (
    <div className="stack">
      <section className="card">
        <h2>{t.settings.title}</h2>
        <label className="field">
          <span>{t.settings.language}</span>
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            <option value="ko">한국어</option>
            <option value="en">English</option>
          </select>
        </label>
        <label className="field">
          <span>{t.settings.buffer}</span>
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
      <section className="card">
        <h2>{t.settings.about}</h2>
        <p className="muted">{t.settings.aboutText}</p>
      </section>
    </div>
  )
}
