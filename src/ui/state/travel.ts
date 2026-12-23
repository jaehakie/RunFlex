import type { Lang } from '../../core/types'
import type { Weather } from '../../data/weatherAdvice'
import { DAY_MIN, zonedToInstant } from '../../core/time'

export type Point = [number, number]
export interface Destination { id: string; name: string; region: string; point: Point; zone: string }
export interface Trip { destination: Destination; from: string; to: string; fromMin?: number; toMin?: number }
const TRIP_KEY = 'runflex.trip'
const TRIPS_KEY = 'runflex.trips'

export function tripRange(trip: Trip) {
  const zone = trip.destination.zone
  return { start: zonedToInstant(trip.from, trip.fromMin ?? 0, zone), end: zonedToInstant(trip.to, trip.toMin ?? DAY_MIN, zone) }
}

export function inTrip(trip: Trip, instant: number): boolean {
  const range = tripRange(trip)
  return range.start <= instant && instant < range.end
}

export function tripAt(trips: Trip[], instant: number): Trip | undefined {
  return trips.find((trip) => inTrip(trip, instant))
}

export function travelZone(trips: Trip[] | Trip | null, destination: Destination | null, instant: number | null): string | undefined {
  const scheduled = Array.isArray(trips) ? trips : trips ? [trips] : []
  if (scheduled.length && (!destination || scheduled.some((trip) => trip.destination.id === destination.id))) {
    return instant === null ? undefined : tripAt(scheduled, instant)?.destination.zone
  }
  return destination?.zone
}

function validTrip(trip: Trip): boolean {
  if (!trip || !trip.destination || typeof trip.destination.name !== 'string' || typeof trip.destination.region !== 'string' ||
      typeof trip.destination.id !== 'string' || typeof trip.destination.zone !== 'string' || !Array.isArray(trip.destination.point) ||
      trip.destination.point.length !== 2 || !trip.destination.point.every(Number.isFinite) || !validTripDates(trip.from, trip.to) ||
      ![trip.fromMin, trip.toMin].every((min) => min === undefined || Number.isInteger(min) && min >= 0 && min < DAY_MIN)) return false
  try {
    const { start, end } = tripRange(trip)
    return Number.isFinite(start) && Number.isFinite(end) && start < end
  } catch { return false }
}

export function orderedTrips(trips: Trip[]): Trip[] | undefined {
  if (trips.length > 40 || !trips.every(validTrip)) return undefined
  const dated = trips.map((trip) => ({ range: tripRange(trip), trip })).sort((a, b) => a.range.start - b.range.start)
  if (dated.some((item, index) => index > 0 && dated[index - 1]!.range.end > item.range.start)) return undefined
  return dated.map((entry) => entry.trip)
}

export function loadTrips(storage: Pick<Storage, 'getItem'> = localStorage): Trip[] {
  try {
    const stored = storage.getItem(TRIPS_KEY)
    if (stored !== null) {
      const trips: unknown = JSON.parse(stored)
      return Array.isArray(trips) ? orderedTrips(trips) ?? [] : []
    }
    const trip = JSON.parse(storage.getItem(TRIP_KEY) ?? 'null') as Trip | null
    return trip && validTrip(trip) ? [trip] : []
  } catch { return [] }
}

export function validTripDates(from: unknown, to: unknown): boolean {
  const valid = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
  return valid(from) && valid(to) && from <= to
}

export function saveTrips(trips: Trip[], storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): boolean {
  try {
    const ordered = orderedTrips(trips)
    if (!ordered) return false
    storage.setItem(TRIPS_KEY, JSON.stringify(ordered))
    storage.removeItem(TRIP_KEY)
    return true
  } catch { return false }
}

export const tripKey = (trip: Trip) => JSON.stringify([trip.destination.id, trip.from, trip.to, trip.fromMin, trip.toMin])
export type CourseShape = 'loop' | 'out-back'
export type Heading = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW'
export interface Course {
  coordinates: Point[]
  origin: Point
  /** Landmarks the course passes. Empty when it was drawn around the start without landmarks. */
  landmarks: { name: string; point: Point }[]
  distanceKm: number
  minutes: number
  kind?: CourseShape
  /** The side of the start the course heads to. */
  heading?: Heading
}
export interface CourseResult {
  weather: Weather | null
  course: Course | null
  courses?: Course[]
  fetchedAt?: number
  reason: 'thunderstorm' | 'map-unavailable' | 'no-loop' | null
}

const headings: Record<Heading, { ko: string; en: string }> = {
  N: { ko: '북쪽', en: 'north' }, NE: { ko: '북동쪽', en: 'north-east' }, E: { ko: '동쪽', en: 'east' }, SE: { ko: '남동쪽', en: 'south-east' },
  S: { ko: '남쪽', en: 'south' }, SW: { ko: '남서쪽', en: 'south-west' }, W: { ko: '서쪽', en: 'west' }, NW: { ko: '북서쪽', en: 'north-west' },
}

/** The landmarks a course passes, or the direction it heads when it has none. */
export function courseName(course: Course, lang: Lang): string {
  if (course.landmarks.length) return course.landmarks.map((stop) => stop.name).join(' · ')
  const side = course.heading ? headings[course.heading][lang] : ''
  if (lang === 'ko') return `${side} ${course.kind === 'out-back' ? '왕복' : '순환'} 코스`.trim()
  return `${course.kind === 'out-back' ? 'Out and back' : 'Loop'}${side ? ` to the ${side}` : ''}`
}

/** Walking directions for the course in a map app, through its landmarks or a few points along it. */
export function mapsUrl(course: Course): string {
  const along = [0.25, 0.5, 0.75].map((share) => course.coordinates[Math.floor((course.coordinates.length - 1) * share)]!)
  const via = course.landmarks.length ? course.landmarks.map((stop) => stop.point) : course.kind === 'out-back' ? [along[1]!] : along
  const at = (point: Point) => point.map((n) => n.toFixed(5)).join(',')
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', origin: at(course.origin), destination: at(course.origin),
    waypoints: via.map(at).join('|'), travelmode: 'walking' })}`
}

export function sydney(lang: Lang): Destination {
  return { id: 'sydney-sample', name: lang === 'ko' ? '시드니 · 서큘러 키' : 'Sydney · Circular Quay', region: '', point: [-33.8611, 151.2111], zone: 'Australia/Sydney' }
}

export function destinationName(destination: Destination, lang: Lang): string {
  return destination.name || (lang === 'ko' ? '현재 위치' : 'Current location')
}
