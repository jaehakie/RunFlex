// Sample runner, training week and calendar for the Milestone 1 simulation. All values are
// fictional, including the race date, and only exist to exercise the coaching flow.
import type { Scenario, ScenarioStep } from '../core/engine'
import { addDays, dayRange, localDate, parseHM, weekdayOf, zonedToInstant, type Instant } from '../core/time'
import type { CalendarEvent, LocalizedText, PlanDay, PrepTask, Profile, Workout, WorkoutType } from '../core/types'

export const SEOUL = 'Asia/Seoul'
export const SYDNEY = 'Australia/Sydney'

/** Monday 7 December to Sunday 13 December 2026. */
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
const [MON, TUE, WED, THU, FRI, SAT, SUN] = WEEK as [string, string, string, string, string, string, string]

const at = (date: string, hm: string, zone = SEOUL): Instant => zonedToInstant(date, parseHM(hm), zone)
const text = (en: string, ko: string): LocalizedText => ({ en, ko })

export const profile: Profile = {
  race: { name: text('Daegu Marathon', '대구마라톤'), date: '2027-02-21', goal: 'finish' },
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

function workout(id: string, type: WorkoutType, date: string, hm: string, durationMin: number, zone = SEOUL): Workout {
  return {
    id,
    type,
    durationMin,
    plannedType: type,
    plannedDurationMin: durationMin,
    homeDayId: date,
    usualStartMin: parseHM(hm),
    dayId: date,
    start: at(date, hm, zone),
    status: 'planned',
  }
}

function week(weekendZone = SEOUL, dates = WEEK, weekdayZone = SEOUL): Workout[] {
  const [, tue, wed, thu, , sat, sun] = dates as [string, string, string, string, string, string, string]
  return [
    workout('tue-tempo', 'tempo', tue, '18:30', 45, weekdayZone),
    workout('wed-easy', 'easy', wed, '18:30', 40, weekdayZone),
    workout('thu-intervals', 'intervals', thu, '18:30', 45, weekdayZone),
    workout('sat-long', 'long', sat, '15:30', 100, weekendZone),
    workout('sun-easy', 'easy', sun, '07:30', 40, weekendZone),
  ]
}

const tasks: PrepTask[] = [
  { id: 'fueling', kind: 'fueling-rehearsal', workoutId: 'sat-long', minDurationMin: 90 },
  { id: 'late-check', kind: 'late-run-check', workoutId: 'sat-long', minDurationMin: 75 },
]

function event(
  id: string,
  title: LocalizedText,
  date: string,
  from: string,
  to: string,
  status: CalendarEvent['status'] = 'busy',
  zone = SEOUL,
): CalendarEvent {
  return { id, title, start: at(date, from, zone), end: at(date, to, zone), status }
}

const classes = (): CalendarEvent[] => [
  event('class-mon', text('Classes', '수업'), MON, '10:00', '16:00'),
  event('class-tue', text('Classes', '수업'), TUE, '09:00', '17:00'),
  event('class-wed', text('Classes', '수업'), WED, '10:00', '16:00'),
  event('class-thu', text('Classes', '수업'), THU, '09:00', '17:00'),
  event('class-fri', text('Classes', '수업'), FRI, '10:00', '13:00'),
]

const seoulDays: PlanDay[] = WEEK.map((id) => ({ id, zone: SEOUL }))

const earlierMeeting: Scenario = {
  id: 'earlier-meeting',
  title: text('Meeting moved earlier', '회의가 앞당겨짐'),
  summary: text(
    'Saturday afternoon. A team meeting moves into the long run slot, then Sunday changes twice.',
    '토요일 팀 회의가 롱런과 겹쳐요. 이어서 일요일 일정도 두 번 바뀌어요.',
  ),
  now: at(SAT, '14:20'),
  days: seoulDays,
  profile,
  events: [
    ...classes(),
    event('cafe-shift', text('Café shift', '카페 아르바이트'), SAT, '08:30', '13:30'),
    event('family-dinner', text('Family dinner', '가족 저녁 식사'), SAT, '17:30', '21:30'),
    event('brunch', text('Brunch with relatives', '친척과 브런치'), SUN, '08:30', '12:00'),
    event('capstone', text('Capstone team meeting', '캡스톤 팀 회의'), SUN, '12:00', '14:00'),
    event('study-group', text('Study group (maybe)', '스터디 모임 (미정)'), SUN, '14:00', '17:00', 'tentative'),
    event('exchange-call', text('Call with exchange office', '교환학생 사무실 통화'), SUN, '18:00', '19:00'),
  ],
  workouts: week(),
  tasks,
  steps: [
    {
      id: 'capstone-earlier',
      title: text('Capstone meeting moved to today 15:00–17:00', '캡스톤 회의가 오늘 15:00–17:00으로 변경'),
      ops: [{ op: 'move', id: 'capstone', start: at(SAT, '15:00'), end: at(SAT, '17:00') }],
    },
    {
      id: 'study-group-confirmed',
      title: text('Sunday study group confirmed', '일요일 스터디 모임 확정'),
      ops: [{ op: 'set-status', id: 'study-group', status: 'busy' }],
    },
    {
      id: 'brunch-cancelled',
      title: text('Sunday brunch cancelled', '일요일 브런치 취소'),
      ops: [{ op: 'remove', id: 'brunch' }],
    },
    {
      id: 'coffee-added',
      title: text('Coffee with a friend added Sunday 19:30', '일요일 19:30 친구와 커피 약속 추가'),
      ops: [{ op: 'add', event: event('coffee', text('Coffee with a friend', '친구와 커피'), SUN, '19:30', '20:30') }],
    },
  ],
}

const examWeek: Scenario = {
  id: 'exam-week',
  title: text('Exam week', '시험 주간'),
  summary: text(
    'Monday morning. The exam timetable lands on three training evenings.',
    '월요일 아침에 시험 시간표가 나와요. 저녁 운동 세 번이 영향을 받아요.',
  ),
  now: at(MON, '08:00'),
  days: seoulDays,
  profile,
  events: [
    ...classes(),
    event('cafe-shift', text('Café shift', '카페 아르바이트'), SAT, '08:30', '13:30'),
    event('family-dinner', text('Family dinner', '가족 저녁 식사'), SAT, '17:30', '21:30'),
  ],
  workouts: week(),
  tasks,
  steps: [
    {
      id: 'timetable',
      title: text('Exam timetable published', '시험 시간표 발표'),
      ops: [
        { op: 'add', event: event('exam-tue', text('Statistics exam', '통계학 시험'), TUE, '18:00', '20:00') },
        { op: 'add', event: event('review-wed', text('Exam review session', '시험 대비 복습 세션'), WED, '18:00', '21:00') },
        { op: 'add', event: event('study-thu', text('Morning study group', '아침 스터디'), THU, '06:30', '09:00') },
        { op: 'add', event: event('exam-thu', text('Economics exam', '경제학 시험'), THU, '18:00', '21:00') },
      ],
    },
    {
      id: 'office-hours',
      title: text('Office hours added Wednesday 12:00', '수요일 12:00 교수 면담 추가'),
      ops: [{ op: 'add', event: event('office-hours', text('Office hours', '교수 면담'), WED, '12:00', '12:30') }],
    },
    {
      id: 'study-moved',
      title: text('Thursday study group moved to lunchtime', '목요일 스터디가 점심시간으로 이동'),
      ops: [{ op: 'move', id: 'study-thu', start: at(THU, '12:00'), end: at(THU, '13:00') }],
    },
  ],
}

const travelDays: PlanDay[] = WEEK.map((id) => ({ id, zone: id >= SAT ? SYDNEY : SEOUL }))

const travelWeekend: Scenario = {
  id: 'travel-weekend',
  title: text('Lost weekend while traveling', '여행 중 사라진 주말'),
  summary: text(
    'Friday in Seoul before a flight to a program in Sydney. A field trip takes the weekend.',
    '금요일에 시드니로 떠나요. 현장 학습이 주말 롱런과 겹쳐요.',
  ),
  now: at(FRI, '12:00'),
  days: travelDays,
  profile,
  events: [
    ...classes(),
    {
      id: 'flight',
      title: text('Flight to Sydney', '시드니행 비행기'),
      start: at(FRI, '19:00'),
      end: at(SAT, '07:30', SYDNEY),
      status: 'busy',
    },
    event('check-in', text('Airport transfer and check-in', '공항 이동과 체크인'), SAT, '07:30', '09:00', 'busy', SYDNEY),
    event('orientation', text('Program orientation', '프로그램 오리엔테이션'), SAT, '09:00', '13:00', 'busy', SYDNEY),
    event('welcome-dinner', text('Welcome dinner', '환영 만찬'), SUN, '18:00', '21:00', 'busy', SYDNEY),
  ],
  workouts: week(SYDNEY),
  tasks,
  steps: [
    {
      id: 'field-trip',
      title: text('Weekend field trip added', '주말 현장 학습 추가'),
      now: at(SAT, '08:00', SYDNEY),
      ops: [
        { op: 'add', event: event('trip-sat', text('Field trip: Blue Mountains', '현장 학습: 블루마운틴'), SAT, '13:00', '21:30', 'busy', SYDNEY) },
        { op: 'add', event: event('trip-sun', text('Field trip: Blue Mountains', '현장 학습: 블루마운틴'), SUN, '07:00', '17:00', 'busy', SYDNEY) },
      ],
    },
    {
      id: 'trip-shortened',
      title: text('Sunday field trip ends at 13:00', '일요일 현장 학습이 13:00에 종료'),
      ops: [{ op: 'move', id: 'trip-sun', start: at(SUN, '07:00', SYDNEY), end: at(SUN, '13:00', SYDNEY) }],
    },
  ],
}

const workoutFeedback: Scenario = {
  id: 'workout-feedback',
  title: text('Workout check-in', '운동 체크인'),
  summary: text(
    'Log Wednesday’s easy run, or try skipping it for an assignment.',
    '수요일 이지런을 기록해 보거나 과제 때문에 건너뛴 경우를 살펴봐요.',
  ),
  now: at(WED, '19:20'),
  days: seoulDays,
  profile,
  events: classes(),
  workouts: week(),
  tasks,
  awaitingCheckIn: ['wed-easy'],
  steps: [],
}

export const scenarios: Scenario[] = [earlierMeeting, examWeek, travelWeekend, workoutFeedback]

export function calendarWeek(now: Instant, zone: string) {
  const today = localDate(now, zone)
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7))
  const dates = Array.from({ length: 7 }, (_, day) => addDays(monday, day))
  return { monday, dates, from: dayRange(monday, zone).start, to: dayRange(dates[6]!, zone).end }
}

/** A live week uses the starter workouts on real dates. Older days carry no fictional finishes. */
export function liveCalendarScenario(key: string, startedAt: Instant, zone: string): Scenario {
  const { monday, dates } = calendarWeek(startedAt, zone)
  const workouts = week(zone, dates, zone).filter((w) => w.start! >= startedAt)
  return {
    id: `google-${key}-${monday}`, source: 'google', title: text('Google Calendar', 'Google 캘린더'),
    summary: text('Training with your primary calendar', 'Google 기본 캘린더로 훈련 계획을 확인해요.'),
    now: startedAt, days: dates.map((id) => ({ id, zone })), profile: { ...profile, homeZone: zone },
    events: [], workouts, tasks: tasks.filter((task) => workouts.some((w) => w.id === task.workoutId)), steps: [],
  }
}

export type { ScenarioStep }
