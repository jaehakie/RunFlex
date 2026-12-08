import { describe, expect, it } from 'vitest'
import { findConflicts, planChanges, type Draft } from './planner'
import { validatePlan } from './rules'
import { taskStatus } from './tasks'
import { FRI, MON, SAT, SUN, THU, TUE, WED, at, event, makeCtx, workout } from './testkit'
import { overlaps } from './time'
import type { PlanContext, PrepTask, Workout } from './types'
import { workoutBlock } from './workouts'

const week = (): Workout[] => [
  workout('tempo', 'tempo', TUE, '18:30', 45),
  workout('easy-wed', 'easy', WED, '18:30', 40),
  workout('intervals', 'intervals', THU, '18:30', 45),
  workout('long', 'long', SAT, '15:30', 100),
  workout('easy-sun', 'easy', SUN, '07:30', 40),
]

const tasks: PrepTask[] = [
  { id: 'fueling', kind: 'fueling-rehearsal', workoutId: 'long', minDurationMin: 90 },
  { id: 'late-check', kind: 'late-run-check', workoutId: 'long', minDurationMin: 75 },
]

const complete = (plan: Workout[], ...ids: string[]) =>
  plan.map((w) => (ids.includes(w.id) ? { ...w, status: 'completed' as const } : w))
const without = (plan: Workout[], ...ids: string[]) => plan.filter((w) => !ids.includes(w.id))
const get = (draft: Draft, id: string) => draft.workouts.find((w) => w.id === id)!
const allDay = (id: string, date: string) => event(id, date, '06:00', '21:30')

/** Plans and checks what must hold for every draft: rules pass and no run touches a busy event. */
function plan(ctx: PlanContext, base: Workout[]): Draft {
  const draft = planChanges(ctx, base, tasks)
  if (!draft) throw new Error('expected a draft')
  expect(validatePlan(ctx, draft.workouts, base, 'engine')).toEqual([])
  for (const w of draft.workouts) {
    if (w.status !== 'planned' || w.start === null || w.start < ctx.now) continue
    const block = workoutBlock(w, ctx.settings)!
    for (const e of ctx.events) {
      if (e.status === 'busy') expect(overlaps(e, block), `${w.id} overlaps ${e.id}`).toBe(false)
    }
  }
  return draft
}

describe('findConflicts', () => {
  it('reports a planned run that a busy event now overlaps', () => {
    const ctx = makeCtx({ events: [event('exam', WED, '18:00', '20:00')] })
    expect(findConflicts(ctx, week())).toEqual([{ workoutId: 'easy-wed', eventId: 'exam' }])
  })

  it('ignores runs that already started and tentative events', () => {
    const ctx = makeCtx({
      now: at(THU, '06:00'),
      events: [event('exam', WED, '18:00', '20:00'), event('trip', SAT, '08:30', '18:00', 'tentative')],
    })
    expect(findConflicts(ctx, week())).toEqual([])
  })
})

describe('planChanges', () => {
  it('returns nothing when the calendar leaves the plan valid', () => {
    const ctx = makeCtx({ events: [event('lunch', WED, '12:00', '13:00')] })
    expect(planChanges(ctx, week(), tasks)).toBeNull()
  })

  describe('easy runs', () => {
    it('moves to confirmed time on the same day at full length', () => {
      const ctx = makeCtx({ events: [event('exam', WED, '18:00', '20:30')] })
      const draft = plan(ctx, week())
      expect(get(draft, 'easy-wed')).toMatchObject({ dayId: WED, start: at(WED, '07:10'), durationMin: 40 })
      expect(draft.reasons['easy-wed']).toEqual({ code: 'conflict', eventId: 'exam' })
      expect(draft.questions).toEqual([])
    })

    it('shortens into confirmed time before asking about unconfirmed time', () => {
      const ctx = makeCtx({ events: [event('exam', WED, '18:00', '20:30'), event('lab', WED, '07:15', '09:00')] })
      const draft = plan(ctx, week())
      expect(get(draft, 'easy-wed')).toMatchObject({ dayId: WED, start: at(WED, '06:35'), durationMin: 30 })
      expect(draft.questions).toEqual([])
    })

    it('asks about free time outside the preferred windows when no confirmed time is long enough', () => {
      const ctx = makeCtx({ events: [event('exam', WED, '18:00', '20:30'), event('lab', WED, '06:30', '08:00')] })
      const draft = plan(ctx, week())
      const moved = get(draft, 'easy-wed')
      expect(moved).toMatchObject({ dayId: WED, start: at(WED, '17:10'), durationMin: 40 })
      expect(draft.questions).toEqual([
        {
          id: `range:easy-wed:${at(WED, '17:05')}:${at(WED, '18:00')}`,
          kind: 'outside-preferred',
          workoutId: 'easy-wed',
          dayId: WED,
          block: { start: at(WED, '17:05'), end: at(WED, '18:00') },
        },
      ])
    })

    it('drops the run when the day has no room, without pushing it onto a rest day', () => {
      const ctx = makeCtx({ events: [allDay('field-trip', WED)] })
      const draft = plan(ctx, week())
      expect(get(draft, 'easy-wed')).toMatchObject({ status: 'dropped', start: null, dayId: null })
      expect(draft.workouts.filter((w) => w.dayId === MON || w.dayId === FRI)).toEqual([])
    })
  })

  describe('hard sessions', () => {
    it('moves to confirmed time on the same day when there is room', () => {
      const ctx = makeCtx({ events: [event('study', THU, '18:00', '21:00')] })
      const draft = plan(ctx, week())
      expect(get(draft, 'intervals')).toMatchObject({ type: 'intervals', dayId: THU, start: at(THU, '07:05'), durationMin: 45 })
    })

    it('moves to a free day before taking the day of an easy run', () => {
      const base = without(week(), 'tempo')
      const ctx = makeCtx({ events: [allDay('field-trip', THU)] })
      const draft = plan(ctx, base)
      expect(get(draft, 'intervals')).toMatchObject({ dayId: TUE, start: at(TUE, '18:30'), durationMin: 45 })
      expect(get(draft, 'easy-wed')).toEqual(base.find((w) => w.id === 'easy-wed'))
    })

    it('never lands next to another hard session', () => {
      // Friday is free, but it sits between Thursday intervals and nothing: the long run may
      // not go there. Sunday works after swapping with the easy run.
      const ctx = makeCtx({ now: at(FRI, '06:00'), events: [allDay('club-day', SAT)] })
      const base = complete(week(), 'tempo', 'easy-wed', 'intervals')
      const draft = plan(ctx, base)
      expect(get(draft, 'long').dayId).toBe(SUN)
    })

    it('becomes an easy run in the time left when it cannot move', () => {
      const ctx = makeCtx({
        now: at(TUE, '08:00'),
        events: [event('workshop', TUE, '08:00', '18:00'), event('team-dinner', TUE, '18:40', '21:30')],
      })
      const draft = plan(ctx, week())
      expect(get(draft, 'tempo')).toMatchObject({
        type: 'easy',
        plannedType: 'tempo',
        dayId: TUE,
        start: at(TUE, '18:05'),
        durationMin: 25,
      })
    })

    it('is dropped when it can neither move nor shrink into an easy run', () => {
      const ctx = makeCtx({ now: at(TUE, '08:00'), events: [allDay('workshop', TUE)] })
      const draft = plan(ctx, week())
      expect(get(draft, 'tempo')).toMatchObject({ status: 'dropped', start: null, dayId: null })
    })
  })

  describe('the earlier-meeting example', () => {
    const events = [
      event('shift', SAT, '08:30', '13:30'),
      event('meeting', SAT, '15:00', '17:00'),
      event('dinner', SAT, '17:30', '21:30'),
      event('trip', SUN, '08:30', '18:00', 'tentative'),
      event('call', SUN, '18:00', '21:30'),
    ]
    const base = complete(week(), 'tempo', 'easy-wed', 'intervals')
    const ctx = (answers: PlanContext['answers'] = { events: {}, ranges: [] }) =>
      makeCtx({ now: at(SAT, '14:20'), events, answers })

    it('puts a 25-minute easy run in the 40 minutes left today', () => {
      const draft = plan(ctx(), base)
      expect(get(draft, 'easy-sun')).toMatchObject({ type: 'easy', dayId: SAT, start: at(SAT, '14:25'), durationMin: 25 })
      expect(draft.reasons['easy-sun']).toEqual({ code: 'swap', withWorkoutId: 'long' })
    })

    it('moves the long run to Sunday at full length and keeps its tasks scheduled', () => {
      const draft = plan(ctx(), base)
      expect(get(draft, 'long')).toMatchObject({ type: 'long', dayId: SUN, start: at(SUN, '15:30'), durationMin: 100 })
      expect(draft.reasons.long).toEqual({ code: 'conflict', eventId: 'meeting' })
      expect(tasks.map((t) => taskStatus(t, draft.workouts))).toEqual(['scheduled', 'scheduled'])
    })

    it('asks about the tentative event that covers Sunday', () => {
      const draft = plan(ctx(), base)
      expect(draft.questions).toEqual([
        {
          id: 'event:trip',
          kind: 'tentative-event',
          eventId: 'trip',
          workoutId: 'long',
          dayId: SUN,
          block: { start: at(SUN, '15:25'), end: at(SUN, '17:20') },
        },
      ])
    })

    it('stops asking once the runner says the time is free', () => {
      const draft = plan(ctx({ events: { trip: 'free' }, ranges: [] }), base)
      expect(get(draft, 'long')).toMatchObject({ dayId: SUN, start: at(SUN, '15:30'), durationMin: 100 })
      expect(draft.questions).toEqual([])
    })

    it('looks for another Sunday slot when the runner says the event is on', () => {
      const draft = plan(ctx({ events: { trip: 'busy' }, ranges: [] }), base)
      const long = get(draft, 'long')
      expect(long).toMatchObject({ dayId: SUN, start: at(SUN, '06:40'), durationMin: 100 })
      expect(draft.questions).toMatchObject([{ kind: 'outside-preferred', workoutId: 'long' }])
    })

    it('leaves completed workouts untouched', () => {
      const draft = plan(ctx(), base)
      for (const id of ['tempo', 'easy-wed', 'intervals']) {
        expect(get(draft, id)).toEqual(base.find((w) => w.id === id))
      }
    })
  })

  describe('long run with no full slot', () => {
    const base = complete(week(), 'tempo', 'easy-wed', 'intervals')

    it('shortens the long run and reopens only the tasks that need more time', () => {
      const ctx = makeCtx({
        now: at(SAT, '08:00'),
        events: [event('shift', SAT, '08:00', '14:00'), event('wedding', SAT, '15:35', '21:30'), allDay('family', SUN)],
      })
      const draft = plan(ctx, base)
      expect(get(draft, 'long')).toMatchObject({ type: 'long', dayId: SAT, start: at(SAT, '14:05'), durationMin: 80 })
      expect(tasks.map((t) => taskStatus(t, draft.workouts))).toEqual(['open', 'scheduled'])
    })

    it('drops the long run and leaves its tasks open when the weekend is gone', () => {
      const ctx = makeCtx({ now: at(FRI, '18:00'), events: [allDay('trip-sat', SAT), allDay('trip-sun', SUN)] })
      const draft = plan(ctx, base)
      expect(get(draft, 'long')).toMatchObject({ status: 'dropped', start: null, dayId: null })
      expect(tasks.map((t) => taskStatus(t, draft.workouts))).toEqual(['open', 'open'])
    })
  })

  describe('today', () => {
    it('adds a short easy run when the hard session moves away and time is left', () => {
      const base = without(complete(week(), 'tempo', 'easy-wed', 'intervals'), 'easy-sun')
      const ctx = makeCtx({
        now: at(SAT, '14:20'),
        events: [event('meeting', SAT, '15:00', '17:00'), event('dinner', SAT, '17:30', '21:30')],
      })
      const draft = plan(ctx, base)
      expect(get(draft, 'long')).toMatchObject({ dayId: SUN, durationMin: 100 })
      expect(get(draft, `filler-${SAT}`)).toMatchObject({ type: 'easy', dayId: SAT, start: at(SAT, '14:25'), durationMin: 25 })
      expect(draft.reasons[`filler-${SAT}`]).toEqual({ code: 'filler', withWorkoutId: 'long' })
    })
  })

  describe('open tasks', () => {
    const dropped = (plan: Workout[]) =>
      plan.map((w) => (w.id === 'long' ? { ...w, status: 'dropped' as const, start: null, dayId: null } : w))
    const base = dropped(complete(week(), 'tempo', 'easy-wed', 'intervals'))

    it('brings the long run back when time opens up', () => {
      const ctx = makeCtx({ now: at(SAT, '18:00'), events: [event('brunch', SUN, '09:00', '13:00')] })
      const draft = plan(ctx, base)
      expect(get(draft, 'long')).toMatchObject({ status: 'planned', dayId: SUN, start: at(SUN, '15:30'), durationMin: 100 })
      expect(draft.reasons.long).toEqual({ code: 'opportunity' })
      expect(tasks.map((t) => taskStatus(t, draft.workouts))).toEqual(['scheduled', 'scheduled'])
    })

    it('stays quiet while there is still no room', () => {
      const ctx = makeCtx({
        now: at(SAT, '18:00'),
        events: [event('dinner', SAT, '18:00', '21:30'), allDay('trip-sun', SUN)],
      })
      expect(planChanges(ctx, without(base, 'easy-sun'), tasks)).toBeNull()
    })
  })
})
