import type { Instant, Interval } from './time'

export type Lang = 'en' | 'ko'
export type LocalizedText = Record<Lang, string>

export type WorkoutType = 'easy' | 'recovery' | 'long' | 'tempo' | 'intervals'
export type WorkoutStatus = 'planned' | 'completed' | 'dropped'

export interface Workout {
  id: string
  type: WorkoutType
  durationMin: number
  /** Type and duration in the starter plan. Rescheduling tries to restore these. */
  plannedType: WorkoutType
  plannedDurationMin: number
  /** Day the workout was first planned on. Used to keep moves close to the original day. */
  homeDayId: string
  /** Usual run start in minutes after local midnight. Moves stay as close to it as they can. */
  usualStartMin: number
  /** Plan day the workout is on. Null when dropped. */
  dayId: string | null
  /** When the run itself starts. Preparation time comes before it. Null when dropped. */
  start: Instant | null
  status: WorkoutStatus
}

export type PrepTaskKind = 'fueling-rehearsal' | 'late-run-check'

/** A race preparation task rides on a workout and needs that workout to be long enough. */
export interface PrepTask {
  id: string
  kind: PrepTaskKind
  workoutId: string
  minDurationMin: number
  result?: TaskResult
}

/** `ran` means the carrying workout is completed and the outcome is waiting to be recorded. */
export type TaskStatus = 'scheduled' | 'open' | 'ran' | 'done'
export type TaskResult = 'done' | 'not-done'

export type SkipReason = 'assignment' | 'schedule' | 'fatigue' | 'other'

export type CheckInInput = { note?: string } & (
  | { outcome: 'completed' | 'shortened'; actualMin: number; effort: number; taskResults?: Record<string, TaskResult> }
  | { outcome: 'skipped'; reason: SkipReason }
)

export type WorkoutLog = CheckInInput & {
  workoutId: string
  workoutType: WorkoutType
  plannedMin: number
  dayId: string
  start: Instant
  /** The upcoming session selected when the runner reported fatigue. */
  recoveryTargetId?: string
}

export interface CalendarEvent {
  id: string
  title: LocalizedText
  start: Instant
  end: Instant
  status: 'busy' | 'tentative'
}

/** One local calendar date of the training week, in the zone the runner is in that day. */
export interface PlanDay {
  id: string
  zone: string
}

/** Minutes after local midnight. */
export interface LocalWindow {
  startMin: number
  endMin: number
}

export interface RaceGoal {
  name: LocalizedText
  date: string
  goal: 'finish'
}

export interface Profile {
  race: RaceGoal
  homeZone: string
  preferred: { weekday: LocalWindow[]; weekend: LocalWindow[] }
  /** Earliest preparation start and latest cleanup end the coach will ever suggest. */
  dayWindow: LocalWindow
  longestRunLast30dMin: number
  typicalEasyMin: number
}

export interface Settings {
  /** Total preparation and cleanup time around a run. */
  bufferMin: number
}

/** What the runner has told the coach about uncertain time. */
export interface Answers {
  /** Tentative events the runner resolved: `free` means the time is usable. */
  events: Record<string, 'free' | 'busy'>
  /** Time outside the preferred windows the runner confirmed or ruled out. */
  ranges: { interval: Interval; free: boolean }[]
}

export interface PlanContext {
  now: Instant
  days: PlanDay[]
  events: CalendarEvent[]
  profile: Profile
  settings: Settings
  answers: Answers
}
