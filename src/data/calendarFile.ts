import ICAL from 'ical.js'
import { addDays, dayRange, localDate, overlaps, zonedToInstant } from '../core/time'
import type { CalendarEvent } from '../core/types'
import { manualCalendarId, MANUAL_EVENT_LIMIT } from './manualCalendar'

export const CALENDAR_FILE_MAX_BYTES = 1_000_000
export const CALENDAR_FILE_DAYS = 90
const MAX_OCCURRENCES = 30_000

export interface CalendarFileEntry {
  event: CalendarEvent
  summary: string
  allDay: boolean
  previewZone: string
}

type PreviewRow = Omit<CalendarFileEntry, 'event'> & { event: Omit<CalendarEvent, 'id'> }

class IntlTimezone extends ICAL.Timezone {
  constructor(readonly identifier: string) {
    super({ tzid: identifier })
    // Validate without falling back to the user's zone when the file named an unknown zone.
    new Intl.DateTimeFormat('en', { timeZone: identifier })
  }

  override utcOffset(time: ICAL.Time): number {
    const wall = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute)
    return (wall - zonedToInstant(datePart(time), time.hour * 60 + time.minute, this.identifier)) / 1_000
  }
}

const two = (n: number) => String(n).padStart(2, '0')
const datePart = (time: ICAL.Time) => `${time.year}-${two(time.month)}-${two(time.day)}`

function useIntlTimezones(calendar: ICAL.Component) {
  const embedded = calendar.getTimeZoneByID.bind(calendar)
  const zones = new Map<string, ICAL.Timezone>()
  calendar.getTimeZoneByID = (id) => {
    if (!zones.has(id)) {
      const unprefixed = id.startsWith('/') ? id.slice(1) : id
      zones.set(id, embedded(id) ?? new IntlTimezone(unprefixed))
    }
    return zones.get(id)!
  }
}

function toInstant(time: ICAL.Time, floatingZone: string): number {
  if (time.isDate || time.zone === ICAL.Timezone.localTimezone) {
    return zonedToInstant(datePart(time), time.hour * 60 + time.minute, floatingZone) + time.second * 1_000
  }
  return time.toUnixTime() * 1_000
}

function peek(component: ICAL.Component, key: string): string {
  const value: unknown = component.getFirstPropertyValue(key)
  return typeof value === 'string' ? value : ''
}

function isCanceled(component: ICAL.Component): boolean {
  return peek(component, 'status').toUpperCase() === 'CANCELLED'
}

function revision(component: ICAL.Component): number {
  const sequence = Number(component.getFirstPropertyValue('sequence'))
  return Number.isFinite(sequence) ? sequence : 0
}

function latest<T>(items: T[], key: (item: T) => string, component: (item: T) => ICAL.Component): T[] {
  const entries = new Map<string, T>()
  for (const item of items) {
    const id = key(item)
    const old = entries.get(id)
    if (!old || revision(component(item)) >= revision(component(old))) entries.set(id, item)
  }
  return [...entries.values()]
}

export async function previewCalendarFile(text: string, now: number, zone: string): Promise<{
  entries: CalendarFileEntry[]; skipped: number; truncated: boolean; from: string; until: string;
}> {
  if (!text.trim() || new TextEncoder().encode(text).length > CALENDAR_FILE_MAX_BYTES) throw new Error('invalid-file')
  const calendar = new ICAL.Component(ICAL.parse(text.replace(/^\uFEFF/, '')))
  if (calendar.name !== 'vcalendar') throw new Error('invalid-file')
  useIntlTimezones(calendar)
  const fileZone = peek(calendar, 'x-wr-timezone')
  const floatingZone = fileZone && (() => {
    try { new Intl.DateTimeFormat('en', { timeZone: fileZone }); return fileZone } catch { return '' }
  })() || zone
  const from = localDate(now, zone)
  const until = addDays(from, CALENDAR_FILE_DAYS)
  const range = { start: dayRange(from, zone).start, end: dayRange(until, zone).start }
  const groups = new Map<string, ICAL.Component[]>()
  let skipped = 0
  let truncated = false
  let iterations = 0
  for (const item of calendar.getAllSubcomponents('vevent')) {
    const uid = peek(item, 'uid')
    if (!uid) { skipped++; continue }
    const group = groups.get(uid)
    if (group) group.push(item)
    else groups.set(uid, [item])
  }

  const rows = new Map<string, PreviewRow>()
  for (const [uid, components] of groups) {
    const keep = (item: ICAL.Event, startDate: ICAL.Time, endDate: ICAL.Time, recursAt?: string) => {
      const component = item.component
      if (isCanceled(component) || peek(component, 'transp').toUpperCase() === 'TRANSPARENT') return
      const start = toInstant(startDate, floatingZone)
      const end = toInstant(endDate, floatingZone)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !overlaps({ start, end }, range)) return
      const id = JSON.stringify([uid, recursAt ?? 'single'])
      const status = peek(component, 'status').toUpperCase() === 'TENTATIVE' ? 'tentative' : 'busy'
      rows.set(id, {
        summary: peek(component, 'summary').trim().slice(0, 160),
        allDay: startDate.isDate,
        // Preview the imported wall time in a zone Intl can display. Embedded custom TZIDs keep their exact instants.
        previewZone: startDate.zone instanceof IntlTimezone ? startDate.zone.identifier : startDate.isDate ? floatingZone : zone,
        event: { start, end, status,
          title: status === 'tentative' ? { ko: '가져온 미정 일정', en: 'Imported tentative event' } : { ko: '가져온 일정', en: 'Imported calendar event' },
        },
      })
    }

    try {
      const master = latest(components.filter((item) => !item.hasProperty('recurrence-id')), () => uid, (item) => item)[0]
      const recurrenceKey = (entry: ICAL.Event) => String(toInstant(entry.recurrenceId, floatingZone))
      const exceptions = latest(components.filter((item) => item.hasProperty('recurrence-id')).map((item) => new ICAL.Event(item)), recurrenceKey, (item) => item.component)
      const canceled = exceptions.filter((item) => isCanceled(item.component))
      const canceledIds = new Set(canceled.map(recurrenceKey))
      const canceledFrom = Math.min(Infinity, ...canceled.filter((item) => item.modifiesFuture()).map((item) => Number(recurrenceKey(item))))
      const overrides = exceptions.filter((item) => !isCanceled(item.component))
      if (master && isCanceled(master)) continue
      if (master) {
        const event = new ICAL.Event(master, { exceptions: overrides })
        if (!event.isRecurring()) keep(event, event.startDate, event.endDate)
        else {
          const excluded = new Set(master.getAllProperties('exdate').flatMap((property) => property.getValues())
            .filter((value): value is ICAL.Time => value instanceof ICAL.Time).map((value) => toInstant(value, floatingZone)))
          const masterStart = toInstant(event.startDate, floatingZone)
          if (!excluded.has(masterStart) && !canceledIds.has(String(masterStart)) && masterStart < canceledFrom) {
            const initial = event.getOccurrenceDetails(event.startDate)
            keep(initial.item, initial.startDate, initial.endDate, String(masterStart))
          }
          const iterator = event.iterator()
          for (let occurrence: ICAL.Time | ICAL.Period | null = iterator.next(); occurrence; occurrence = iterator.next()) {
            if (++iterations > MAX_OCCURRENCES) { truncated = true; break }
            const time = occurrence instanceof ICAL.Period ? occurrence.start : occurrence
            const nominal = toInstant(time, floatingZone)
            if (nominal >= range.end || nominal >= canceledFrom) break
            if (canceledIds.has(String(nominal))) continue
            const details = event.getOccurrenceDetails(time)
            const end = occurrence instanceof ICAL.Period && details.item === event ? occurrence.getEnd() : details.endDate
            keep(details.item, details.startDate, end, String(nominal))
            if (rows.size > MANUAL_EVENT_LIMIT) { truncated = true; break }
          }
        }
      }
      // A moved exception may land inside the preview even when its original occurrence is outside it.
      for (const exception of overrides) {
        keep(exception, exception.startDate, exception.endDate, recurrenceKey(exception))
      }
    } catch { skipped++ }
    if (rows.size > MANUAL_EVENT_LIMIT || iterations > MAX_OCCURRENCES) { truncated = true; break }
  }

  const visible = [...rows.entries()].sort(([, a], [, b]) => a.event.start - b.event.start || a.event.end - b.event.end)
    .slice(0, MANUAL_EVENT_LIMIT)
  const entries = await Promise.all(visible.map(async ([identity, row]): Promise<CalendarFileEntry> => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
    const id = manualCalendarId([...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join(''))
    return { ...row, event: { ...row.event, id } }
  }))
  return { entries, skipped, truncated, from, until }
}
