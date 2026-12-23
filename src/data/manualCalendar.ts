import type { CalendarEvent } from '../core/types'
import { dayRange, overlaps } from '../core/time'
import type { PlanDay } from '../core/types'

export const MANUAL_EVENT_LIMIT = 1_000
const ID_PREFIX = 'calendar-file:'

export const manualCalendarId = (id: string) => ID_PREFIX + id
export const isManualCalendarId = (id: string) => id.startsWith(ID_PREFIX)

export function saveManualEvents(previous: CalendarEvent[], selected: CalendarEvent[], now: number): CalendarEvent[] {
  const rows = new Map(previous.filter((event) => event.end > now).map((event) => [event.id, event]))
  for (const event of selected) rows.set(event.id, event)
  return [...rows.values()].sort(eventOrder)
}

function eventOrder(a: CalendarEvent, b: CalendarEvent): number {
  return a.start - b.start || a.end - b.end || a.id.localeCompare(b.id)
}

export function mergeManualEvents(events: CalendarEvent[], manual: CalendarEvent[], days: PlanDay[]): CalendarEvent[] {
  if (!events.some((event) => isManualCalendarId(event.id)) && manual.length === 0) return events
  const first = days[0]
  const last = days.at(-1)
  const range = first && last && { start: dayRange(first.id, first.zone).start, end: dayRange(last.id, last.zone).end }
  const ordinary = events.filter((event) => !isManualCalendarId(event.id))
  const recurring = range ? manual.filter((event) => overlaps(event, range)) : []
  return [...ordinary, ...recurring].sort(eventOrder)
}
