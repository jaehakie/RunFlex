import { describe, expect, it } from 'vitest'
import { classifyBlock, findPlacements, freeIntervals, maxDurationOn, todayIndex } from './slots'
import { FRI, MON, SAT, SEOUL, SUN, SYDNEY, WED, WEEK, at, event, makeCtx, workout } from './testkit'

const day = (id: string, zone = SEOUL) => ({ id, zone })
const iv = (date: string, from: string, to: string, zone = SEOUL) => ({ start: at(date, from, zone), end: at(date, to, zone) })

describe('todayIndex', () => {
  it('finds the plan day that matches the local date of now', () => {
    expect(todayIndex(makeCtx({ now: at(SAT, '14:20') }))).toBe(5)
  })

  it('uses the zone of each day while travelling', () => {
    const days = WEEK.map((id) => ({ id, zone: id >= SAT ? SYDNEY : SEOUL }))
    expect(todayIndex(makeCtx({ days, now: at(FRI, '21:00') }))).toBe(4)
    expect(todayIndex(makeCtx({ days, now: at(SAT, '08:00', SYDNEY) }))).toBe(5)
  })
})

describe('freeIntervals', () => {
  const saturdayEvents = [
    event('shift', SAT, '08:30', '13:30'),
    event('meeting', SAT, '15:00', '17:00'),
    event('dinner', SAT, '17:30', '21:00'),
  ]

  it('returns the gaps between busy events from now until the end of the day window', () => {
    const ctx = makeCtx({ now: at(SAT, '14:20'), events: saturdayEvents })
    expect(freeIntervals(ctx, day(SAT), [])).toEqual([
      iv(SAT, '14:20', '15:00'),
      iv(SAT, '17:00', '17:30'),
      iv(SAT, '21:00', '21:30'),
    ])
  })

  it('starts at the day window when now is earlier', () => {
    const ctx = makeCtx({ now: at(MON, '06:00'), events: saturdayEvents })
    expect(freeIntervals(ctx, day(SAT), [])[0]).toEqual(iv(SAT, '06:00', '08:30'))
  })

  it('keeps time under a tentative event free until the runner rules it out', () => {
    const events = [event('trip', SUN, '08:30', '18:00', 'tentative')]
    const open = makeCtx({ events })
    expect(freeIntervals(open, day(SUN), [])).toEqual([iv(SUN, '06:00', '21:30')])

    const ruledOut = makeCtx({ events, answers: { events: { trip: 'busy' }, ranges: [] } })
    expect(freeIntervals(ruledOut, day(SUN), [])).toEqual([iv(SUN, '06:00', '08:30'), iv(SUN, '18:00', '21:30')])
  })

  it('removes time the runner said is not free', () => {
    const ctx = makeCtx({ answers: { events: {}, ranges: [{ interval: iv(SUN, '12:00', '14:00'), free: false }] } })
    expect(freeIntervals(ctx, day(SUN), [])).toEqual([iv(SUN, '06:00', '12:00'), iv(SUN, '14:00', '21:30')])
  })

  it('removes the block of another workout on that day, including its buffer', () => {
    const easy = workout('easy', 'easy', SUN, '07:30', 40)
    const ctx = makeCtx()
    expect(freeIntervals(ctx, day(SUN), [easy])).toEqual([iv(SUN, '06:00', '07:25'), iv(SUN, '08:20', '21:30')])
    expect(freeIntervals(ctx, day(SUN), [easy], ['easy'])).toEqual([iv(SUN, '06:00', '21:30')])
  })

  it('places an event set in Seoul time at the local time of a day spent in Sydney', () => {
    const events = [event('online-meeting', SUN, '15:00', '17:00')]
    const ctx = makeCtx({ events })
    expect(freeIntervals(ctx, day(SUN, SYDNEY), [])).toEqual([
      iv(SUN, '06:00', '17:00', SYDNEY),
      iv(SUN, '19:00', '21:30', SYDNEY),
    ])
  })
})

describe('classifyBlock', () => {
  it('confirms a block inside a preferred training window', () => {
    expect(classifyBlock(makeCtx(), day(SAT), iv(SAT, '14:20', '15:00'))).toEqual({ level: 'confirmed' })
  })

  it('marks a block outside the preferred windows as a candidate', () => {
    expect(classifyBlock(makeCtx(), day(SAT), iv(SAT, '11:30', '12:30'))).toEqual({
      level: 'candidate',
      why: 'outside-preferred',
    })
  })

  it('uses weekday windows on weekdays', () => {
    expect(classifyBlock(makeCtx(), day(WED), iv(WED, '18:00', '19:00')).level).toBe('confirmed')
    expect(classifyBlock(makeCtx(), day(WED), iv(WED, '14:00', '15:00')).level).toBe('candidate')
  })

  it('marks a block under a tentative event as a candidate and names the event', () => {
    const ctx = makeCtx({ events: [event('trip', SUN, '08:30', '18:00', 'tentative')] })
    expect(classifyBlock(ctx, day(SUN), iv(SUN, '15:25', '17:20'))).toEqual({
      level: 'candidate',
      why: 'tentative-event',
      eventId: 'trip',
    })
  })

  it('confirms the block once the runner says the tentative event is not happening', () => {
    const ctx = makeCtx({
      events: [event('trip', SUN, '08:30', '18:00', 'tentative')],
      answers: { events: { trip: 'free' }, ranges: [] },
    })
    expect(classifyBlock(ctx, day(SUN), iv(SUN, '15:25', '17:20'))).toEqual({ level: 'confirmed' })
  })

  it('confirms time outside the preferred windows that the runner approved', () => {
    const ctx = makeCtx({ answers: { events: {}, ranges: [{ interval: iv(SAT, '11:30', '12:30'), free: true }] } })
    expect(classifyBlock(ctx, day(SAT), iv(SAT, '11:30', '12:30'))).toEqual({ level: 'confirmed' })
  })
})

describe('findPlacements', () => {
  const tight = makeCtx({
    now: at(SAT, '14:20'),
    events: [event('shift', SAT, '08:30', '13:30'), event('meeting', SAT, '15:00', '17:00'), event('dinner', SAT, '17:30', '21:30')],
  })

  it('fits a 25-minute run with a 15-minute buffer into a 40-minute window', () => {
    const placements = findPlacements(tight, day(SAT), [], 25)
    expect(placements).toHaveLength(1)
    expect(placements[0]).toMatchObject({
      dayId: SAT,
      start: at(SAT, '14:25'),
      block: iv(SAT, '14:20', '15:00'),
      certainty: { level: 'confirmed' },
    })
  })

  it('finds nothing when the run and buffer are longer than every window', () => {
    expect(findPlacements(tight, day(SAT), [], 30)).toEqual([])
  })

  it('starts on the 5-minute grid when now is between grid points', () => {
    const ctx = makeCtx({ now: at(SAT, '14:02'), events: [event('meeting', SAT, '15:00', '17:00')] })
    const first = findPlacements(ctx, day(SAT), [], 20)[0]
    expect(first?.block.start).toBe(at(SAT, '14:05'))
  })

  it('ranks a confirmed placement ahead of a closer candidate', () => {
    const ctx = makeCtx({ now: at(WED, '06:00'), events: [event('exam', WED, '18:00', '20:30')] })
    const best = findPlacements(ctx, day(WED), [], 40, { targetMin: 18 * 60 + 30 })[0]
    expect(best?.certainty.level).toBe('confirmed')
    // The latest run that still ends, with cleanup, inside the 06:30-08:00 morning window.
    expect(best?.start).toBe(at(WED, '07:10'))
  })

  it('keeps the usual time of day when that time is free', () => {
    const ctx = makeCtx({ now: at(WED, '06:00') })
    const best = findPlacements(ctx, day(WED), [], 40, { targetMin: 18 * 60 + 30 })[0]
    expect(best?.start).toBe(at(WED, '18:30'))
  })
})

describe('maxDurationOn', () => {
  it('returns the longest run that fits with its buffer', () => {
    const ctx = makeCtx({
      now: at(SAT, '14:20'),
      events: [event('meeting', SAT, '15:00', '17:00'), event('dinner', SAT, '17:30', '21:30')],
    })
    expect(maxDurationOn(ctx, day(SAT), [], { cap: 40 })).toBe(25)
  })

  it('returns zero when not even five minutes fit', () => {
    const ctx = makeCtx({ now: at(SAT, '14:50'), events: [event('meeting', SAT, '15:00', '21:30')] })
    expect(maxDurationOn(ctx, day(SAT), [], { cap: 40 })).toBe(0)
  })

  it('can be limited to confirmed time', () => {
    const ctx = makeCtx({ now: at(WED, '08:00'), events: [event('exam', WED, '17:30', '21:30')] })
    expect(maxDurationOn(ctx, day(WED), [], { cap: 40 })).toBe(40)
    expect(maxDurationOn(ctx, day(WED), [], { cap: 40, confirmedOnly: true })).toBe(0)
  })
})
