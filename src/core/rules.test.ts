import { describe, expect, it } from 'vitest'
import { longRunShare, spikeLimitMin, validatePlan } from './rules'
import { FRI, MON, SAT, SUN, THU, TUE, WED, at, event, makeCtx, testProfile, workout } from './testkit'
import type { Workout } from './types'

const week = (): Workout[] => [
  workout('tempo', 'tempo', TUE, '18:30', 45),
  workout('easy-wed', 'easy', WED, '18:30', 40),
  workout('intervals', 'intervals', THU, '18:30', 45),
  workout('long', 'long', SAT, '15:30', 100),
  workout('easy-sun', 'easy', SUN, '07:30', 40),
]

const replace = (plan: Workout[], id: string, patch: Partial<Workout>) =>
  plan.map((w) => (w.id === id ? { ...w, ...patch } : w))

const codes = (ctx: ReturnType<typeof makeCtx>, plan: Workout[], base = week(), mode: 'engine' | 'edit' = 'engine') =>
  validatePlan(ctx, plan, base, mode).map((v) => v.code)

describe('validatePlan', () => {
  it('accepts the starter week', () => {
    expect(validatePlan(makeCtx(), week(), week(), 'engine')).toEqual([])
  })

  it('rejects a run whose cleanup time runs into a busy event', () => {
    const ctx = makeCtx({ events: [event('meeting', SAT, '17:15', '18:00')] })
    expect(validatePlan(ctx, week(), week(), 'engine')).toEqual([
      { code: 'overlap-event', workoutId: 'long', eventId: 'meeting', severity: 'block' },
    ])
  })

  it('allows a run that ends, with cleanup, exactly when an event starts', () => {
    const ctx = makeCtx({ events: [event('meeting', SAT, '17:20', '18:00')] })
    expect(codes(ctx, week())).toEqual([])
  })

  it('does not treat an unresolved tentative event as a conflict', () => {
    const ctx = makeCtx({ events: [event('trip', SAT, '08:30', '18:00', 'tentative')] })
    expect(codes(ctx, week())).toEqual([])
  })

  it('rejects hard sessions on consecutive days', () => {
    const plan = replace(week(), 'long', { dayId: FRI, start: at(FRI, '18:00') })
    expect(validatePlan(makeCtx(), plan, week(), 'engine')).toEqual([
      { code: 'hard-adjacent', workoutId: 'long', otherId: 'intervals', severity: 'block' },
    ])
  })

  it('counts a completed hard session when checking the next day', () => {
    const base = replace(week(), 'intervals', { status: 'completed' })
    const plan = replace(base, 'long', { dayId: FRI, start: at(FRI, '18:00') })
    expect(codes(makeCtx({ now: at(FRI, '06:00') }), plan, base)).toEqual(['hard-adjacent'])
  })

  it('rejects two workouts on one day', () => {
    const plan = replace(week(), 'easy-sun', { dayId: SAT, start: at(SAT, '09:00') })
    expect(codes(makeCtx(), plan)).toEqual(['two-on-day'])
  })

  it('rejects overlapping workout blocks', () => {
    const plan = replace(week(), 'easy-sun', { dayId: SAT, start: at(SAT, '17:00') })
    expect(codes(makeCtx(), plan)).toEqual(['overlap-workout', 'two-on-day'])
  })

  it('rejects a second long run in the week', () => {
    const plan = replace(week(), 'easy-sun', { type: 'long', dayId: MON, start: at(MON, '18:30') })
    expect(codes(makeCtx(), plan)).toContain('multiple-long')
  })

  it('rejects a run shorter than 20 minutes', () => {
    const plan = replace(week(), 'easy-wed', { durationMin: 15 })
    expect(codes(makeCtx(), plan)).toEqual(['too-short'])
  })

  it('rejects a run outside the day window', () => {
    const plan = replace(week(), 'easy-wed', { start: at(WED, '21:00') })
    expect(codes(makeCtx(), plan)).toEqual(['outside-day-window'])
  })

  it('rejects moving a run to a time that has already passed', () => {
    const ctx = makeCtx({ now: at(WED, '12:00') })
    const plan = replace(week(), 'easy-wed', { start: at(WED, '07:00') })
    expect(codes(ctx, plan)).toEqual(['in-past'])
  })

  it('ignores an unrecorded past run that the plan did not change', () => {
    const ctx = makeCtx({ now: at(THU, '06:00'), events: [event('late-class', WED, '18:00', '20:00')] })
    expect(codes(ctx, week())).toEqual([])
  })

  it('rejects any change to a completed workout', () => {
    const base = replace(week(), 'tempo', { status: 'completed' })
    const plan = replace(base, 'tempo', { durationMin: 30 })
    expect(codes(makeCtx({ now: at(WED, '06:00') }), plan, base)).toEqual(['completed-changed'])
  })

  describe('distance spike', () => {
    it('blocks an engine proposal more than 10% longer than the longest recent run', () => {
      const plan = replace(week(), 'long', { durationMin: 105 })
      expect(validatePlan(makeCtx(), plan, week(), 'engine')).toEqual([
        { code: 'spike', workoutId: 'long', severity: 'block' },
      ])
    })

    it('only warns when the runner chooses that length', () => {
      const plan = replace(week(), 'long', { durationMin: 105 })
      expect(validatePlan(makeCtx(), plan, week(), 'edit')).toEqual([{ code: 'spike', workoutId: 'long', severity: 'warn' }])
    })

    it('allows a run up to 10% longer', () => {
      expect(spikeLimitMin(makeCtx(), week())).toBeCloseTo(104.5)
      expect(codes(makeCtx(), replace(week(), 'long', { durationMin: 100 }))).toEqual([])
    })

    it('raises the limit after a longer run is completed this week', () => {
      const plan = replace(week(), 'long', { status: 'completed', durationMin: 100 })
      expect(spikeLimitMin(makeCtx(), plan)).toBeCloseTo(110)
    })

    it('allows one 5-minute step where 10% of the longest run is less than that', () => {
      const after = (longestRunLast30dMin: number, spikeStepMin: number | undefined = 5) =>
        makeCtx({ profile: { ...testProfile, longestRunLast30dMin, typicalEasyMin: 20, spikeStepMin } })
      const run = (durationMin: number) => [workout('easy', 'easy', TUE, '18:30', durationMin)]
      expect(spikeLimitMin(after(25), [])).toBe(30)
      expect(codes(after(25), run(30), [])).toEqual([])
      expect(validatePlan(after(25), run(35), [], 'engine')).toEqual([{ code: 'spike', workoutId: 'easy', severity: 'block' }])
      expect(validatePlan(after(25), run(35), [], 'edit')).toEqual([{ code: 'spike', workoutId: 'easy', severity: 'warn' }])
      expect(spikeLimitMin(after(49), [])).toBe(54)
      // From 50 minutes 10% is the larger of the two.
      expect(spikeLimitMin(after(50), [])).toBeCloseTo(55)
      expect(spikeLimitMin(after(60), [])).toBeCloseTo(66)
    })

    it('keeps the 10% line for a week planned before the 5-minute step', () => {
      const ctx = makeCtx({ profile: { ...testProfile, longestRunLast30dMin: 25, typicalEasyMin: 20 } })
      expect(spikeLimitMin(ctx, [])).toBeCloseTo(27.5)
      expect(codes(ctx, [workout('easy', 'easy', TUE, '18:30', 30)], [])).toEqual(['spike'])
    })
  })
})

describe('longRunShare', () => {
  it('reports the long run as a share of the week', () => {
    expect(longRunShare(week())).toBeCloseTo(100 / 270)
  })

  it('leaves out dropped workouts', () => {
    expect(longRunShare(replace(week(), 'long', { status: 'dropped', start: null, dayId: null }))).toBeNull()
  })
})
