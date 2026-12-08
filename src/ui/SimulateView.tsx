import { ArrowRight, BookOpen, CalendarClock, Check, Clock3, FlaskConical, Plane } from 'lucide-react'
import { contextOf } from '../core/engine'
import { todayIndex } from '../core/slots'
import { localDate } from '../core/time'
import { scenarios } from '../data/scenarios'
import type { Ui } from './App'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'

const SCENARIO_ICONS = { 'earlier-meeting': CalendarClock, 'exam-week': BookOpen, 'travel-weekend': Plane }

export function SimulateView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const steps = state.scenario.steps
  const zone = state.scenario.days[todayIndex(contextOf(state))]?.zone ?? state.scenario.profile.homeZone
  const done = state.stepIndex >= steps.length

  return (
    <div className="stack">
      <header className="page-heading feature-heading peach-heading">
        <div className="section-icon peach"><FlaskConical size={23} aria-hidden="true" /></div>
        <h1>{t.simulate.title}</h1>
        <p className="muted">{t.simulate.intro}</p>
      </header>
      <section className="card">
        <fieldset className="scenarios">
          <legend>{t.simulate.scenario}</legend>
          {scenarios.map((s) => {
            const Icon = SCENARIO_ICONS[s.id as keyof typeof SCENARIO_ICONS] ?? CalendarClock
            return (
              <label key={s.id} className={`scenario${s.id === state.scenario.id ? ' selected' : ''}`}>
                <span className="section-icon sage" aria-hidden="true"><Icon size={20} /></span>
                <span className="scenario-copy">
                  <strong>{pick(s.title, lang)}</strong>
                  <span className="muted small">{pick(s.summary, lang)}</span>
                </span>
                <input
                  type="radio"
                  name="scenario"
                  value={s.id}
                  checked={s.id === state.scenario.id}
                  onChange={() => dispatch({ type: 'load', scenarioId: s.id })}
                />
              </label>
            )
          })}
        </fieldset>
      </section>

      <section className="card simulation-steps">
        <h2>{t.simulate.steps}</h2>
        <p className="muted small simulation-time">
          <Clock3 size={15} aria-hidden="true" />{t.now} · {fmtDay(localDate(state.now, zone), lang)} {fmtTime(state.now, zone)} ({cityOf(zone, lang)})
        </p>
        <button type="button" className="primary" disabled={done} onClick={() => dispatch({ type: 'play-step' })}>
          {t.simulate.play}<ArrowRight size={17} aria-hidden="true" />
        </button>
        <ol className="steps-list">
          {steps.map((step, i) => (
            <li key={step.id} aria-current={i === state.stepIndex ? 'step' : undefined} className={i < state.stepIndex ? 'played' : i === state.stepIndex ? 'next' : ''}>
              <span className="step-mark" aria-hidden="true">
                {i < state.stepIndex ? <Check size={15} /> : i + 1}
              </span>
              <span>{pick(step.title, lang)}</span>
            </li>
          ))}
        </ol>
        {done && <p className="muted small">{t.simulate.allPlayed}</p>}
        <button type="button" onClick={() => dispatch({ type: 'reset' })}>
          {t.simulate.reset}
        </button>
      </section>
    </div>
  )
}
