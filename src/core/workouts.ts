import { MIN, type Instant, type Interval } from './time'
import type { Settings, Workout, WorkoutType } from './types'

/** Hard sessions need an easy or rest day on either side. */
export function isHard(type: WorkoutType): boolean {
  return type === 'long' || type === 'tempo' || type === 'intervals'
}

/** Splits the buffer into preparation before the run and cleanup after it. */
export function bufferSplit(bufferMin: number): { prepMin: number; cleanupMin: number } {
  const prepMin = Math.min(bufferMin, Math.round(bufferMin / 15) * 5)
  return { prepMin, cleanupMin: bufferMin - prepMin }
}

/** The calendar time a run occupies, including preparation and cleanup. */
export function blockOf(start: Instant, durationMin: number, settings: Settings): Interval {
  const { prepMin, cleanupMin } = bufferSplit(settings.bufferMin)
  return { start: start - prepMin * MIN, end: start + (durationMin + cleanupMin) * MIN }
}

export function workoutBlock(w: Workout, settings: Settings): Interval | null {
  return w.start === null ? null : blockOf(w.start, w.durationMin, settings)
}

export function runInterval(w: Workout): Interval | null {
  return w.start === null ? null : { start: w.start, end: w.start + w.durationMin * MIN }
}

export type Effort = 'very-easy' | 'easy' | 'comfortably-hard' | 'hard'

export interface Step {
  kind: 'warmup' | 'main' | 'repeats' | 'cooldown'
  minutes: number
  effort: Effort
  reps?: { count: number; hardMin: number; easyMin: number }
}

const REP_HARD_MIN = 2
const REP_EASY_MIN = 2

/** The parts of a workout the runner follows. Their minutes add up to the duration. */
export function structureOf(type: WorkoutType, durationMin: number): Step[] {
  if (type === 'easy' || type === 'long') return [{ kind: 'main', minutes: durationMin, effort: 'easy' }]
  if (type === 'recovery') return [{ kind: 'main', minutes: durationMin, effort: 'very-easy' }]

  const warmup = durationMin >= 30 ? 10 : 5
  if (type === 'tempo') {
    return [
      { kind: 'warmup', minutes: warmup, effort: 'easy' },
      { kind: 'main', minutes: durationMin - warmup * 2, effort: 'comfortably-hard' },
      { kind: 'cooldown', minutes: warmup, effort: 'easy' },
    ]
  }

  const repLength = REP_HARD_MIN + REP_EASY_MIN
  const count = Math.max(1, Math.floor((durationMin - warmup * 2) / repLength))
  return [
    { kind: 'warmup', minutes: warmup, effort: 'easy' },
    {
      kind: 'repeats',
      minutes: count * repLength,
      effort: 'hard',
      reps: { count, hardMin: REP_HARD_MIN, easyMin: REP_EASY_MIN },
    },
    { kind: 'cooldown', minutes: durationMin - warmup - count * repLength, effort: 'easy' },
  ]
}
