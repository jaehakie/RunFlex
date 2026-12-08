import { describe, expect, it } from 'vitest'
import { briefingOf } from '../core/briefing'
import { contextOf, initState, reduce, type Action, type AppState } from '../core/engine'
import { validatePlan } from '../core/rules'
import { taskStatus } from '../core/tasks'
import { formatHM, lengthMin, minutesOfDay, overlaps, zonedToInstant } from '../core/time'
import { workoutBlock } from '../core/workouts'
import { scenarios } from './scenarios'

const byId = (id: string) => scenarios.find((s) => s.id === id)!
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reduce, state)
const play: Action = { type: 'play-step' }

/** Day and local time of a workout in the pending proposal, for readable assertions. */
function where(s: AppState, id: string): string {
  const w = s.pending!.workouts.find((x) => x.id === id)!
  if (w.status === 'dropped') return 'dropped'
  const zone = s.scenario.days.find((d) => d.id === w.dayId)!.zone
  return `${w.dayId} ${formatHM(minutesOfDay(w.start!, zone))} ${w.type} ${w.durationMin}`
}

const tasksOf = (s: AppState, source: 'pending' | 'plan') =>
  s.tasks.map((t) => taskStatus(t, source === 'pending' ? s.pending!.workouts : s.plan.workouts))

describe.each(scenarios.map((s) => [s.id, s] as const))('scenario %s', (_id, scenario) => {
  it('starts with a valid plan and no proposal', () => {
    const s = initState(scenario)
    expect(s.pending).toBeNull()
    expect(validatePlan(contextOf(s), s.plan.workouts, s.plan.workouts, 'engine')).toEqual([])
  })

  it('only proposes plans that pass the rules and keep runs clear of busy events', () => {
    let s = initState(scenario)
    for (let i = 0; i < scenario.steps.length; i++) {
      s = reduce(s, play)
      if (!s.pending) continue
      const ctx = contextOf(s)
      expect(s.pending.violations, `step ${i + 1}`).toEqual([])
      for (const w of s.pending.workouts) {
        const block = workoutBlock(w, s.settings)
        if (!block || w.status !== 'planned' || w.start! < s.now) continue
        for (const e of ctx.events) {
          if (e.status === 'busy') expect(overlaps(block, e), `step ${i + 1}: ${w.id} and ${e.id}`).toBe(false)
        }
      }
      // Completed runs never change.
      for (const before of s.plan.workouts.filter((w) => w.status === 'completed')) {
        expect(s.pending.workouts.find((w) => w.id === before.id)).toEqual(before)
      }
    }
  })
})

describe('earlier meeting', () => {
  const start = initState(byId('earlier-meeting'))

  it('briefs the long run at 15:30 with both race preparation tasks', () => {
    const b = briefingOf(start)
    expect(b.status).toBe('run')
    expect(b.today?.workout.id).toBe('sat-long')
    expect(b.today?.tasks.map((t) => t.id)).toEqual(['fueling', 'late-check'])
  })

  it('offers 25 easy minutes today and moves the long run to Sunday, asking about the study group', () => {
    const s = reduce(start, play)
    expect(s.notice).toBe('new-proposal')
    expect(where(s, 'sun-easy')).toBe('2026-12-12 14:25 easy 25')
    const easy = s.pending!.workouts.find((w) => w.id === 'sun-easy')!
    expect(lengthMin(workoutBlock(easy, s.settings)!)).toBe(40)
    expect(where(s, 'sat-long')).toBe('2026-12-13 15:30 long 100')
    expect(s.pending!.questions).toMatchObject([{ kind: 'tentative-event', eventId: 'study-group' }])
    expect(tasksOf(s, 'pending')).toEqual(['scheduled', 'scheduled'])
  })

  it('keeps the tentative question and blocks apply when the 100-minute long run is shortened to 95', () => {
    const asked = reduce(start, play)
    const edited = reduce(asked, { type: 'edit', workoutId: 'sat-long', durationMin: 95 })
    expect(where(edited, 'sat-long')).toBe('2026-12-13 15:30 long 95')
    const longRun = edited.pending!.workouts.find((w) => w.id === 'sat-long')!
    expect(edited.pending!.questions).toMatchObject([
      { kind: 'tentative-event', eventId: 'study-group', block: workoutBlock(longRun, edited.settings) },
    ])
    expect(reduce(edited, { type: 'apply' })).toBe(edited)
    expect(edited.plan).toBe(start.plan)

    const answered = reduce(edited, { type: 'answer', questionId: 'event:study-group', free: true })
    expect(where(answered, 'sat-long')).toBe('2026-12-13 15:30 long 95')
    expect(answered.pending!.questions).toEqual([])
  })

  it('checks the new buffered time when the edit clears the tentative event', () => {
    const asked = reduce(start, play)
    const edited = reduce(asked, { type: 'edit', workoutId: 'sat-long', startMin: 12 * 60 + 5, durationMin: 95 })
    expect(edited.pending!.questions).toMatchObject([{ kind: 'outside-preferred', workoutId: 'sat-long' }])
    expect(reduce(edited, { type: 'apply' })).toBe(edited)

    const answered = reduce(edited, { type: 'answer', questionId: edited.pending!.questions[0]!.id, free: true })
    expect(answered.pending!.questions).toEqual([])
    expect(where(answered, 'sat-long')).toBe('2026-12-13 12:05 long 95')
    expect(reduce(answered, { type: 'apply' }).plan.version).toBe(1)
  })

  it('carries the long run and its tasks through two more Sunday changes', () => {
    const second = run(start, play, play)
    expect(second.notice).toBe('proposal-replaced')
    expect(where(second, 'sat-long')).toBe('2026-12-13 12:10 long 100')
    expect(second.pending!.questions).toMatchObject([{ kind: 'outside-preferred', workoutId: 'sat-long' }])

    const third = reduce(second, play)
    expect(third.notice).toBe('proposal-replaced')
    expect(where(third, 'sat-long')).toBe('2026-12-13 09:10 long 100')
    expect(third.pending!.questions).toEqual([])
    expect(tasksOf(third, 'pending')).toEqual(['scheduled', 'scheduled'])
    expect(third.plan.version).toBe(0)
  })

  it('does not raise a new alert for a change that leaves the proposal as it is', () => {
    const fourth = run(start, play, play, play, play)
    expect(fourth.notice).toBe('proposal-unchanged')
  })

  it('applies once, after approval', () => {
    const applied = run(start, play, play, play, { type: 'apply' })
    expect(applied.plan.version).toBe(1)
    expect(applied.pending).toBeNull()
    const quiet = reduce(applied, play)
    expect(quiet.notice).toBe('plan-still-valid')
    expect(quiet.plan).toEqual(applied.plan)
  })

  it('replans the same tasks when a newer change hits an already applied long run', () => {
    const initial = run(start, play, { type: 'answer', questionId: 'event:study-group', free: true }, { type: 'apply' })
    const changed = reduce(initial, play)
    expect(changed.plan).toBe(initial.plan)
    expect(where(changed, 'sat-long')).toBe('2026-12-13 12:10 long 100')
    const restoredTime = reduce(changed, play)
    expect(restoredTime.tasks).toBe(start.tasks)
    expect(where(restoredTime, 'sat-long')).toBe('2026-12-13 09:10 long 100')
    expect(tasksOf(restoredTime, 'pending')).toEqual(['scheduled', 'scheduled'])
    expect(reduce(restoredTime, { type: 'apply', proposalId: changed.pending!.id })).toBe(restoredTime)
  })
})

describe('exam week', () => {
  const start = initState(byId('exam-week'))

  it('moves every blocked session to free time around the exams', () => {
    const s = reduce(start, play)
    expect(where(s, 'tue-tempo')).toBe('2026-12-08 07:05 tempo 45')
    expect(where(s, 'wed-easy')).toBe('2026-12-09 07:10 easy 40')
    expect(where(s, 'thu-intervals')).toBe('2026-12-10 17:05 intervals 45')
    expect(s.pending!.questions).toMatchObject([{ kind: 'outside-preferred', workoutId: 'thu-intervals' }])
  })

  it('turns the intervals into an easy run or rest when the runner rules out that time', () => {
    const asked = reduce(start, play)
    const answered = reduce(asked, { type: 'answer', questionId: asked.pending!.questions[0]!.id, free: false })
    expect(where(answered, 'thu-intervals')).toBe('dropped')
    expect(answered.pending!.questions).toEqual([])
  })

  it('keeps the proposal when office hours do not touch it', () => {
    expect(run(start, play, play).notice).toBe('proposal-unchanged')
  })

  it('puts the intervals back in the morning when the study group moves', () => {
    const s = run(start, play, play, play)
    expect(s.notice).toBe('proposal-replaced')
    expect(where(s, 'thu-intervals')).toBe('2026-12-10 07:05 intervals 45')
    expect(s.pending!.questions).toEqual([])
  })
})

describe('travel weekend', () => {
  const start = initState(byId('travel-weekend'))

  it('drops the long run, keeps the tasks open, and moves the Sunday run, in Sydney time', () => {
    const s = reduce(start, play)
    expect(where(s, 'sat-long')).toBe('dropped')
    expect(where(s, 'sun-easy')).toBe('2026-12-13 17:05 easy 40')
    expect(tasksOf(s, 'pending')).toEqual(['open', 'open'])
    expect(briefingOf(s).day).toEqual({ id: '2026-12-12', zone: 'Australia/Sydney' })
  })

  it('uses the local travel date even while it is still Friday in Seoul', () => {
    const now = zonedToInstant('2026-12-12', 30, 'Australia/Sydney')
    expect(briefingOf({ ...start, now }).day).toEqual({ id: '2026-12-12', zone: 'Australia/Sydney' })
  })

  it('brings the long run back when Sunday frees up after the change was applied', () => {
    const applied = run(start, play, { type: 'apply' })
    expect(briefingOf(applied).tasks.map((t) => t.status)).toEqual(['open', 'open'])

    const s = reduce(applied, play)
    expect(s.notice).toBe('new-proposal')
    expect(where(s, 'sat-long')).toBe('2026-12-13 15:30 long 100')
    expect(s.pending!.reasons['sat-long']).toEqual({ code: 'opportunity' })
    expect(tasksOf(s, 'pending')).toEqual(['scheduled', 'scheduled'])
  })

  it('restores the tasks when the new slot fits 90 minutes but cannot fit the original 100', () => {
    const scenario = byId('travel-weekend')
    const end = zonedToInstant('2026-12-13', 16 * 60 + 15, 'Australia/Sydney')
    const shorterTrip = scenario.steps[1]!
    const op = shorterTrip.ops[0]!
    if (op.op !== 'move') throw new Error('Expected the Sunday trip to move')
    const fixture = { ...scenario, steps: [scenario.steps[0]!, { ...shorterTrip, ops: [{ ...op, end }] }] }

    const s = run(initState(fixture), play, { type: 'apply' }, play)
    expect(where(s, 'sat-long')).toBe('2026-12-13 16:20 long 90')
    expect(tasksOf(s, 'pending')).toEqual(['scheduled', 'scheduled'])
  })
})

describe('workout check-in', () => {
  const start = initState(byId('workout-feedback'))
  const checkIn: Action = {
    type: 'check-in', workoutId: 'wed-easy', input: { outcome: 'completed', actualMin: 40, effort: 9 },
  }
  const accepted = (s: AppState, id: string) => s.plan.workouts.find((workout) => workout.id === id)

  it('suggests an easier next hard session and changes it only after approval', () => {
    const logged = reduce(start, checkIn)
    expect(logged.notice).toBe('checkin-recovery')
    expect(logged.history).toMatchObject([{ outcome: 'completed', actualMin: 40, effort: 9 }])
    expect(accepted(logged, 'thu-intervals')?.type).toBe('intervals')
    expect(accepted(logged, 'wed-easy')?.status).toBe('completed')
    expect(logged.pending?.changes).toMatchObject([{
      kind: 'convert',
      workoutId: 'thu-intervals',
      after: { type: 'recovery', durationMin: 30 },
      reason: { code: 'high-effort', effort: 9 },
    }])
    expect(logged.pending?.violations).toEqual([])
    expect(reduce(logged, checkIn)).toBe(logged)

    const applied = reduce(logged, { type: 'apply', proposalId: logged.pending!.id })
    expect(accepted(applied, 'thu-intervals')).toMatchObject({ type: 'recovery', plannedType: 'recovery' })
    expect(accepted(applied, 'wed-easy')).toEqual(accepted(logged, 'wed-easy'))
    expect(reduce(applied, { type: 'advance-day' }).pending).toBeNull()
  })

  it('keeps upcoming workouts in place when an easy run was skipped for an assignment', () => {
    const logged = reduce(start, {
      type: 'check-in', workoutId: 'wed-easy', input: { outcome: 'skipped', reason: 'assignment' },
    })
    expect(logged.notice).toBe('checkin-keep')
    expect(logged.pending).toBeNull()
    expect(logged.history).toMatchObject([{ outcome: 'skipped', reason: 'assignment', dayId: '2026-12-09', plannedMin: 40 }])
    const future = (s: AppState) => s.plan.workouts.filter((w) => w.start !== null && w.start > s.now)
    expect(future(logged)).toEqual(future(start))
  })

  it('keeps unlogged workouts after the sample clock advances, and validates the log range', () => {
    expect(reduce(start, { ...checkIn, workoutId: 'thu-intervals' })).toBe(start)
    const later = reduce(start, { type: 'advance-day' })
    expect(accepted(later, 'wed-easy')?.status).toBe('planned')
    expect(reduce(later, { ...checkIn, input: { outcome: 'shortened', actualMin: 45, effort: 5 } })).toBe(later)
    expect(reduce(later, { ...checkIn, input: { outcome: 'completed', actualMin: 40, effort: 11 } })).toBe(later)
  })

  it('uses actual duration for race prep and lets the remaining eligible result be recorded later', () => {
    const meeting = initState(byId('earlier-meeting'))
    const shortened: Action = {
      type: 'check-in', workoutId: 'sat-long', input: { outcome: 'shortened', actualMin: 80, effort: 4 },
    }
    const logged = reduce(meeting, shortened)
    expect(accepted(logged, 'sat-long')).toMatchObject({ durationMin: 80, status: 'completed' })
    expect(tasksOf(logged, 'plan')).toEqual(['open', 'ran'])
    expect(reduce(logged, { type: 'set-task-result', taskId: 'fueling', result: 'done' })).toBe(logged)

    const completed = reduce(logged, { type: 'set-task-result', taskId: 'late-check', result: 'done' })
    expect(tasksOf(completed, 'plan')).toEqual(['open', 'done'])
    expect(completed.history[0]).toMatchObject({ taskResults: { 'late-check': 'done' } })
    expect(completed.plan).toBe(logged.plan)
  })
})
