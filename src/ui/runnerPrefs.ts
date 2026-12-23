import type { Course, Destination, Point } from './travel'

const KEY = 'runflex.runner'
export const DEFAULT_PACE_SEC = 420
export const MIN_PACE_SEC = 210
export const MAX_PACE_SEC = 720
const MAX_COURSES = 12
const MAX_COURSE_POINTS = 400

export interface SavedCourse { id: string; place: string; savedAt: number; course: Course }

/** Choices kept on this device: the runner's easy pace, where they usually run, and courses they liked. */
export interface RunnerPrefs {
  /** Seconds per kilometre at an easy effort. */
  paceSec?: number
  home?: Destination
  courses?: SavedCourse[]
}

function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(value[0] as number) <= 90 && Math.abs(value[1] as number) <= 180
}

function isPlace(value: unknown): value is Destination {
  const place = value as Destination | null
  return Boolean(place) && typeof place === 'object' && typeof place!.id === 'string' && typeof place!.name === 'string' &&
    typeof place!.region === 'string' && typeof place!.zone === 'string' && isPoint(place!.point)
}

function isCourse(value: unknown): value is Course {
  const course = value as Course | null
  return Boolean(course) && typeof course === 'object' && Array.isArray(course!.coordinates) && course!.coordinates.length >= 2 &&
    course!.coordinates.length <= MAX_COURSE_POINTS && course!.coordinates.every(isPoint) && isPoint(course!.origin) &&
    Number.isFinite(course!.distanceKm) && Number.isFinite(course!.minutes) && Array.isArray(course!.landmarks) &&
    course!.landmarks.every((stop) => stop && typeof stop.name === 'string' && isPoint(stop.point))
}

export function loadPrefs(storage: Pick<Storage, 'getItem'> = localStorage): RunnerPrefs {
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? 'null') as RunnerPrefs | null
    if (!saved || typeof saved !== 'object') return {}
    return {
      ...(Number.isInteger(saved.paceSec) && saved.paceSec! >= MIN_PACE_SEC && saved.paceSec! <= MAX_PACE_SEC && { paceSec: saved.paceSec }),
      ...(isPlace(saved.home) && { home: saved.home }),
      ...(Array.isArray(saved.courses) && { courses: saved.courses.filter((entry) => entry && typeof entry.id === 'string' &&
        typeof entry.place === 'string' && Number.isFinite(entry.savedAt) && isCourse(entry.course)).slice(0, MAX_COURSES) }),
    }
  } catch { return {} }
}

export function savePrefs(prefs: RunnerPrefs, storage: Pick<Storage, 'setItem'> = localStorage): boolean {
  try { storage.setItem(KEY, JSON.stringify(prefs)); return true } catch { return false }
}

/** A saved course keeps its shape with fewer points, so a dozen of them stay small. */
export function courseToSave(course: Course, place: string, now: number): SavedCourse {
  const step = Math.ceil(course.coordinates.length / MAX_COURSE_POINTS)
  const coordinates = course.coordinates.filter((_, index) => index % step === 0 || index === course.coordinates.length - 1)
  return { id: courseId(course), place, savedAt: now, course: { ...course, coordinates } }
}

/** Identifies a course by where it starts, how far it goes and what it passes. */
export function courseId(course: Course): string {
  return [course.origin.map((n) => n.toFixed(4)).join(','), course.distanceKm, course.kind ?? 'loop', course.heading ?? '',
    course.landmarks.map((stop) => stop.name).join('/')].join('|')
}

export function withCourse(prefs: RunnerPrefs, entry: SavedCourse): RunnerPrefs {
  return { ...prefs, courses: [entry, ...(prefs.courses ?? []).filter((saved) => saved.id !== entry.id)].slice(0, MAX_COURSES) }
}

export function withoutCourse(prefs: RunnerPrefs, id: string): RunnerPrefs {
  return { ...prefs, courses: (prefs.courses ?? []).filter((saved) => saved.id !== id) }
}

/** "6:30" for 390 seconds per kilometre. */
export function fmtPace(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

export const paceChoices = Array.from({ length: (MAX_PACE_SEC - 240) / 15 + 1 }, (_, i) => 240 + i * 15)
