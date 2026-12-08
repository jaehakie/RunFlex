import { Clock3, Flag, Info, Languages, Settings } from 'lucide-react'
import type { FormEvent } from 'react'
import type { Lang } from '../core/types'
import type { Ui } from './App'
import { CalendarSettings } from './CalendarSettings'
import { pick } from './i18n'

const BUFFERS = [0, 10, 15, 20, 30]

export function SettingsView({ ui, lang, setLang }: { ui: Ui; lang: Lang; setLang: (l: Lang) => void }) {
  const { state, dispatch, t } = ui
  return (
    <div className="stack">
      <header className="page-heading feature-heading week-heading">
        <div className="section-icon sage"><Settings size={23} aria-hidden="true" /></div>
        <h1>{t.settings.title}</h1>
      </header>
      <CalendarSettings ui={ui} />
      <RaceSettings key={JSON.stringify([ui.lang, state.race])} ui={ui} />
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

function RaceSettings({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const race = state.race
  const raceName = pick(race.name, lang)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('raceName') ?? '').trim()
    const date = String(fields.get('raceDate') ?? '')
    dispatch({ type: 'set-goal', race: { ...race, name: name === raceName ? race.name : { ko: name, en: name }, date } })
  }

  return (
    <section className="card" aria-labelledby="race-settings-title">
      <div className="section-heading">
        <div className="section-icon sage"><Flag size={20} aria-hidden="true" /></div>
        <h2 id="race-settings-title">{t.settings.race}</h2>
      </div>
      <form className="checkin-form" onSubmit={submit}>
        <label className="field"><span>{t.settings.raceName}</span><input type="text" name="raceName" defaultValue={raceName} required maxLength={80} pattern=".*\S.*" /></label>
        <label className="field"><span>{t.settings.raceDate}</span><input type="date" name="raceDate" defaultValue={race.date} required /></label>
        <p className="muted small">{t.settings.finish}</p>
        <button type="submit" className="primary">{t.settings.saveGoal}</button>
      </form>
    </section>
  )
}
