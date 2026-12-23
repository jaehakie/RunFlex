import { ArrowRight, BookOpen, CalendarClock, Check, Clock3, Plane, Sparkles } from 'lucide-react'
import { contextOf } from '../../core/engine'
import { todayIndex } from '../../core/slots'
import { localDate } from '../../core/time'
import { scenarios } from '../../data/scenarios'
import type { Ui } from '../App'
import { cityOf, fmtDay, fmtTime, pick } from '../text/i18n'
import { FeatureLink, PageIntro } from '../components/ScreenLayout'

const SCENARIO_ICONS = { 'earlier-meeting': CalendarClock, 'exam-week': BookOpen, 'travel-weekend': Plane, 'workout-feedback': Check }

export function SimulateView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const steps = state.scenario.steps
  const dayIndex = todayIndex(contextOf(state))
  const zone = state.scenario.days[dayIndex]?.zone ?? state.scenario.profile.homeZone
  const done = state.stepIndex >= steps.length

  return (
    <div className="stack">
      <PageIntro kicker={t.simulate.title} title={lang === 'ko' ? '일정이 바뀌면 어떻게 될까요?' : 'What if your schedule changes?'}>{t.simulate.intro}</PageIntro>
      <section className="card">
        <fieldset className="scenarios">
          <legend>{t.simulate.scenario}</legend>
          {scenarios.map((s) => {
            const Icon = SCENARIO_ICONS[s.id as keyof typeof SCENARIO_ICONS] ?? CalendarClock
            const selected = s.id === state.scenario.id
            return (
              <label key={s.id} className={`scenario${selected ? ' selected' : ''}`}>
                <span className="section-icon sage" aria-hidden="true"><Icon size={20} /></span>
                <span className="scenario-copy">
                  <strong>{pick(s.title, lang)}</strong>
                  {selected && <span className="muted small">{pick(s.summary, lang)}</span>}
                </span>
                <input
                  type="radio"
                  name="scenario"
                  value={s.id}
                  checked={selected}
                  onChange={() => dispatch({ type: 'load', scenarioId: s.id })}
                />
              </label>
            )
          })}
        </fieldset>
        {ui.hasPersonalPlan && <button type="button" className="secondary wide scenario-return" onClick={() => { dispatch({ type: 'personal-plan' }); ui.navigate('today') }}>
          {lang === 'ko' ? '내 러닝 계획으로 돌아가기' : 'Return to my running plan'}
        </button>}
      </section>

      {!state.scenario.source && <section className="card simulation-steps">
        <div className="section-heading split-heading"><h2>{t.simulate.steps}</h2>{steps.length > 0 && <span className="pill accent">{state.stepIndex} / {steps.length}</span>}</div>
        <p className="muted small simulation-time">
          <Clock3 size={15} aria-hidden="true" />{t.now} · {fmtDay(localDate(state.now, zone), lang)} {fmtTime(state.now, zone)} ({cityOf(zone, lang)})
        </p>
        {steps.length > 0 && <button type="button" className="primary" disabled={done} onClick={() => dispatch({ type: 'play-step' })}>
          {t.simulate.play}<ArrowRight size={17} aria-hidden="true" />
        </button>}
        {steps.length > 0 && <ol className="steps-list">
          {steps.map((step, i) => (
            <li key={step.id} aria-current={i === state.stepIndex ? 'step' : undefined} className={i < state.stepIndex ? 'played' : i === state.stepIndex ? 'next' : ''}>
              <span className="step-mark" aria-hidden="true">
                {i < state.stepIndex ? <Check size={15} /> : i + 1}
              </span>
              <span>{pick(step.title, lang)}</span>
            </li>
          ))}
        </ol>}
        {done && steps.length > 0 && <p className="muted small">{t.simulate.allPlayed}</p>}
        <div className="actions simulation-controls">
          <button type="button" disabled={dayIndex + 1 >= state.scenario.days.length} onClick={() => dispatch({ type: 'advance-day' })}>{t.simulate.nextDay}</button>
          <button type="button" onClick={() => {
            const saved = state.plan.version > 0 || state.tasks.some((task) => task.result !== undefined)
            if (!saved || window.confirm(t.simulate.resetConfirm)) dispatch({ type: 'reset' })
          }}>{t.simulate.reset}</button>
        </div>
      </section>}
      {state.pending && <FeatureLink icon={Sparkles} title={t.today.review} onClick={() => ui.navigate(ui.destination ? 'travel-plan' : 'coach')} />}
    </div>
  )
}
