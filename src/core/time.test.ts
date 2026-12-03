import { describe, expect, it } from 'vitest'
import {
  MIN,
  addDays,
  ceilTo,
  dayRange,
  floorTo,
  formatHM,
  isWeekend,
  localDate,
  minutesOfDay,
  overlaps,
  parseHM,
  subtract,
  zonedToInstant,
} from './time'

const at = (iso: string) => Date.parse(iso)

describe('zonedToInstant', () => {
  it('converts a Seoul wall-clock time to the matching instant', () => {
    expect(zonedToInstant('2026-12-12', 15 * 60 + 30, 'Asia/Seoul')).toBe(at('2026-12-12T15:30:00+09:00'))
  })

  it('uses the daylight saving offset in Sydney in December', () => {
    expect(zonedToInstant('2026-12-12', 9 * 60, 'Australia/Sydney')).toBe(at('2026-12-12T09:00:00+11:00'))
  })

  it('uses the standard offset in Sydney in July', () => {
    expect(zonedToInstant('2026-07-12', 9 * 60, 'Australia/Sydney')).toBe(at('2026-07-12T09:00:00+10:00'))
  })
})

describe('local date and time of an instant', () => {
  it('reads the local date in the given zone', () => {
    const t = at('2026-12-11T20:30:00+09:00')
    expect(localDate(t, 'Asia/Seoul')).toBe('2026-12-11')
    expect(localDate(t, 'Australia/Sydney')).toBe('2026-12-11')
    expect(localDate(at('2026-12-11T23:30:00+09:00'), 'Australia/Sydney')).toBe('2026-12-12')
  })

  it('reads minutes after local midnight in the given zone', () => {
    const t = at('2026-12-12T19:00:00+09:00')
    expect(minutesOfDay(t, 'Asia/Seoul')).toBe(19 * 60)
    expect(minutesOfDay(t, 'Australia/Sydney')).toBe(21 * 60)
  })
})

describe('dayRange', () => {
  it('covers local midnight to the next local midnight', () => {
    const range = dayRange('2026-12-12', 'Australia/Sydney')
    expect(range.start).toBe(at('2026-12-11T13:00:00Z'))
    expect(range.end - range.start).toBe(24 * 60 * MIN)
  })
})

describe('calendar date helpers', () => {
  it('adds days across a month boundary', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
  })

  it('treats Saturday and Sunday as the weekend', () => {
    expect(isWeekend('2026-12-12')).toBe(true)
    expect(isWeekend('2026-12-13')).toBe(true)
    expect(isWeekend('2026-12-11')).toBe(false)
  })

  it('parses and formats clock times', () => {
    expect(parseHM('06:30')).toBe(390)
    expect(formatHM(390)).toBe('06:30')
  })
})

describe('grid alignment', () => {
  it('rounds an instant up and down to a 5-minute grid', () => {
    const t = at('2026-12-12T14:22:00+09:00')
    expect(ceilTo(t, 5)).toBe(at('2026-12-12T14:25:00+09:00'))
    expect(floorTo(t, 5)).toBe(at('2026-12-12T14:20:00+09:00'))
    expect(ceilTo(at('2026-12-12T14:20:00+09:00'), 5)).toBe(at('2026-12-12T14:20:00+09:00'))
  })
})

describe('intervals', () => {
  const iv = (a: number, b: number) => ({ start: a, end: b })

  it('does not count touching intervals as overlapping', () => {
    expect(overlaps(iv(0, 10), iv(10, 20))).toBe(false)
    expect(overlaps(iv(0, 11), iv(10, 20))).toBe(true)
  })

  it('subtracts cuts and keeps the remaining pieces in order', () => {
    expect(subtract([iv(0, 100)], [iv(20, 30), iv(50, 60)])).toEqual([iv(0, 20), iv(30, 50), iv(60, 100)])
  })

  it('removes an interval that a cut fully covers', () => {
    expect(subtract([iv(10, 20), iv(40, 50)], [iv(0, 25)])).toEqual([iv(40, 50)])
  })
})
