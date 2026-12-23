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

export interface PrepMiss {
  dayId: string
  zone: string
  start: Instant | null
  reason: 'skipped' | 'canceled' | 'unlogged'
}

/** A race preparation task rides on a workout and needs that workout to be long enough. */
export interface PrepTask {
  id: string
  kind: PrepTaskKind
  workoutId: string
  minDurationMin: number
  result?: TaskResult
  tracked?: boolean
}

/** `ran` means the carrying workout is completed and the outcome is waiting to be recorded. */
export type TaskStatus = 'scheduled' | 'open' | 'ran' | 'done'
export type TaskResult = 'done' | 'not-done'

export type SkipReason = 'assignment' | 'schedule' | 'fatigue' | 'other'

export type CheckInInput = { note?: string; fileImport?: { provider: 'garmin-tcx'; start: Instant } } & (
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
  preparation?: { race: RaceGoal; tasks: PrepTask[] }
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

export interface Availability {
  weekdays: Partial<Record<number, LocalWindow[]>>
  exceptions: { from: string; to: string; windows: LocalWindow[] }[]
}

export interface TrainingBasis {
  longest: number
  easy: number
  /** One run of the week that is longer than the usual easy run, while the runner builds up to a long run. */
  stretch?: number
  /** How far past `longest` a run may go where 10% of it is less. A week saved before this step has none and keeps the 10% line. */
  spikeStepMin?: number
  /** The easy run in the last six days before a race. A week saved before this rule has none and keeps `easy` there. */
  raceWeekEasy?: number
  recover: boolean
  shortEasyRuns?: boolean
  evidence?: { runs: number; easyRuns: number; longest: 'logs' | 'reported' | 'default'; easy: 'logs' | 'reported' | 'default';
    recovery?: { day: string; reason: 'fatigue' | 'effort'; until: number; effort?: number } }
}

export interface RaceGoal {
  id?: string
  name: LocalizedText
  date: string
  goal: 'finish' | 'consistency'
}

export interface Profile {
  race: RaceGoal
  homeZone: string
  preferred: { weekday: LocalWindow[]; weekend: LocalWindow[] }
  preferredDays?: number[]
  availability?: Availability
  /** Earliest preparation start and latest cleanup end the coach will ever suggest. */
  dayWindow: LocalWindow
  longestRunLast30dMin: number
  typicalEasyMin: number
  shortEasyRuns?: boolean
  /** Minutes a run may go past the longest recent run where 10% of it is less. Without it the 10% line applies alone. */
  spikeStepMin?: number
  raceAwareScheduling?: boolean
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
