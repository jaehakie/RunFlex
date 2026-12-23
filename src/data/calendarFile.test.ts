import { describe, expect, it } from 'vitest'
import { previewCalendarFile } from './calendarFile'

const wrap = (events: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//RunFlex//Test//EN\r\n${events.trim().replaceAll('\n', '\r\n')}\r\nEND:VCALENDAR`
const previewAt = Date.parse('2026-09-28T00:00:00+10:00')

describe('calendar file preview', () => {
  it('expands local weeks across DST and observes EXDATE and canceled/moved overrides', async () => {
    const preview = await previewCalendarFile(wrap(`
BEGIN:VEVENT
UID:weekly@example.org
SUMMARY:Weekly rehearsal\, part 1
DTSTART;TZID=Australia/Sydney:20261004T090000
DTEND;TZID=Australia/Sydney:20261004T100000
RRULE:FREQ=WEEKLY;COUNT=5
EXDATE;TZID=Australia/Sydney:20261011T090000
END:VEVENT
BEGIN:VEVENT
UID:weekly@example.org
RECURRENCE-ID;TZID=Australia/Sydney:20261018T090000
DTSTART;TZID=Australia/Sydney:20261019T120000
DTEND;TZID=Australia/Sydney:20261019T133000
SUMMARY:Sensitive appointment
STATUS:TENTATIVE
END:VEVENT
BEGIN:VEVENT
UID:weekly@example.org
RECURRENCE-ID;TZID=Australia/Sydney:20261025T090000
STATUS:CANCELLED
END:VEVENT
    `), previewAt, 'Asia/Seoul')
    expect(preview.skipped).toBe(0)
    expect(preview.entries.map(({ event }) => [new Date(event.start).toISOString(), event.end - event.start, event.status])).toEqual([
      ['2026-10-03T22:00:00.000Z', 3_600_000, 'busy'],
      ['2026-10-19T01:00:00.000Z', 5_400_000, 'tentative'],
      ['2026-10-31T22:00:00.000Z', 3_600_000, 'busy'],
    ])
    expect(preview.entries[1]?.summary).toBe('Sensitive appointment')
    expect(JSON.stringify(preview.entries[1]?.event)).not.toMatch(/Sensitive appointment|weekly@example/)
  })

  it('keeps exclusive all-day ends and stable repeated-import IDs', async () => {
    const file = wrap(`
BEGIN:VEVENT
UID:allday
SUMMARY:Launch
DTSTART;VALUE=DATE:20261004
DTEND;VALUE=DATE:20261005
END:VEVENT
BEGIN:VEVENT
UID:free
DTSTART:20261004T140000Z
DURATION:PT1H
TRANSP:TRANSPARENT
END:VEVENT
    `)
    const first = await previewCalendarFile(file, previewAt, 'Australia/Sydney')
    expect(first.entries).toHaveLength(1)
    const row = first.entries[0]!
    expect(row.allDay).toBe(true)
    expect(row.event.end - row.event.start).toBe(23 * 3_600_000)
    expect((await previewCalendarFile(file, previewAt, 'Australia/Sydney')).entries[0]?.event.id).toBe(row.event.id)
  })

  it('rejects invalid files and lists unresolved timezones without guessing', async () => {
    await expect(previewCalendarFile('not an ics file', previewAt, 'Asia/Seoul')).rejects.toThrow()
    const result = await previewCalendarFile(wrap(`
BEGIN:VEVENT
UID:unknown
DTSTART;TZID=MadeUp/Impossible:20261004T160000
DURATION:PT1H
END:VEVENT
    `), previewAt, 'Asia/Seoul')
    expect(result).toMatchObject({ skipped: 1, entries: [] })
  })

  it('includes DTSTART for additional dates and respects a duration on a period RDATE', async () => {
    const result = await previewCalendarFile(wrap(`
BEGIN:VEVENT
UID:rdate
DTSTART:20261001T100000Z
DTEND:20261001T110000Z
RDATE;VALUE=PERIOD:20261002T110000Z/PT2H
END:VEVENT
    `), previewAt, 'Asia/Seoul')
    expect(result.entries.map(({ event }) => event.end - event.start)).toEqual([3_600_000, 7_200_000])
  })
})
