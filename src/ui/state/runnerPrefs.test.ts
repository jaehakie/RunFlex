import { describe, expect, it } from 'vitest'
import { courseId, courseToSave, fmtPace, loadPrefs, savePrefs, withCourse, withoutCourse } from './runnerPrefs'
import { courseName, mapsUrl, type Course } from './travel'

const course: Course = {
  coordinates: [[43.0611, 141.3565], [43.0625, 141.354], [43.0597, 141.3464], [43.0611, 141.3565]], origin: [43.0611, 141.3565],
  landmarks: [{ name: '오도리 공원', point: [43.0597, 141.3464] }], distanceKm: 2.76, minutes: 20, kind: 'loop', heading: 'W',
}

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}

describe('runner preferences kept on the device', () => {
  it('saves the pace and routes, and reads them back', () => {
    const storage = memory()
    const prefs = withCourse({ paceSec: 390 }, courseToSave(course, '삿포로 · 오도리 공원', 1000))
    expect(savePrefs(prefs, storage)).toBe(true)
    expect(loadPrefs(storage)).toEqual(prefs)
    expect(withoutCourse(prefs, courseId(course)).courses).toEqual([])
  })

  it('keeps one copy of a route saved twice, newest first', () => {
    const first = withCourse({}, courseToSave(course, 'A', 1))
    const again = withCourse(first, courseToSave(course, 'B', 2))
    expect(again.courses).toHaveLength(1)
    expect(again.courses![0]!.place).toBe('B')
  })

  it('drops stored values it cannot trust', () => {
    const storage = memory({ 'runflex.runner': JSON.stringify({ paceSec: 20, home: { name: 'x' }, courses: [{ id: 'a', place: 'b', savedAt: 1, course: { coordinates: [] } }] }) })
    expect(loadPrefs(storage)).toEqual({ courses: [] })
    expect(loadPrefs(memory({ 'runflex.runner': '{broken' }))).toEqual({})
  })

  it('thins a long route before saving it', () => {
    const long = { ...course, coordinates: Array.from({ length: 1500 }, (_, i): [number, number] => [43 + i / 1e5, 141]) }
    const saved = courseToSave(long, 'x', 1).course.coordinates
    expect(saved.length).toBeLessThanOrEqual(400)
    expect(saved.at(-1)).toEqual(long.coordinates.at(-1))
  })

  it('formats a pace as minutes and seconds', () => {
    expect(fmtPace(420)).toBe('7:00')
    expect(fmtPace(395)).toBe('6:35')
  })
})

describe('describing a route', () => {
  it('names a route by its landmarks, or by its direction when it has none', () => {
    expect(courseName(course, 'ko')).toBe('오도리 공원')
    expect(courseName({ ...course, landmarks: [] }, 'ko')).toBe('서쪽 순환 코스')
    expect(courseName({ ...course, landmarks: [], kind: 'out-back', heading: 'NE' }, 'en')).toBe('Out and back to the north-east')
  })

  it('links to walking directions that start and end at the same place', () => {
    const url = new URL(mapsUrl(course))
    expect(url.searchParams.get('origin')).toBe('43.06110,141.35650')
    expect(url.searchParams.get('destination')).toBe(url.searchParams.get('origin'))
    expect(url.searchParams.get('waypoints')).toBe('43.05970,141.34640')
    expect(url.searchParams.get('travelmode')).toBe('walking')
    expect(new URL(mapsUrl({ ...course, landmarks: [] })).searchParams.get('waypoints')!.split('|')).toHaveLength(3)
  })
})
