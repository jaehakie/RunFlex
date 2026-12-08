// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { taskStatus } from '../core/tasks'
import { zonedToInstant } from '../core/time'
import { calendarEvents } from './calendar'
import { loadWorkspace, saveWorkspace, updateWorkspace } from './workspace'

const zone = 'Asia/Seoul'
const time = (day: string, minute: number) => zonedToInstant(day, minute, zone)
const now = time('2026-12-12', 14 * 60 + 20)
const key = 'a'.repeat(32)
const block = (id: string, start: string, end: string, status: 'busy' | 'tentative' = 'busy') => ({
  id, start: { value: start }, end: { value: end }, status,
})
const initial = [
  block('sunday-brunch', '2026-12-13T08:25:00+09:00', '2026-12-13T14:00:00+09:00'),
  block('sunday-dinner', '2026-12-13T18:00:00+09:00', '2026-12-13T21:30:00+09:00'),
]
const meeting = block('meeting', '2026-12-12T15:00:00+09:00', '2026-12-12T21:30:00+09:00')
const group = block('group', '2026-12-13T14:00:00+09:00', '2026-12-13T17:00:00+09:00', 'tentative')

afterEach(() => localStorage.clear())

describe('calendar weeks in the workspace', () => {
  it('plans around live calendar changes, preserves the old plan, and suppresses duplicate notices', () => {
    const seed = { type: 'calendar-snapshot' as const, key, zone, now: now - 60_000, events: calendarEvents(initial, zone), enter: true }
    const live = updateWorkspace(loadWorkspace(), seed)
    expect(live.current.scenario.source).toBe('google')
    expect(live.current.plan.workouts.some((w) => w.status === 'completed')).toBe(false)
    expect(live.current.pending).toBeNull()

    const eventUpdate = { ...seed, now: now - 20_000, events: calendarEvents([...initial, meeting, group], zone), enter: false }
    const changed = updateWorkspace(live, eventUpdate)
    expect(changed.current.plan).toBe(live.current.plan)
    const p = changed.current.pending!
    expect(p.workouts).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'easy', durationMin: 25, dayId: '2026-12-12' })]))
    expect(p.questions).toMatchObject([{ kind: 'tentative-event', eventId: 'group' }])
    expect(changed.current.tasks.map((task) => taskStatus(task, p.workouts))).toEqual(['scheduled', 'scheduled'])
    const unchanged = updateWorkspace(changed, { ...eventUpdate, now: now - 10_000 })
    expect(unchanged.current.notice).toBe('proposal-unchanged')
    expect(unchanged.current.pending?.id).toBe(p.id)
  })

  it('invalidates answers and a stale apply when a tentative event changes', () => {
    const seed = { type: 'calendar-snapshot' as const, key, zone, now, events: calendarEvents([...initial, meeting, group], zone), enter: true }
    const live = updateWorkspace(loadWorkspace(), seed)
    const answered = updateWorkspace(live, { type: 'answer', questionId: live.current.pending!.questions[0]!.id, free: true })
    const p = answered.current.pending!
    const replacementGroup = { ...group, start: { value: '2026-12-13T14:05:00+09:00' } }
    const changed = updateWorkspace(answered, { ...seed, now: now + 1000, events: calendarEvents([...initial, meeting, replacementGroup], zone) })
    expect(changed.current.answers.events).toEqual({})
    expect(changed.current.pending?.questions).toMatchObject([{ kind: 'tentative-event' }])
    expect(updateWorkspace(changed, { type: 'apply', proposalId: p.id, signature: p.signature, scenarioId: live.current.scenario.id })).toBe(changed)
  })

  it('restores an accepted live week after a live sync and keeps sample data separate', () => {
    const seed = { type: 'calendar-snapshot' as const, key, zone, now, events: calendarEvents([...initial, meeting], zone), enter: true }
    const sample = updateWorkspace(loadWorkspace(), { type: 'play-step' })
    const live = updateWorkspace(sample, seed)
    const applied = updateWorkspace(live, { type: 'apply', proposalId: live.current.pending!.id })
    expect(applied.current.plan.version).toBe(1)
    expect(saveWorkspace(applied)).toBe(true)

    const reopened = loadWorkspace()
    expect(reopened.calendarMode).toBe(true)
    expect(reopened.current.scenario.id).toBe(sample.current.scenario.id)
    const verified = updateWorkspace(reopened, { ...seed, now: now + 60_000, enter: false })
    expect(verified.current.plan).toEqual(applied.current.plan)
    const back = updateWorkspace(verified, { type: 'leave-calendar' })
    expect(back.current.plan).toEqual(sample.current.plan)
    expect(back.current.stepIndex).toBe(1)
  })

  it('resolves local all-day dates in the calendar time zone and preserves DST length', () => {
    const [event] = calendarEvents([{
      id: 'sydney', status: 'busy', start: { value: '2026-10-04', zone: 'Australia/Sydney' },
      end: { value: '2026-10-05', zone: 'Australia/Sydney' },
    }], zone)
    expect(event!.end - event!.start).toBe(23 * 3_600_000)
  })
})
