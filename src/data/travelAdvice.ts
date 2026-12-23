import { addDays, localDate, zonedToInstant } from '../core/time'
import type { Workout } from '../core/types'
import { isHard } from '../core/workouts'

/** `arrival`: the day the runner travels in. `time-shift`: the body clock is still catching up. */
export type TravelCare = 'arrival' | 'time-shift'

interface TripSpan { from: string; to: string; destination: { zone: string } }

// Working assumptions, recorded in docs/running-training-references.md: a travel day is tiring on
// its own, and after a shift of three hours or more hard running waits two more days.
const SHIFT_HOURS = 3
const SHIFT_DAYS = 2

/** Hours between the clocks of two zones on a date. */
export function zoneGapHours(a: string, b: string, date: string): number {
  return Math.abs(zonedToInstant(date, 0, a) - zonedToInstant(date, 0, b)) / 3_600_000
}

/**
 * Whether a hard session should be eased because of the trip it falls in. Easy runs are left
 * alone. This only advises: the runner decides whether the plan changes.
 */
export function travelCare(workout: Workout, trips: TripSpan[], homeZone: string): TravelCare | null {
  if (workout.status !== 'planned' || workout.start === null || !isHard(workout.type)) return null
  for (const [index, trip] of trips.entries()) {
    const zone = trip.destination.zone
    const day = localDate(workout.start, zone)
    if (day < trip.from || day > trip.to) continue
    if (day === trip.from) return 'arrival'
    // Coming straight from another stop, the runner's clock is on that stop's time, not on home time.
    const previous = trips[index - 1]
    const before = previous && addDays(previous.to, 1) >= trip.from ? previous.destination.zone : homeZone
    return day <= addDays(trip.from, SHIFT_DAYS) && zoneGapHours(zone, before, trip.from) >= SHIFT_HOURS ? 'time-shift' : null
  }
  return null
}
