import { describe, expect, it } from 'vitest'
import { zonedToInstant } from '../core/time'
import type { Workout } from '../core/types'
import { travelCare, zoneGapHours } from './travelAdvice'

const run = (type: Workout['type'], day: string, zone: string): Workout => ({
  id: 'run', type, durationMin: 40, plannedType: type, plannedDurationMin: 40, homeDayId: day, usualStartMin: 420,
  dayId: day, start: zonedToInstant(day, 7 * 60, zone), status: 'planned',
})
const trip = (zone: string, from: string, to: string) => ({ from, to, destination: { zone } })

describe('travel care', () => {
  it('measures the clock difference between zones', () => {
    expect(zoneGapHours('Asia/Seoul', 'Asia/Tokyo', '2027-01-10')).toBe(0)
    expect(zoneGapHours('Asia/Seoul', 'Australia/Sydney', '2027-01-10')).toBe(2)
    expect(zoneGapHours('Asia/Seoul', 'Europe/Paris', '2027-01-10')).toBe(8)
  })

  it('eases a hard session on the day of arrival, whatever the time difference', () => {
    const tokyo = [trip('Asia/Tokyo', '2027-01-10', '2027-01-14')]
    expect(travelCare(run('tempo', '2027-01-10', 'Asia/Tokyo'), tokyo, 'Asia/Seoul')).toBe('arrival')
    expect(travelCare(run('tempo', '2027-01-11', 'Asia/Tokyo'), tokyo, 'Asia/Seoul')).toBeNull()
    expect(travelCare(run('easy', '2027-01-10', 'Asia/Tokyo'), tokyo, 'Asia/Seoul')).toBeNull()
    expect(travelCare(run('tempo', '2027-01-09', 'Asia/Tokyo'), tokyo, 'Asia/Seoul')).toBeNull()
  })

  it('waits two more days after a large time shift', () => {
    const paris = [trip('Europe/Paris', '2027-01-10', '2027-01-20')]
    expect(travelCare(run('intervals', '2027-01-12', 'Europe/Paris'), paris, 'Asia/Seoul')).toBe('time-shift')
    expect(travelCare(run('intervals', '2027-01-13', 'Europe/Paris'), paris, 'Asia/Seoul')).toBeNull()
  })

  it('compares a following stop with the stop before it', () => {
    const tour = [trip('Europe/Paris', '2027-01-10', '2027-01-14'), trip('Europe/Berlin', '2027-01-15', '2027-01-20')]
    expect(travelCare(run('long', '2027-01-15', 'Europe/Berlin'), tour, 'Asia/Seoul')).toBe('arrival')
    expect(travelCare(run('long', '2027-01-16', 'Europe/Berlin'), tour, 'Asia/Seoul')).toBeNull()
  })
})
