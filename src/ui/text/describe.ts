// Turns engine data into display text. Pure functions so the views stay simple.
import type { Change, AppState } from '../../core/engine'
import { contextOf } from '../../core/engine'
import type { Reason } from '../../core/planner'
import { spikeLimitMin, type Violation } from '../../core/rules'
import { localDate, type Interval } from '../../core/time'
import type { Lang, Workout } from '../../core/types'
import { isHard } from '../../core/workouts'
import { cityOf, fmtDay, fmtTime, messages, pick } from './i18n'

export function zoneOfDay(s: AppState, dayId: string): string {
  return s.scenario.days.find((d) => d.id === dayId)?.zone ?? s.scenario.profile.homeZone
}

/** "Sat 12 Dec 15:30", with the city added when the day is spent away from home. */
export function when(s: AppState, lang: Lang, dayId: string, start: number, timeLabel?: string): string {
  const zone = zoneOfDay(s, dayId)
  const text = `${fmtDay(dayId, lang)} ${timeLabel ?? fmtTime(start, zone)}`
  return zone === s.scenario.profile.homeZone ? text : `${text} (${messages[lang].localTime(cityOf(zone, lang))})`
}

export function range(s: AppState, dayId: string, i: Interval): string {
  const zone = zoneOfDay(s, dayId)
  return `${fmtTime(i.start, zone)}–${fmtTime(i.end, zone)}`
}

export function workoutWhen(s: AppState, lang: Lang, w: Workout, zone?: string): string {
  const t = messages[lang]
  if (w.start === null || w.dayId === null) return t.week.dropped
  const time = zone ? `${fmtDay(localDate(w.start, zone), lang)} ${fmtTime(w.start, zone)}` : when(s, lang, w.dayId, w.start)
  return `${time} · ${t.min(w.durationMin)}`
}

export function eventTitle(s: AppState, lang: Lang, id: string | undefined): string {
  const e = s.events.find((x) => x.id === id)
  return e ? pick(e.title, lang) : (id ?? '')
}

function findWorkout(s: AppState, id: string | undefined): Workout | undefined {
  return s.pending?.workouts.find((w) => w.id === id) ?? s.plan.workouts.find((w) => w.id === id)
}

export function reasonText(s: AppState, lang: Lang, reason: Reason): string {
  const t = messages[lang]
  const fn = t.proposal.reason[reason.code]
  if (reason.code === 'conflict') return fn(eventTitle(s, lang, reason.eventId))
  if (reason.code === 'high-effort') return fn(String(reason.effort))
  const other = findWorkout(s, reason.withWorkoutId)
  return fn(other ? t.workout[other.plannedType] : '')
}

export function changeLabel(lang: Lang, c: Change): string {
  const t = messages[lang]
  if (c.kind === 'drop') return c.before && isHard(c.before.type) ? t.proposal.skipHard : t.proposal.skipEasy
  if (c.before && c.after.durationMin > c.before.durationMin) {
    if (c.kind === 'resize') return t.proposal.lengthen
    if (c.kind === 'move-resize') return t.proposal.moveLengthen
  }
  return t.proposal.kind[c.kind]
}

export function violationText(s: AppState, lang: Lang, v: Violation): string {
  const t = messages[lang]
  if (v.code === 'overlap-event') return t.violation[v.code](eventTitle(s, lang, v.eventId))
  if (v.code === 'spike') {
    const limit = Math.floor(spikeLimitMin(contextOf(s), s.pending?.workouts ?? s.plan.workouts))
    return t.violation.spike(t.min(limit))
  }
  const text: (detail: string) => string = t.violation[v.code]
  return text('')
}

/** True when the runner asked for this proposal (an edit, a rest day, a quick run or a restoration) and no calendar change did. */
export function runnerMade(pending: AppState['pending']): boolean {
  if (!pending) return false
  return Boolean(pending.intent || pending.editTarget ||
    (pending.changes.length > 0 && pending.changes.every((change) => change.reason.code === 'user-edit' || change.reason.code === 'rest-chosen')))
}
