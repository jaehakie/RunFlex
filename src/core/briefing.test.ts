import { describe, expect, it } from 'vitest'
import { briefingOf } from './briefing'
import { initState, reduce, type Scenario } from './engine'
import { MON, SAT, SEOUL, SUN, THU, TUE, WED, WEEK, at, event, testProfile, workout } from './testkit'

const title = (s: string) => ({ en: s, ko: s })

function scenario(now: number): Scenario {
  return {
    id: 'test',
    title: title('test'),
    summary: title('test'),
    now,
    days: WEEK.map((id) => ({ id, zone: SEOUL })),
    profile: testProfile,
    events: [event('shift', SAT, '08:30', '13:30'), event('dinner', SAT, '17:30', '21:30')],
    workouts: [
      workout('tempo', 'tempo', TUE, '18:30', 45),
      workout('easy-wed', 'easy', WED, '18:30', 40),
      workout('intervals', 'intervals', THU, '18:30', 45),
      workout('long', 'long', SAT, '15:30', 100),
      workout('easy-sun', 'easy', SUN, '07:30', 40),
    ],
    tasks: [{ id: 'fueling', kind: 'fueling-rehearsal', workoutId: 'long', minDurationMin: 90 }],
    steps: [
      {
        id: 'meeting',
        title: title('Meeting'),
        ops: [{ op: 'add', event: event('meeting', SAT, '15:00', '17:00') }],
      },
    ],
  }
}

describe('briefingOf', () => {
  it('shows today’s run, the free time it fits in, and the tasks it carries', () => {
    const b = briefingOf(initState(scenario(at(SAT, '14:20'))))
    expect(b.status).toBe('run')
    expect(b.today).toMatchObject({
      workout: { id: 'long', durationMin: 100 },
      block: { start: at(SAT, '15:25'), end: at(SAT, '17:20') },
      window: { start: at(SAT, '14:20'), end: at(SAT, '17:30') },
      certainty: { level: 'confirmed' },
      tasks: [{ id: 'fueling' }],
    })
    expect(b.today!.steps.reduce((sum, s) => sum + s.minutes, 0)).toBe(100)
  })

  it('flags today’s run when a calendar change now overlaps it', () => {
    const b = briefingOf(reduce(initState(scenario(at(SAT, '14:20'))), { type: 'play-step' }))
    expect(b.status).toBe('conflict')
    expect(b.today?.conflict).toEqual({ workoutId: 'long', eventId: 'meeting' })
  })

  it('shows a rest day with the next planned run', () => {
    const b = briefingOf(initState(scenario(at(MON, '07:00'))))
    expect(b.status).toBe('rest')
    expect(b.today).toBeNull()
    expect(b.next?.id).toBe('tempo')
  })

  it('marks today as done once today’s run is completed', () => {
    const b = briefingOf(initState(scenario(at(TUE, '20:00'))))
    expect(b.status).toBe('done')
    expect(b.next?.id).toBe('easy-wed')
  })

  it('counts days to the race and minutes done this week', () => {
    const b = briefingOf(initState(scenario(at(SAT, '14:20'))))
    expect(b.daysToRace).toBe(71)
    expect(b.week).toEqual({ doneMin: 130, totalMin: 270, doneCount: 3, totalCount: 5 })
  })

  it('reports race preparation task status', () => {
    const b = briefingOf(initState(scenario(at(SAT, '14:20'))))
    expect(b.tasks).toMatchObject([{ task: { id: 'fueling' }, status: 'scheduled', workout: { id: 'long' } }])
  })

  it('chooses workouts by the destination date across midnight without altering the buffered slot', () => {
    const s = initState(scenario(at(SAT, '09:00')))
    const local = briefingOf(s, undefined, 'America/Los_Angeles')
    expect(local.day).toEqual({ id: '2026-12-11', zone: 'America/Los_Angeles' })
    expect(local.today?.workout.id).toBe('long')
    expect(local.next?.id).toBe('easy-sun')
    expect(local.today?.block).toEqual(briefingOf(s).today?.block)
  })

  it('previews a local time adjustment without changing the current workout, history or tasks', () => {
    const s = initState(scenario(at(WED, '13:00')))
    const after = reduce(s, { type: 'travel-reschedule', workoutId: 'easy-wed', zone: 'America/New_York' })
    expect(after.plan).toBe(s.plan)
    expect(after.tasks).toBe(s.tasks)
    expect(after.history).toBe(s.history)
    expect(after.pending?.changes).toMatchObject([{ workoutId: 'easy-wed', kind: 'move', after: { dayId: WED, durationMin: 40 } }])
    expect(after.pending?.violations).toEqual([])
    const refreshed = reduce(after, { type: 'sync-calendar', now: s.now + 30_000 })
    expect(refreshed.pending?.id).toBe(after.pending?.id)
    const answered = refreshed.pending!.questions.reduce((state, q) => reduce(state, { type: 'answer', questionId: q.id, free: true }), refreshed)
    expect(reduce(answered, { type: 'apply' }).plan.version).toBe(s.plan.version + 1)
  })
})
