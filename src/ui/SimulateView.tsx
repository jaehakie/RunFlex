import { contextOf } from '../core/engine'
import { todayIndex } from '../core/slots'
import { localDate } from '../core/time'
import { scenarios } from '../data/scenarios'
import type { Ui } from './App'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'

export function SimulateView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const steps = state.scenario.steps
  const zone = state.scenario.days[todayIndex(contextOf(state))]?.zone ?? state.scenario.profile.homeZone
  const done = state.stepIndex >= steps.length

  return (
    <div className="stack">
      <section className="card">
        <h2>{t.simulate.title}</h2>
        <p className="muted">{t.simulate.intro}</p>

        <fieldset className="scenarios">
          <legend>{t.simulate.scenario}</legend>
          {scenarios.map((s) => (
            <label key={s.id} className={`scenario${s.id === state.scenario.id ? ' selected' : ''}`}>
              <input
                type="radio"
                name="scenario"
                value={s.id}
                checked={s.id === state.scenario.id}
                onChange={() => dispatch({ type: 'load', scenarioId: s.id })}
              />
              <span className="scenario-title">{pick(s.title, lang)}</span>
              <span className="muted small">{pick(s.summary, lang)}</span>
            </label>
          ))}
        </fieldset>
      </section>

      <section className="card">
        <h2>{t.simulate.steps}</h2>
        <p className="muted small">
          {t.now}: {fmtDay(localDate(state.now, zone), lang)} {fmtTime(state.now, zone)} ({cityOf(zone, lang)})
        </p>
        <ol className="steps-list">
          {steps.map((step, i) => (
            <li key={step.id} className={i < state.stepIndex ? 'played' : i === state.stepIndex ? 'next' : ''}>
              <span className="step-mark" aria-hidden="true">
                {i < state.stepIndex ? '✓' : i + 1}
              </span>
              <span>{pick(step.title, lang)}</span>
            </li>
          ))}
        </ol>
        <div className="actions">
          <button type="button" className="primary" disabled={done} onClick={() => dispatch({ type: 'play-step' })}>
            {t.simulate.play}
          </button>
          <button type="button" onClick={() => dispatch({ type: 'reset' })}>
            {t.simulate.reset}
          </button>
        </div>
        {done && <p className="muted small">{t.simulate.allPlayed}</p>}
      </section>
    </div>
  )
}
