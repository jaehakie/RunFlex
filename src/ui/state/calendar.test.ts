// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { taskStatus } from '../../core/tasks'
import { localDate, MIN, zonedToInstant } from '../../core/time'
import { calendarWeek } from '../../data/scenarios'
import { defaultSetup, trainingBasis } from '../../data/trainingSetup'
import { calendarEvents, useCalendar } from './calendar'
import { canReviewEmptyPlan, loadWorkspace, saveWorkspace, updateWorkspace, workspaceHistory } from './workspace'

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

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function openLegacyWeek(enteredAt = now) {
  const id = `google-${key}-2026-12-07`
  localStorage.setItem('runflex.workspace', JSON.stringify({
    version: 1, scenarioId: 'earlier-meeting', bufferMin: 15, calendarMode: true, liveId: id,
    sessions: { [id]: { startBufferMin: 15, actions: [], calendar: { key, zone, startedAt: enteredAt } } },
  }))
  return loadWorkspace()
}

describe('calendar weeks in the workspace', () => {
  it('plans around live calendar changes, preserves the old plan, and suppresses duplicate notices', () => {
    const seed = { type: 'calendar-snapshot' as const, key, zone, now: now - 60_000, events: calendarEvents(initial, zone), enter: true }
    const live = updateWorkspace(openLegacyWeek(seed.now), seed)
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
    const live = updateWorkspace(openLegacyWeek(), seed)
    const answered = updateWorkspace(live, { type: 'answer', questionId: live.current.pending!.questions[0]!.id, free: true })
    const p = answered.current.pending!
    const replacementGroup = { ...group, start: { value: '2026-12-13T14:05:00+09:00' } }
    const changed = updateWorkspace(answered, { ...seed, now: now + 1000, events: calendarEvents([...initial, meeting, replacementGroup], zone) })
    expect(changed.current.answers.events).toEqual({})
    expect(changed.current.pending?.questions).toMatchObject([{ kind: 'tentative-event' }])
    expect(updateWorkspace(changed, { type: 'apply', proposalId: p.id, signature: p.signature, scenarioId: live.current.scenario.id })).toBe(changed)
  })

  it('restores the saved live week before syncing and keeps sample data separate', () => {
    const seed = { type: 'calendar-snapshot' as const, key, zone, now, events: calendarEvents([...initial, meeting], zone), enter: true }
    const fresh = openLegacyWeek()
    const sample = updateWorkspace(updateWorkspace(fresh, { type: 'leave-calendar' }), { type: 'play-step' })
    const live = updateWorkspace({ ...sample, calendarMode: true }, seed)
    const applied = updateWorkspace(live, { type: 'apply', proposalId: live.current.pending!.id })
    expect(applied.current.plan.version).toBe(1)
    expect(saveWorkspace(applied)).toBe(true)

    const reopened = loadWorkspace()
    expect(reopened.calendarMode).toBe(true)
    expect(reopened.current.scenario.id).toBe(applied.current.scenario.id)
    expect(reopened.current.plan).toEqual(applied.current.plan)
    const verified = updateWorkspace(reopened, { ...seed, now: now + 60_000, enter: false })
    expect(verified.current.plan).toEqual(applied.current.plan)
    const back = updateWorkspace(verified, { type: 'leave-calendar' })
    expect(back.current.plan).toEqual(sample.current.plan)
    expect(back.current.stepIndex).toBe(1)
  })

  it('does not create a demo week for an account without runner preferences', () => {
    const initial = loadWorkspace()
    const connected = updateWorkspace(initial, { type: 'calendar-snapshot', key, zone, now, events: [], enter: true })
    expect(connected).toBe(initial)
  })

  it('lets a runner explicitly replace the saved empty Google week with a short plan', () => {
    const startedAt = time('2026-12-08', 6 * 60)
    const setup = { ...defaultSetup, recentLongestMin: 15, usualEasyMin: 15 }
    const original = { key, zone, startedAt, setup, events: [], training: { longest: 15, easy: 20, recover: false } }
    const empty = updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: original })
    expect(canReviewEmptyPlan(empty)).toBe(true)
    expect(empty.current.plan.workouts).toEqual([])
    const updated = updateWorkspace(empty, { type: 'start-plan', seed: {
      ...original, startedAt: startedAt + MIN, training: trainingBasis(setup, [], startedAt),
    } })
    expect(updated.current.scenario.id).toBe(empty.current.scenario.id)
    expect(updated.personalId).toBe(empty.personalId)
    expect(updated.current.plan.workouts.map((w) => w.durationMin)).toEqual([15, 15, 15])
    expect(canReviewEmptyPlan(updated)).toBe(false)
  })

  it('rechecks the race cutoff immediately and replays the confirmed decision after reload', () => {
    const startedAt = time('2026-12-07', 5 * 60)
    const setup = { ...defaultSetup, goal: 'half' as const, date: '2027-02-21', recentLongestMin: 90, days: [1, 2, 4, 6] }
    const seed = { key, zone, startedAt, setup, events: [], training: trainingBasis(setup, [], startedAt), policy: 'race-aware' as const }
    const initial = updateWorkspace(loadWorkspace(), { type: 'start-plan', seed })
    expect(initial.current.plan.workouts.some((w) => w.type === 'long')).toBe(true)
    const changed = updateWorkspace(initial, { type: 'set-goal', race: { ...initial.current.race, date: '2026-12-10' } })
    expect(changed.current.plan).toBe(initial.current.plan)
    expect(changed.current.pending?.changes.some((c) => c.reason.code === 'race-date')).toBe(true)
    const approved = updateWorkspace(changed, { type: 'apply', proposalId: changed.current.pending!.id })
    expect(approved.current.plan.version).toBe(1)
    expect(approved.current.plan.workouts.every((w) => w.status === 'dropped' || (w.type !== 'long' && w.dayId! < '2026-12-10'))).toBe(true)
    expect(saveWorkspace(approved)).toBe(true)
    expect(loadWorkspace().current.plan).toEqual(approved.current.plan)
  })

  it('keeps Google accounts separate and opens a new week using the saved runner preferences', () => {
    const startedAt = time('2026-12-08', 6 * 60)
    const setup = { ...defaultSetup, usualEasyMin: 35, recentLongestMin: 42 }
    const entered = updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
      startedAt, zone, key, setup, events: [], training: trainingBasis(setup, [], startedAt),
    } })
    const run = entered.current.plan.workouts[0]!
    const afterRun = run.start! + run.durationMin * MIN
    const sync = (w: typeof entered, account: string, at: number) =>
      updateWorkspace(w, { type: 'calendar-snapshot', key: account, zone, now: at, events: [], enter: true })
    const checked = updateWorkspace(sync(entered, key, afterRun), { type: 'check-in', workoutId: run.id,
      input: { outcome: 'completed', actualMin: 45, effort: 5 } })
    expect(workspaceHistory(checked)).toMatchObject([{ log: { actualMin: 45 } }])
    const otherKey = 'b'.repeat(32)
    expect(workspaceHistory(sync(checked, otherKey, afterRun))).toEqual([])
    const next = sync(checked, key, time('2026-12-14', 6 * 60))
    expect(next.current.scenario.profile.typicalEasyMin).toBe(45)
    expect(next.current.scenario.days[0]?.id).toBe('2026-12-14')
    expect(workspaceHistory(next)).toHaveLength(1)
  })

  it('rolls an offline week forward and keeps finished logs without changing the accepted week when preferences are edited', () => {
    const startedAt = time('2026-12-08', 6 * 60)
    const setup = { ...defaultSetup, recentLongestMin: 50 }
    const started = updateWorkspace(loadWorkspace(), { type: 'start-plan', seed: {
      startedAt, zone, setup, events: [], training: trainingBasis(setup, [], startedAt),
    } })
    const w = started.current.plan.workouts[0]!
    const now = w.start! + w.durationMin * MIN
    const checked = updateWorkspace(updateWorkspace(started, { type: 'tick', now }), {
      type: 'check-in', workoutId: w.id, input: { outcome: 'completed', actualMin: 35, effort: 4 },
    })
    const changed = updateWorkspace(checked, { type: 'set-training', setup: { ...setup, time: 'evening', days: [2, 4], runs: 2 } })
    expect(changed.current.plan).toBe(checked.current.plan)
    const next = updateWorkspace(changed, { type: 'tick', now: time('2026-12-15', 6 * 60) })
    expect(next.current.scenario.profile.preferredDays).toEqual([2, 4])
    expect(next.current.scenario.profile.typicalEasyMin).toBe(35)
    expect(next.current.plan.workouts).toHaveLength(2)
    expect(workspaceHistory(next)).toHaveLength(1)
    expect(saveWorkspace(next)).toBe(true)
    expect(workspaceHistory(loadWorkspace())).toHaveLength(1)
  })

  it('resolves local all-day dates in the calendar time zone and preserves DST length', () => {
    const [event] = calendarEvents([{
      id: 'sydney', status: 'busy', start: { value: '2026-10-04', zone: 'Australia/Sydney' },
      end: { value: '2026-10-05', zone: 'Australia/Sydney' },
    }], zone)
    expect(event!.end - event!.start).toBe(23 * 3_600_000)
  })

  it('uses the calendar’s local week boundary and preserves timed occurrences through a repeated DST hour', () => {
    const australia = 'Australia/Sydney'
    const beforeMidnight = Date.parse('2026-10-04T12:59:00Z')
    const currentWeek = calendarWeek(beforeMidnight, australia)
    expect(currentWeek.to - currentWeek.from).toBe(167 * 3_600_000)
    expect(calendarWeek(beforeMidnight + MIN, australia).monday).toBe('2026-10-05')
    expect(localDate(beforeMidnight + MIN, zone)).toBe('2026-10-04')
    const result = calendarEvents([
      { id: 'after-fallback', status: 'busy', start: { value: '2026-04-05T02:30:00+10:00' }, end: { value: '2026-04-05T02:45:00+10:00' } },
      { id: 'before-fallback', status: 'busy', start: { value: '2026-04-05T02:30:00+11:00' }, end: { value: '2026-04-05T02:45:00+11:00' } },
    ], zone)
    expect(result.map((entry) => entry.id)).toEqual(['before-fallback', 'after-fallback'])
    expect(result[1]!.start - result[0]!.start).toBe(60 * MIN)
    expect(result.map((entry) => localDate(entry.start, australia))).toEqual(['2026-04-05', '2026-04-05'])
  })
})

describe('Google Calendar connection and freshness', () => {
  const otherAccount = 'b'.repeat(32)
  const school = 'd'.repeat(24)

  function mockCalendar(account: string) {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    let problem: { status: number; error: string } | undefined
    const fetcher = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost')
      switch (url.pathname) {
        case '/api/integrations': return Response.json({ calendarConfigured: true, calendarConnected: true,
          calendarSelectionAvailable: true, calendarKey: account, aiConfigured: false })
        case '/api/calendar/calendars': return Response.json({ calendarKey: account, calendars: [
          { key: 'primary', label: 'Primary', primary: true }, { key: school, label: 'School', primary: false },
        ] })
        case '/api/calendar/events': return problem ? Response.json({ error: problem.error }, { status: problem.status }) : Response.json({
          calendarKey: account, fetchedAt: now, from: Number(url.searchParams.get('from')), to: Number(url.searchParams.get('to')),
          blocks: calendarEvents(initial, zone).map(({ id, start, end, status }) => ({ id, status,
            start: { value: new Date(start).toISOString() }, end: { value: new Date(end).toISOString() },
          })),
        })
      }
      throw new Error(`Unexpected test request ${url.pathname}`)
    })
    vi.stubGlobal('fetch', fetcher)
    return { fetcher, fail(status: number, error: string) { problem = { status, error } } }
  }

  it('reads and writes Calendar selection only for the active Google account and preserves the last verified state on failure', async () => {
    const mock = mockCalendar(key)
    localStorage.setItem(`runflex.calendar-selection.${otherAccount}`, JSON.stringify([school]))
    const dispatch = vi.fn()
    const { result } = renderHook(() => useCalendar(true, dispatch, zone, key))
    await waitFor(() => expect(result.current.freshness).toBe('current'))
    expect(result.current.selectedCalendars).toEqual(['primary'])
    await act(async () => { expect(await result.current.selectCalendars([school, 'primary'])).toBe(true) })
    expect(mock.fetcher.mock.calls.at(-1)?.[0]).toMatch(/calendars=.*/)
    expect(JSON.parse(localStorage.getItem(`runflex.calendar-selection.${key}`)!)).toEqual([school, 'primary'])
    const applied = dispatch.mock.calls.length
    mock.fail(502, 'provider-unavailable')
    await act(async () => { expect(await result.current.selectCalendars(['primary'])).toBe(false) })
    expect(result.current.problemDetail).toBe('server')
    expect(result.current.freshness).toBe('stale')
    expect(result.current.lastSync).toBe(now)
    expect(result.current.selectedCalendars).toEqual([school, 'primary'])
    expect(dispatch).toHaveBeenCalledTimes(applied)
  })

  it('allows a read-only preview after a switch and blocks publication until the new account is explicitly opened', async () => {
    const mock = mockCalendar(otherAccount)
    const dispatch = vi.fn()
    const { result } = renderHook(() => useCalendar(true, dispatch, zone, key))
    await waitFor(() => expect(result.current.mismatched).toBe(true))
    await act(async () => { expect(await result.current.sync(false, true)).toBe(false) })
    expect(mock.fetcher.mock.calls.some(([url]) => url.startsWith('/api/calendar/events'))).toBe(false)
    await act(async () => { expect(await result.current.preview()).toBe(true) })
    expect(result.current.snapshot?.key).toBe(otherAccount)
    expect(dispatch).not.toHaveBeenCalled()
    await act(async () => { expect(await result.current.sync(true, true)).toBe(true) })
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'calendar-snapshot', key: otherAccount, enter: true })
  })

  it('keeps valid cached times when offline and identifies revoked permission as a reconnect problem', async () => {
    const mock = mockCalendar(key)
    const dispatch = vi.fn()
    const { result } = renderHook(() => useCalendar(true, dispatch, zone, key))
    await waitFor(() => expect(result.current.freshness).toBe('current'))
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await act(async () => { expect(await result.current.sync(false, true)).toBe(false) })
    expect(result.current.problemDetail).toBe('offline')
    expect(result.current.lastSync).toBe(now)
    online.mockReturnValue(true)
    mock.fail(401, 'permission')
    await act(async () => { expect(await result.current.sync(false, true)).toBe(false) })
    expect(result.current.problemDetail).toBe('permission')
    expect(result.current.status?.calendarConnected).toBe(false)
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})
