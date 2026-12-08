import { CalendarDays } from 'lucide-react'
import type { ReactNode } from 'react'
import { contextOf } from '../core/engine'
import { todayIndex } from '../core/slots'
import { dayRange, localDate, overlaps } from '../core/time'
import type { Workout } from '../core/types'
import type { Ui } from './App'
import { eventTitle } from './describe'
import { cityOf, fmtDay, fmtTime, pick } from './i18n'
import { TaskCard } from './TaskCard'
import { destinationName } from './travel'
import { WorkoutHistory } from './WorkoutHistory'

export function WeekView({ ui }: { ui: Ui }) {
  const { state, dispatch, lang, t } = ui
  const today = todayIndex(contextOf(state))
  const proposed = state.pending?.workouts
  const homeZone = state.scenario.profile.homeZone
  const destination = ui.destination
  const dayFor = (w: Workout) => destination && w.start !== null ? localDate(w.start, destination.zone) : w.dayId
  const days = destination ? [...new Set(state.scenario.days.flatMap((day) => {
    const span = dayRange(day.id, day.zone)
    return [localDate(span.start, destination.zone), localDate(span.end - 1, destination.zone)]
  }))].sort().map((id) => ({ id, zone: destination.zone })) : state.scenario.days

  return (
    <div className="stack">
      <header className="page-heading feature-heading week-heading">
        <div className="section-icon sage"><CalendarDays size={23} aria-hidden="true" /></div>
        <h1>{t.week.title}</h1>
        <p className="muted">{fmtDay(days[0]!.id, lang)} – {fmtDay(days.at(-1)!.id, lang)}{destination && ` · ${t.localTime(destinationName(destination, lang))}`}</p>
      </header>
      <WorkoutHistory ui={ui} />
      <section className="calendar-section" aria-label={t.week.title}>
        {proposed && <p className="calendar-note">{t.week.showing}</p>}
        <ol className="days">
          {days.map((day, i) => {
            const zone = day.zone
            const span = dayRange(day.id, zone)
            const label = (w: Workout) => `${fmtTime(w.start!, zone)} ${t.workout[w.type]} · ${t.min(w.durationMin)}`
            const items: { at: number; key: string; node: ReactNode }[] = []

            const accepted = state.plan.workouts.filter((w) => dayFor(w) === day.id && w.status !== 'dropped')
            for (const w of accepted) {
              const next = proposed?.find((x) => x.id === w.id)
              const leaving = next && !sameSlot(w, next)
              const conflict = state.conflicts.find((c) => c.workoutId === w.id)
              items.push({
                at: w.start!,
                key: w.id,
                node: (
                  <li key={w.id} className={`run type-${w.type}${leaving ? ' leaving' : ''}`}>
                    <span>{label(w)}</span>
                    <span className="pill">{t.week.accepted}</span>
                    {w.status === 'completed' && <span className="pill">{t.week.completed}</span>}
                    {leaving && <span className="pill warn">{next.status === 'dropped' ? t.week.dropped : dayFor(next) === day.id ? t.week.changed : t.week.leaves}</span>}
                    {conflict && <span className="pill warn">{t.week.conflict(eventTitle(state, lang, conflict.eventId))}</span>}
                  </li>
                ),
              })
            }

            const incoming = (proposed ?? []).filter(
              (w) => dayFor(w) === day.id && w.status !== 'dropped' && !sameSlot(w, state.plan.workouts.find((x) => x.id === w.id)),
            )
            for (const w of incoming) {
              items.push({
                at: w.start!,
                key: `p-${w.id}`,
                node: (
                  <li key={`p-${w.id}`} className={`run proposed type-${w.type}`}>
                    <span>{label(w)}</span>
                    <span className="pill accent">{t.week.proposed}</span>
                  </li>
                ),
              })
            }

            for (const e of state.events.filter((x) => overlaps(x, span))) {
              const shown = { start: Math.max(e.start, span.start), end: Math.min(e.end, span.end) }
              items.push({
                at: shown.start,
                key: e.id,
                node: (
                  <li key={e.id} className={`event${e.status === 'tentative' ? ' tentative' : ''}`}>
                    <span className="event-time">
                      {e.start < span.start ? '…' : ''}
                      {fmtTime(shown.start, zone)}–{shown.end === span.end ? '24:00' : fmtTime(shown.end, zone)}
                      {e.end > span.end ? '…' : ''}
                    </span>{' '}
                    <span>{pick(e.title, lang)}</span>
                    {e.status === 'tentative' && <span className="pill">{t.week.tentative}</span>}
                  </li>
                ),
              })
            }

            const restDay = accepted.length === 0 && incoming.length === 0
            return (
              <li key={day.id} className={`day card${(destination ? localDate(state.now, zone) === day.id : i === today) ? ' is-today' : ''}`}>
                <div className="day-head">
                  <span className="day-name">{fmtDay(day.id, lang)}</span>
                  {!destination && zone !== homeZone && <span className="pill">{t.localTime(cityOf(zone, lang))}</span>}
                  {restDay && <span className="pill">{t.week.rest}</span>}
                </div>
                <ul className="day-items">{items.sort((a, b) => a.at - b.at).map((item) => item.node)}</ul>
              </li>
            )
          })}
        </ol>
        {!state.pending && (state.conflicts.length > 0 || state.dismissed) && (
          <button className="review-week" type="button" onClick={() => dispatch({ type: 'review' })}>{t.today.review}</button>
        )}
      </section>
      <TaskCard ui={ui} />
    </div>
  )
}

function sameSlot(a: Workout, b: Workout | undefined): boolean {
  return (
    !!b && a.dayId === b.dayId && a.start === b.start && a.durationMin === b.durationMin && a.type === b.type && a.status === b.status
  )
}
