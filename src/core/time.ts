/** Epoch milliseconds. Every scheduled time in the app is an instant; wall-clock time is derived per zone. */
export type Instant = number

export interface Interval {
  start: Instant
  end: Instant
}

export const MIN = 60_000
export const DAY_MIN = 24 * 60

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formatters.set(zone, f)
  }
  return f
}

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

function zonedParts(t: Instant, zone: string): ZonedParts {
  const parts: Record<string, number> = {}
  for (const p of formatterFor(zone).formatToParts(t)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value)
  }
  return { year: parts.year!, month: parts.month!, day: parts.day!, hour: parts.hour!, minute: parts.minute! }
}

/** The zone's UTC offset in milliseconds at instant `t`. */
function offsetAt(t: Instant, zone: string): number {
  const p = zonedParts(t, zone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  return asUtc - Math.floor(t / MIN) * MIN
}

/** The instant at which the wall clock in `zone` shows `date` and `minutes` after midnight. */
export function zonedToInstant(date: string, minutes: number, zone: string): Instant {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const wall = Date.UTC(y, m - 1, d, 0, minutes)
  const guess = wall - offsetAt(wall, zone)
  // Re-read the offset at the guess so times near a daylight saving change land correctly.
  return wall - offsetAt(guess, zone)
}

const pad = (n: number) => String(n).padStart(2, '0')

export function localDate(t: Instant, zone: string): string {
  const p = zonedParts(t, zone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

export function minutesOfDay(t: Instant, zone: string): number {
  const p = zonedParts(t, zone)
  return p.hour * 60 + p.minute
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (DAY_MIN * MIN))
}

export function dayRange(date: string, zone: string): Interval {
  return { start: zonedToInstant(date, 0, zone), end: zonedToInstant(addDays(date, 1), 0, zone) }
}

/** 0 is Sunday. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function isWeekend(date: string): boolean {
  const w = weekdayOf(date)
  return w === 0 || w === 6
}

export function parseHM(hm: string): number {
  const [h, m] = hm.split(':').map(Number) as [number, number]
  return h * 60 + m
}

export function formatHM(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

export function ceilTo(t: Instant, stepMin: number): Instant {
  const step = stepMin * MIN
  return Math.ceil(t / step) * step
}

export function floorTo(t: Instant, stepMin: number): Instant {
  const step = stepMin * MIN
  return Math.floor(t / step) * step
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end
}

export function contains(outer: Interval, inner: Interval): boolean {
  return outer.start <= inner.start && inner.end <= outer.end
}

export function lengthMin(i: Interval): number {
  return (i.end - i.start) / MIN
}

/** Removes every `cuts` interval from `base`. Returns the remaining pieces sorted by start. */
export function subtract(base: Interval[], cuts: Interval[]): Interval[] {
  let pieces = [...base].sort((a, b) => a.start - b.start)
  for (const cut of cuts) {
    const next: Interval[] = []
    for (const p of pieces) {
      if (!overlaps(p, cut)) {
        next.push(p)
        continue
      }
      if (p.start < cut.start) next.push({ start: p.start, end: cut.start })
      if (cut.end < p.end) next.push({ start: cut.end, end: p.end })
    }
    pieces = next
  }
  return pieces
}
