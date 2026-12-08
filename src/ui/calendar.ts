import { useCallback, useEffect, useRef, useState } from 'react'
import { zonedToInstant } from '../core/time'
import type { CalendarEvent } from '../core/types'
import { calendarWeek } from '../data/scenarios'
import type { WorkspaceAction } from './workspace'

interface IntegrationStatus {
  calendarConfigured: boolean
  calendarConnected: boolean
  aiConfigured: boolean
}

interface CalendarPoint { value: string; zone?: string }
interface Block { id: string; start: CalendarPoint; end: CalendarPoint; status: CalendarEvent['status'] }
interface Snapshot { calendarKey: string; fetchedAt: number; from: number; to: number; blocks: Block[] }

export class IntegrationError extends Error {
  constructor(readonly status: number) { super('Integration request failed') }
}

export async function integrationJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init })
  if (!response.ok) throw new IntegrationError(response.status)
  return response.json() as Promise<T>
}

function toInstant(point: CalendarPoint, browserZone: string): number {
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(point.value)) return Date.parse(point.value)
  const local = /^(\d{4}-\d{2}-\d{2})(?:T(\d\d):(\d\d):(\d\d)(\.\d+)?)?$/.exec(point.value)
  if (!local) return NaN
  const minute = (Number(local[2]) || 0) * 60 + (Number(local[3]) || 0)
  const seconds = Number((local[4] ?? '0') + (local[5] ?? ''))
  return zonedToInstant(local[1]!, minute, point.zone || browserZone) + seconds * 1000
}

export function calendarEvents(blocks: Block[], browserZone: string): CalendarEvent[] {
  return blocks.map((block) => {
    const start = toInstant(block.start, browserZone)
    const end = toInstant(block.end, browserZone)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || !['busy', 'tentative'].includes(block.status)) {
      throw new Error('Invalid calendar block')
    }
    const title = block.status === 'busy' ? { en: 'Calendar event', ko: '캘린더 일정' } : { en: 'Tentative calendar event', ko: '미정 캘린더 일정' }
    return { id: block.id, start, end, status: block.status, title }
  }).sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id))
}

export function useCalendar(active: boolean, dispatch: (action: WorkspaceAction) => void) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [problem, setProblem] = useState<'connection' | 'sync' | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [lastSync, setLastSync] = useState<number | null>(null)
  const received = useRef<Promise<Snapshot> | null>(null)
  const connectionEpoch = useRef(0)
  const dispatchRef = useRef(dispatch)
  dispatchRef.current = dispatch

  const sync = useCallback(async (enter = false, fresh = false): Promise<boolean> => {
    const epoch = connectionEpoch.current
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const { from, to } = calendarWeek(Date.now(), zone)
    const inFlight = received.current
    if (fresh && inFlight) {
      await inFlight.catch(() => undefined)
      if (connectionEpoch.current !== epoch) return false
    }
    let requested = fresh ? null : inFlight
    if (!requested) {
      const query = new URLSearchParams({ from: String(from), to: String(to) })
      if (fresh) query.set('fresh', '1')
      requested = integrationJson<Snapshot>(`/api/calendar/events?${query}`)
      received.current = requested
    }
    setSyncing(true)
    try {
      const result = await requested
      if (connectionEpoch.current !== epoch) return false
      const actual = calendarWeek(result.fetchedAt, zone)
      if (result.from !== actual.from || result.to !== actual.to) throw new Error('Calendar week changed during sync')
      const events = calendarEvents(result.blocks, zone)
      dispatchRef.current({ type: 'calendar-snapshot', key: result.calendarKey, zone, now: result.fetchedAt, events, enter })
      setLastSync(result.fetchedAt)
      setProblem(null)
      return true
    } catch (error) {
      if (connectionEpoch.current !== epoch) return false
      if (error instanceof IntegrationError && error.status === 401) {
        setStatus((old) => old && { ...old, calendarConnected: false })
        dispatchRef.current({ type: 'leave-calendar' })
        setProblem('connection')
      } else {
        setProblem('sync')
      }
      return false
    } finally {
      if (received.current === requested) {
        received.current = null
        setSyncing(false)
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const location = new URL(window.location.href)
    const callback = location.searchParams.get('calendar')
    integrationJson<IntegrationStatus>('/api/integrations', { signal: controller.signal }).then((info) => {
      if (controller.signal.aborted) return
      setStatus(info)
      if (callback === 'connected' && info.calendarConnected) void sync(true)
      if (callback === 'error' || (callback === 'connected' && !info.calendarConnected)) setProblem('connection')
      if (!info.calendarConnected) dispatchRef.current({ type: 'leave-calendar' })
      if (callback) {
        location.searchParams.delete('calendar')
        window.history.replaceState(null, '', location)
      }
    }).catch(() => {
      if (!controller.signal.aborted) setStatus({ calendarConfigured: false, calendarConnected: false, aiConfigured: false })
    })
    return () => controller.abort()
  }, [sync])

  useEffect(() => {
    if (!active || !status?.calendarConnected) return
    const refresh = () => { if (document.visibilityState !== 'hidden') void sync() }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [active, status?.calendarConnected, sync])

  async function connect() {
    try {
      setProblem(null)
      const result = await integrationJson<{ url: string }>('/api/calendar/connect', { method: 'POST' })
      window.location.assign(result.url)
    } catch { setProblem('connection') }
  }

  async function disconnect() {
    try {
      await integrationJson('/api/calendar/disconnect', { method: 'POST' })
      connectionEpoch.current++
      received.current = null
      setSyncing(false)
      setStatus((old) => old && { ...old, calendarConnected: false })
      setLastSync(null)
      setProblem(null)
      dispatch({ type: 'leave-calendar' })
    } catch { setProblem('connection') }
  }

  return { status, active, problem, syncing, lastSync, sync, connect, disconnect }
}
