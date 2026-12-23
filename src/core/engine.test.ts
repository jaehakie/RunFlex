import { describe, expect, it } from 'vitest'
import { initState, reduce, type Action, type AppState, type Scenario } from './engine'
import { taskStatus } from './tasks'
import { MON, SAT, SEOUL, SUN, THU, TUE, WED, WEEK, at, event, testProfile, workout } from './testkit'
import type { CalendarEvent } from './types'

const title = (s: string) => ({ en: s, ko: s })

/** Saturday 14:20. The long run is at 15:30; the capstone meeting is still on Sunday. */
function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 'test',
    title: title('test'),
    summary: title('test'),
    now: at(SAT, '14:20'),
    days: WEEK.map((id) => ({ id, zone: SEOUL })),
    profile: testProfile,
    events: [
      event('shift', SAT, '08:30', '13:30'),
      event('dinner', SAT, '17:30', '21:30'),
      event('meeting', SUN, '16:00', '18:00'),
      event('trip', SUN, '08:30', '18:00', 'tentative'),
      event('call', SUN, '18:00', '21:30'),
    ],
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
        id: 'meeting-earlier',
        title: title('Meeting moved to Saturday'),
        ops: [{ op: 'move', id: 'meeting', start: at(SAT, '15:00'), end: at(SAT, '17:00') }],
      },
      {
        id: 'lunch-added',
        title: title('Lunch added on Sunday'),
        ops: [{ op: 'add', event: event('lunch', SUN, '12:00', '13:00', 'tentative') }],
      },
      {
        id: 'meeting-back',
        title: title('Meeting moved back to Sunday'),
        ops: [{ op: 'move', id: 'meeting', start: at(SUN, '16:00'), end: at(SUN, '18:00') }],
      },
    ],
    ...over,
  }
}

const run = (state: AppState, ...actions: Action[]) => actions.reduce(reduce, state)
const play: Action = { type: 'play-step' }
const planned = (s: AppState, id: string) => s.plan.workouts.find((w) => w.id === id)!
const proposed = (s: AppState, id: string) => s.pending!.workouts.find((w) => w.id === id)!

describe('initState', () => {
  it('marks runs that already happened as completed and starts with no proposal', () => {
    const s = initState(scenario())
    expect(s.plan.workouts.map((w) => w.status)).toEqual(['completed', 'completed', 'completed', 'planned', 'planned'])
    expect(s.pending).toBeNull()
    expect(s.plan.version).toBe(0)
  })
})

describe('a calendar change that breaks the plan', () => {
  const s = run(initState(scenario()), play)

  it('creates a proposal and leaves the accepted plan alone', () => {
    expect(s.notice).toBe('new-proposal')
    expect(s.plan.version).toBe(0)
    expect(planned(s, 'long')).toMatchObject({ dayId: SAT, start: at(SAT, '15:30') })
    expect(proposed(s, 'long')).toMatchObject({ dayId: SUN, start: at(SUN, '15:30') })
  })

  it('describes each change with its kind and reason', () => {
    expect(s.pending!.changes.map((c) => [c.workoutId, c.kind, c.reason.code])).toEqual([
      ['easy-sun', 'move-resize', 'swap'],
      ['long', 'move', 'conflict'],
    ])
    expect(s.pending!.changes[0]).toMatchObject({ before: { durationMin: 40 }, after: { durationMin: 25 } })
  })

  it('will not apply while a question is unanswered', () => {
    expect(s.pending!.questions).toHaveLength(1)
    const after = reduce(s, { type: 'apply' })
    expect(after.plan.version).toBe(0)
    expect(after.pending).not.toBeNull()
  })
})

describe('answering the question', () => {
  const asked = run(initState(scenario()), play)

  it('clears the question when the time is free, and the plan updates once on apply', () => {
    const answered = reduce(asked, { type: 'answer', questionId: 'event:trip', free: true })
    expect(answered.pending!.questions).toEqual([])

    const applied = reduce(answered, { type: 'apply' })
    expect(applied.plan.version).toBe(1)
    expect(applied.pending).toBeNull()
    expect(applied.notice).toBe('applied')
    expect(planned(applied, 'long')).toMatchObject({ dayId: SUN, start: at(SUN, '15:30'), durationMin: 100 })
    expect(planned(applied, 'easy-sun')).toMatchObject({ dayId: SAT, start: at(SAT, '14:25'), durationMin: 25 })

    const again = reduce(applied, { type: 'apply' })
    expect(again.plan).toEqual(applied.plan)
  })

  it('keeps completed workouts exactly as they were after applying', () => {
    const before = initState(scenario())
    const applied = run(asked, { type: 'answer', questionId: 'event:trip', free: true }, { type: 'apply' })
    for (const id of ['tempo', 'easy-wed', 'intervals']) expect(planned(applied, id)).toEqual(planned(before, id))
  })

  it('replaces the proposal when the time is not free', () => {
    const answered = reduce(asked, { type: 'answer', questionId: 'event:trip', free: false })
    expect(answered.pending!.id).not.toBe(asked.pending!.id)
    expect(proposed(answered, 'long')).toMatchObject({ dayId: SUN, start: at(SUN, '06:40') })
    expect(answered.pending!.questions).toMatchObject([{ kind: 'outside-preferred' }])
  })
})

describe('dismissing', () => {
  const dismissed = run(initState(scenario()), play, { type: 'dismiss' })

  it('keeps the accepted plan and remembers the conflict', () => {
    expect(dismissed.pending).toBeNull()
    expect(dismissed.notice).toBe('dismissed')
    expect(dismissed.plan.version).toBe(0)
    expect(dismissed.conflicts).toEqual([{ workoutId: 'long', eventId: 'meeting' }])
  })

  it('does not raise the same proposal again after an unrelated change', () => {
    const next = reduce(dismissed, play)
    expect(next.pending).toBeNull()
    expect(next.notice).toBe('still-dismissed')
  })

  it('brings the proposal back when the runner asks to review', () => {
    const reviewed = reduce(dismissed, { type: 'review' })
    expect(proposed(reviewed, 'long').dayId).toBe(SUN)
  })
})

describe('later calendar changes', () => {
  it('says the plan still works when a change does not touch it', () => {
    const steps = scenario().steps.slice(1, 2)
    const s = run(initState(scenario({ steps })), play)
    expect(s.pending).toBeNull()
    expect(s.notice).toBe('plan-still-valid')
  })

  it('keeps the pending proposal when a new change does not alter it', () => {
    const first = run(initState(scenario()), play)
    const second = reduce(first, play)
    expect(second.pending!.id).toBe(first.pending!.id)
    expect(second.notice).toBe('proposal-unchanged')
  })

  it('replaces a pending proposal that a new change made outdated', () => {
    const blockSunday = {
      id: 'sunday-gone',
      title: title('Sunday trip confirmed'),
      ops: [{ op: 'set-status' as const, id: 'trip', status: 'busy' as const }],
    }
    const s0 = initState(scenario({ steps: [scenario().steps[0]!, blockSunday] }))
    const first = reduce(s0, play)
    const second = reduce(first, play)
    expect(second.notice).toBe('proposal-replaced')
    expect(second.pending!.id).not.toBe(first.pending!.id)
    expect(proposed(second, 'long')).toMatchObject({ dayId: SUN, start: at(SUN, '06:40') })
    expect(second.plan.version).toBe(0)
  })

  it('withdraws the proposal when the conflict goes away', () => {
    const s = run(initState(scenario()), play, play, play)
    expect(s.pending).toBeNull()
    expect(s.notice).toBe('proposal-withdrawn')
    expect(s.plan.version).toBe(0)
  })

  it('forgets an answer about a tentative event once that event changes', () => {
    const changeTrip = {
      id: 'trip-shorter',
      title: title('Trip shortened'),
      ops: [{ op: 'move' as const, id: 'trip', start: at(SUN, '08:30'), end: at(SUN, '16:00') }],
    }
    const s0 = initState(scenario({ steps: [scenario().steps[0]!, changeTrip] }))
    const answered = run(s0, play, { type: 'answer', questionId: 'event:trip', free: true })
    expect(answered.answers.events).toEqual({ trip: 'free' })
    expect(reduce(answered, play).answers.events).toEqual({})
  })
})

describe('editing a proposal', () => {
  const answered = run(initState(scenario()), play, { type: 'answer', questionId: 'event:trip', free: true })

  it('applies the runner’s time and length when they are valid', () => {
    const edited = reduce(answered, { type: 'edit', workoutId: 'long', startMin: 14 * 60 + 30, durationMin: 90 })
    expect(edited.pending!.edited).toBe(true)
    expect(edited.pending!.violations).toEqual([])
    expect(edited.pending!.changes.find((c) => c.workoutId === 'long')).toMatchObject({
      kind: 'move-resize',
      reason: { code: 'user-edit' },
      after: { start: at(SUN, '14:30'), durationMin: 90 },
    })
    const applied = reduce(edited, { type: 'apply' })
    expect(planned(applied, 'long')).toMatchObject({ start: at(SUN, '14:30'), durationMin: 90 })
  })

  it('turns a long run cut below an hour into an easy run, and lifts a run renamed to long up to an hour', () => {
    const cut = reduce(answered, { type: 'edit', workoutId: 'long', startMin: 14 * 60 + 30, durationMin: 40 })
    expect(proposed(cut, 'long')).toMatchObject({ type: 'easy', durationMin: 40, plannedType: 'long' })
    expect(cut.pending!.changes.find((c) => c.workoutId === 'long')?.kind).toBe('convert')
    const back = reduce(cut, { type: 'edit', workoutId: 'long', workoutType: 'long' })
    expect(proposed(back, 'long')).toMatchObject({ type: 'long', durationMin: 60 })
    const kept = reduce(answered, { type: 'edit', workoutId: 'long', startMin: 14 * 60 + 30, durationMin: 60 })
    expect(proposed(kept, 'long')).toMatchObject({ type: 'long', durationMin: 60 })
  })

  it('refuses to apply an edit that runs into a busy event', () => {
    const edited = reduce(answered, { type: 'edit', workoutId: 'long', startMin: 17 * 60 })
    expect(edited.pending!.violations).toMatchObject([{ code: 'overlap-event', eventId: 'call', severity: 'block' }])
    expect(reduce(edited, { type: 'apply' }).plan.version).toBe(0)
  })

  it('warns about a distance spike but lets the runner apply it', () => {
    const edited = reduce(answered, { type: 'edit', workoutId: 'long', startMin: 14 * 60 + 30, durationMin: 110 })
    expect(edited.pending!.violations).toEqual([{ code: 'spike', workoutId: 'long', severity: 'warn' }])
    expect(reduce(edited, { type: 'apply' }).plan.version).toBe(1)
  })

  it('still asks when only cleanup overlaps a tentative event and clears the question when it fits', () => {
    const asked = run(initState(scenario()), play)
    const overlaps = reduce(asked, { type: 'edit', workoutId: 'long', startMin: 7 * 60 + 5, durationMin: 80 })
    expect(overlaps.pending!.questions).toMatchObject([{ id: 'event:trip', block: { start: at(SUN, '07:00'), end: at(SUN, '08:35') } }])
    expect(reduce(overlaps, { type: 'apply' })).toBe(overlaps)

    const clear = reduce(overlaps, { type: 'edit', workoutId: 'long', durationMin: 75 })
    expect(clear.pending!.questions).toEqual([])
    expect(reduce(clear, { type: 'apply' }).plan.version).toBe(1)
  })

  it('keeps an edited preview through an unrelated calendar change and suppresses it after dismissal', () => {
    const asked = run(initState(scenario()), play)
    const edited = reduce(asked, { type: 'edit', workoutId: 'long', durationMin: 95 })
    const next = reduce(edited, play)
    expect(next.notice).toBe('proposal-unchanged')
    expect(proposed(next, 'long').durationMin).toBe(95)
    const dismissed = run(edited, { type: 'dismiss' }, play)
    expect(dismissed.notice).toBe('still-dismissed')
    expect(dismissed.pending).toBeNull()
  })
})

describe('choosing rest today', () => {
  it('removes today’s run from the proposal and keeps the other changes', () => {
    const answered = run(initState(scenario()), play, { type: 'answer', questionId: 'event:trip', free: true })
    const resting = reduce(answered, { type: 'rest-today' })
    expect(proposed(resting, 'easy-sun')).toMatchObject({ status: 'dropped', start: null })
    expect(resting.pending!.changes.find((c) => c.workoutId === 'easy-sun')).toMatchObject({
      kind: 'drop',
      reason: { code: 'rest-chosen' },
    })
    const applied = reduce(resting, { type: 'apply' })
    expect(applied.plan.workouts.filter((w) => w.dayId === SAT && w.status !== 'dropped')).toEqual([])
    expect(planned(applied, 'long').dayId).toBe(SUN)
  })
})

describe('changing the buffer', () => {
  it('rechecks the plan with the new buffer', () => {
    const s = run(initState(scenario()), play, { type: 'set-buffer', bufferMin: 30 })
    expect(s.settings.bufferMin).toBe(30)
    // 40 minutes no longer holds a 20-minute run plus a 30-minute buffer.
    expect(proposed(s, 'easy-sun').status).toBe('dropped')
  })

  it('confirms a change that leaves the plan as it is', () => {
    const s = run(initState(scenario()), { type: 'set-buffer', bufferMin: 10 })
    expect(s.pending).toBeNull()
    expect(s.notice).toBe('buffer-saved')
    expect(reduce(s, { type: 'set-buffer', bufferMin: 10 })).toBe(s)
  })
})

describe('race preparation tasks', () => {
  it('stay scheduled through the move and reopen if the long run is dropped', () => {
    const weekendGone: CalendarEvent[] = [event('trip-sat', SAT, '06:00', '21:30'), event('trip-sun', SUN, '06:00', '21:30')]
    const s0 = initState(
      scenario({
        now: at(MON, '06:00'),
        steps: [{ id: 'weekend-gone', title: title('Weekend trip'), ops: weekendGone.map((e) => ({ op: 'add' as const, event: e })) }],
      }),
    )
    expect(s0.tasks.map((t) => taskStatus(t, s0.plan.workouts))).toEqual(['scheduled'])
    const applied = run(s0, play, { type: 'apply' })
    expect(planned(applied, 'long').status).toBe('dropped')
    expect(applied.tasks.map((t) => taskStatus(t, applied.plan.workouts))).toEqual(['open'])
    expect(applied.pending).toBeNull()
  })
})

describe('reset', () => {
  it('returns to the start of the scenario and keeps the settings', () => {
    const s = run(initState(scenario()), { type: 'set-buffer', bufferMin: 10 }, play, { type: 'reset' })
    expect(s.stepIndex).toBe(0)
    expect(s.pending).toBeNull()
    expect(s.settings.bufferMin).toBe(10)
  })
})
