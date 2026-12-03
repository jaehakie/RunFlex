// Builders shared by the core tests. Not used by the app.
import { parseHM, zonedToInstant, type Instant } from './time'
import type { CalendarEvent, PlanContext, PlanDay, Profile, Workout, WorkoutType } from './types'

export const SEOUL = 'Asia/Seoul'
export const SYDNEY = 'Australia/Sydney'

/** Monday 7 December to Sunday 13 December 2026. */
export const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
export const [MON, TUE, WED, THU, FRI, SAT, SUN] = WEEK as [string, string, string, string, string, string, string]

export const at = (date: string, hm: string, zone = SEOUL): Instant => zonedToInstant(date, parseHM(hm), zone)

export const testProfile: Profile = {
  race: { name: { en: 'Test Marathon', ko: '테스트 마라톤' }, date: '2027-02-21', goal: 'finish' },
  homeZone: SEOUL,
  preferred: {
    weekday: [
      { startMin: parseHM('06:30'), endMin: parseHM('08:00') },
      { startMin: parseHM('18:00'), endMin: parseHM('20:30') },
    ],
    weekend: [
      { startMin: parseHM('07:00'), endMin: parseHM('11:00') },
      { startMin: parseHM('14:00'), endMin: parseHM('18:00') },
    ],
  },
  dayWindow: { startMin: parseHM('06:00'), endMin: parseHM('21:30') },
  longestRunLast30dMin: 95,
  typicalEasyMin: 40,
}

export function makeCtx(over: Partial<PlanContext> = {}): PlanContext {
  return {
    now: at(MON, '06:00'),
    days: WEEK.map((id): PlanDay => ({ id, zone: SEOUL })),
    events: [],
    profile: testProfile,
    settings: { bufferMin: 15 },
    answers: { events: {}, ranges: [] },
    ...over,
  }
}

export function event(
  id: string,
  date: string,
  from: string,
  to: string,
  status: CalendarEvent['status'] = 'busy',
  zone = SEOUL,
): CalendarEvent {
  return { id, title: { en: id, ko: id }, start: at(date, from, zone), end: at(date, to, zone), status }
}

export function workout(
  id: string,
  type: WorkoutType,
  date: string,
  hm: string,
  durationMin: number,
  over: Partial<Workout> = {},
): Workout {
  return {
    id,
    type,
    durationMin,
    plannedType: type,
    plannedDurationMin: durationMin,
    homeDayId: date,
    usualStartMin: parseHM(hm),
    dayId: date,
    start: at(date, hm),
    status: 'planned',
    ...over,
  }
}
