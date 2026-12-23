import { useCallback, useEffect, useRef, useState } from 'react'
import { zonedToInstant } from '../../core/time'
import type { CalendarEvent, Lang } from '../../core/types'
import { calendarWeek } from '../../data/scenarios'
import type { WorkspaceAction } from './workspace'

interface IntegrationStatus {
  calendarConfigured: boolean
  calendarConnected: boolean
  aiConfigured: boolean
  calendarKey?: string
  calendarSelectionAvailable?: boolean
}

interface CalendarPoint { value: string; zone?: string }
interface Block { id: string; start: CalendarPoint; end: CalendarPoint; status: CalendarEvent['status'] }
interface Snapshot { calendarKey: string; contextKey?: string; fetchedAt: number; from: number; to: number; blocks: Block[] }
export interface CalendarChoice { key: string; label: string; primary: boolean }
interface Catalog { calendarKey: string; calendars: CalendarChoice[] }
export type CalendarProblem = 'expired' | 'permission' | 'offline' | 'server' | 'calendar-access' | 'calendar-scope' | 'account-switch' | 'connection'
type CalendarFreshness = 'offline' | 'switching' | 'checking' | 'stale' | 'unverified' | 'current'

const MAX_SYNC_AGE = 2 * 60_000
const CALENDAR_TIMEOUT = 16_000
const DEFAULT_SELECTION = ['primary']
const selectionKey = (key: string) => `runflex.calendar-selection.${key}`
const validChoice = (key: string) => key === 'primary' || /^[a-f0-9]{24}$/.test(key)

function readSelection(key: string | undefined): string[] {
  if (!key) return DEFAULT_SELECTION
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(selectionKey(key)) ?? 'null')
    return Array.isArray(saved) && saved.length > 0 && saved.length <= 20 && saved.every((id) => typeof id === 'string' && validChoice(id))
      ? [...new Set(saved)].sort() : DEFAULT_SELECTION
  } catch { return DEFAULT_SELECTION }
}

export function calendarProblemText(problem: CalendarProblem, lang: Lang) {
  const copy = {
    expired: ['연결 세션이 만료됐어요. Google 계정을 다시 연결해 주세요.', 'The connection session expired. Reconnect Google Calendar.'],
    permission: ['Google 일정 읽기 권한을 확인할 수 없어요. 읽기 권한을 허용해 다시 연결해 주세요.', 'Google Calendar read access is no longer available. Reconnect and grant read access.'],
    offline: ['오프라인이에요. 인터넷에 연결한 뒤 일정을 다시 확인해 주세요.', 'You’re offline. Reconnect to the internet and check the calendar again.'],
    server: ['최신 일정을 가져오지 못했어요. 잠시 후 다시 확인해 주세요.', 'The calendar service is unavailable. Check for changes again shortly.'],
    'calendar-access': ['선택한 캘린더를 읽을 수 없어요. 목록을 새로 불러와 읽을 캘린더를 다시 선택해 주세요.', 'A selected calendar is unavailable. Refresh the list and choose the calendars to use.'],
    'calendar-scope': ['다른 캘린더를 읽으려면 Google 계정을 다시 연결해 캘린더 목록 권한을 허용해 주세요.', 'Reconnect Google Calendar and grant access to the calendar list to use other calendars.'],
    'account-switch': ['다른 Google 계정이 연결됐어요. 캘린더 설정에서 이 계정의 계획을 열어 주세요.', 'A different Google account is connected. Open its plan from Calendar settings.'],
    connection: ['Google 캘린더를 연결하지 못했어요. 다시 연결해 주세요.', 'Could not connect Google Calendar. Try connecting again.'],
  } as const
  return copy[problem][lang === 'ko' ? 0 : 1]
}

export class IntegrationError extends Error {
  constructor(readonly status: number, readonly code?: string) { super('Integration request failed') }
}

export async function integrationJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => undefined)
    throw new IntegrationError(response.status, typeof body?.error === 'string' ? body.error : undefined)
  }
  return response.json() as Promise<T>
}

function toInstant(point: CalendarPoint, browserZone: string): number {
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(point.value)) return Date.parse(point.value)
  const local = /^(\d{4}-\d{2}-\d{2})(?:T(\d\d):(\d\d):(\d\d)(\.\d+)?)?$/.exec(point.value)
  if (!local) return NaN
  const calendarDate = Date.parse(`${local[1]}T00:00:00Z`)
  if (!Number.isFinite(calendarDate) || new Date(calendarDate).toISOString().slice(0, 10) !== local[1] ||
    Number(local[2]) > 23 || Number(local[3]) > 59 || Number(local[4]) > 59) return NaN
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

function classifyProblem(error: unknown): CalendarProblem {
  if (navigator.onLine === false) return 'offline'
  if (error instanceof IntegrationError) {
    if (error.code === 'permission') return 'permission'
    if (error.status === 401) return 'expired'
    if (error.code === 'calendar-access' || error.code === 'calendar-scope') return error.code
  }
  return 'server'
}

export function useCalendar(active: boolean, dispatch: (action: WorkspaceAction) => void, homeZone?: string, activeKey?: string) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [problemDetail, setProblem] = useState<CalendarProblem | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [snapshot, setSnapshot] = useState<(Extract<WorkspaceAction, { type: 'calendar-snapshot' }> & { contextKey?: string }) | null>(null)
  const [calendars, setCalendars] = useState<CalendarChoice[] | null>(null)
  const [catalogProblem, setCatalogProblem] = useState<CalendarProblem | null>(null)
  const [selectedCalendars, setSelectedCalendars] = useState<string[]>(DEFAULT_SELECTION)
  const [catalogBusy, setCatalogBusy] = useState(false)
  const received = useRef<{ key: string; promise: Promise<Snapshot> } | null>(null)
  const connectionEpoch = useRef(0)
  const switchingRef = useRef(false)
  const choosing = useRef(false)
  const connection = useRef<IntegrationStatus | null>(null)
  const selection = useRef<string[]>(DEFAULT_SELECTION)
  const config = useRef({ active, activeKey, homeZone, dispatch })
  config.current = { active, activeKey, homeZone, dispatch }
  const mismatched = Boolean(active && activeKey && status?.calendarKey && activeKey !== status.calendarKey)

  const installStatus = useCallback((info: IntegrationStatus) => {
    connection.current = info
    setStatus(info)
    selection.current = readSelection(info.calendarKey)
    setSelectedCalendars(selection.current)
  }, [])

  const read = useCallback(async (publish: boolean, enter: boolean, fresh: boolean, requestedCalendars = selection.current): Promise<boolean> => {
    if (switchingRef.current || (publish && choosing.current && requestedCalendars === selection.current)) return false
    if (navigator.onLine === false) { setProblem('offline'); return false }
    const expected = connection.current?.calendarKey
    if (publish && !enter && config.current.active && config.current.activeKey && expected && config.current.activeKey !== expected) {
      setProblem('account-switch')
      return false
    }
    const epoch = connectionEpoch.current
    const zone = config.current.homeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
    const { from, to } = calendarWeek(Date.now(), zone)
    const key = [from, to, ...requestedCalendars].join(':')
    let requested = !fresh && received.current?.key === key ? received.current : null
    if (!requested) {
      const query = new URLSearchParams({ from: String(from), to: String(to) })
      if (fresh) query.set('fresh', '1')
      if (requestedCalendars.length !== 1 || requestedCalendars[0] !== 'primary') query.set('calendars', requestedCalendars.join(','))
      requested = { key, promise: integrationJson<Snapshot>(`/api/calendar/events?${query}`, { signal: AbortSignal.timeout(CALENDAR_TIMEOUT) }) }
      received.current = requested
    }
    setSyncing(true)
    try {
      const result = await requested.promise
      if (connectionEpoch.current !== epoch || received.current !== requested) return false
      const actual = calendarWeek(result.fetchedAt, zone)
      if (result.from !== actual.from || result.to !== actual.to || result.from !== from || result.to !== to) throw new Error('Calendar week changed during sync')
      if ((expected && result.calendarKey !== expected) || (publish && !enter && config.current.active &&
        config.current.activeKey && result.calendarKey !== config.current.activeKey)) {
        setProblem('account-switch')
        return false
      }
      const events = calendarEvents(result.blocks, zone)
      const action = { type: 'calendar-snapshot' as const, key: result.calendarKey, zone, now: result.fetchedAt, events, enter }
      setSnapshot({ ...action, contextKey: result.contextKey })
      if (publish) config.current.dispatch(action)
      if (config.current.active && config.current.activeKey && result.calendarKey !== config.current.activeKey && !enter) setProblem('account-switch')
      else setProblem(null)
      setClock(Date.now())
      return true
    } catch (error) {
      if (connectionEpoch.current !== epoch || received.current !== requested) return false
      const detail = classifyProblem(error)
      if (detail === 'expired' || detail === 'permission') installStatus({ calendarConfigured: true, calendarConnected: false, aiConfigured: Boolean(connection.current?.aiConfigured) })
      setProblem(detail)
      return false
    } finally {
      if (received.current === requested) {
        received.current = null
        setSyncing(false)
      }
    }
  }, [installStatus])

  const sync = useCallback((enter = false, fresh = false) => read(true, enter, fresh), [read])
  const preview = useCallback(() => read(false, false, true), [read])

  async function retryConnection() {
    if (switchingRef.current) return
    try {
      const info = await integrationJson<IntegrationStatus>('/api/integrations', { signal: AbortSignal.timeout(CALENDAR_TIMEOUT) })
      if (switchingRef.current) return
      if (connection.current?.calendarKey !== info.calendarKey) {
        connectionEpoch.current++
        received.current = null
        setCalendars(null)
        setCatalogProblem(null)
        setCatalogBusy(false)
        setSyncing(false)
        setSnapshot(null)
      }
      installStatus(info)
      if (info.calendarConnected) {
        if (config.current.active && config.current.activeKey === info.calendarKey) await sync(false, true)
        else await preview()
      } else setProblem(config.current.active ? 'expired' : null)
    } catch (error) { setProblem(classifyProblem(error)) }
  }

  const refreshCalendars = useCallback(async (fresh = false) => {
    if (switchingRef.current || !connection.current?.calendarSelectionAvailable) return
    const epoch = connectionEpoch.current
    const expected = connection.current.calendarKey
    setCatalogBusy(true)
    try {
      const list = await integrationJson<Catalog>(`/api/calendar/calendars${fresh ? '?fresh=1' : ''}`, { signal: AbortSignal.timeout(CALENDAR_TIMEOUT) })
      if (connectionEpoch.current !== epoch) return
      if (expected && list.calendarKey !== expected) { setCatalogProblem('account-switch'); return }
      setCalendars(list.calendars)
      setCatalogProblem(null)
    } catch (error) {
      if (connectionEpoch.current === epoch) setCatalogProblem(classifyProblem(error))
    } finally {
      if (connectionEpoch.current === epoch) setCatalogBusy(false)
    }
  }, [])

  async function selectCalendars(keys: string[]) {
    const next = [...new Set(keys)].sort()
    if (!next.length || next.length > 20 || next.some((key) => !validChoice(key)) || switchingRef.current || choosing.current) return false
    choosing.current = true
    const publish = config.current.active && (!config.current.activeKey || config.current.activeKey === connection.current?.calendarKey)
    try {
      if (!await read(publish, false, true, next)) return false
      const key = connection.current?.calendarKey
      if (key) {
        try { localStorage.setItem(selectionKey(key), JSON.stringify(next)) } catch { /* Selection still applies to this tab. */ }
      }
      selection.current = next
      setSelectedCalendars(next)
      return true
    } finally { choosing.current = false }
  }

  useEffect(() => {
    const controller = new AbortController()
    const location = new URL(window.location.href)
    const callback = location.searchParams.get('calendar')
    integrationJson<IntegrationStatus>('/api/integrations', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CALENDAR_TIMEOUT)]) }).then((info) => {
      if (controller.signal.aborted) return
      installStatus(info)
      if (callback === 'connected' && info.calendarConnected && (!config.current.active || config.current.activeKey !== info.calendarKey)) void preview()
      if (callback === 'error') setProblem('connection')
      else if (!info.calendarConnected && (config.current.active || callback === 'connected')) setProblem('expired')
      if (callback) {
        location.searchParams.delete('calendar')
        window.history.replaceState(null, '', location)
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setProblem(navigator.onLine === false ? 'offline' : 'server')
      }
    })
    return () => controller.abort()
  }, [installStatus, preview])

  useEffect(() => {
    if (!active || !status?.calendarConnected || mismatched) return
    const refresh = () => { if (document.visibilityState !== 'hidden') void sync() }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [active, mismatched, status?.calendarConnected, status?.calendarKey, sync])

  useEffect(() => {
    const update = () => { setOnline(navigator.onLine); setClock(Date.now()) }
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    const timer = window.setInterval(update, 30_000)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); window.clearInterval(timer) }
  }, [])

  useEffect(() => {
    if (status?.calendarConnected && status.calendarSelectionAvailable) void refreshCalendars()
  }, [refreshCalendars, status?.calendarConnected, status?.calendarKey, status?.calendarSelectionAvailable])

  function beginSwitch() {
    switchingRef.current = true
    connectionEpoch.current++
    received.current = null
    setSyncing(false)
    setCatalogBusy(false)
    setSwitching(true)
    setProblem(null)
  }

  function finishSwitch() {
    switchingRef.current = false
    setSwitching(false)
  }

  async function connect(replace = false) {
    if (switchingRef.current) return
    beginSwitch()
    try {
      const result = await integrationJson<{ url: string }>(`/api/calendar/connect${replace ? '?switch=1' : ''}`, { method: 'POST', signal: AbortSignal.timeout(CALENDAR_TIMEOUT) })
      window.location.assign(result.url)
    } catch (error) {
      setProblem(navigator.onLine === false ? 'offline' : classifyProblem(error) === 'server' ? 'server' : 'connection')
      finishSwitch()
    }
  }

  async function disconnect() {
    if (switchingRef.current) return
    beginSwitch()
    try {
      await integrationJson('/api/calendar/disconnect', { method: 'POST', signal: AbortSignal.timeout(CALENDAR_TIMEOUT) })
      installStatus({ calendarConfigured: Boolean(connection.current?.calendarConfigured), calendarConnected: false, aiConfigured: Boolean(connection.current?.aiConfigured) })
      setSnapshot(null)
      setCalendars(null)
      setCatalogProblem(null)
      dispatch({ type: 'leave-calendar' })
    } catch (error) { setProblem(classifyProblem(error)) }
    finally { finishSwitch() }
  }

  const lastSync = snapshot?.now ?? null
  const detail = problemDetail ?? (mismatched ? 'account-switch' : null)
  const problem = detail === 'connection' || detail === 'expired' || detail === 'permission' ? 'connection' : detail ? 'sync' : null
  const freshness: CalendarFreshness = !online ? 'offline' : switching ? 'switching' : syncing ? 'checking' : detail ? 'stale' :
    lastSync === null ? 'unverified' : clock - lastSync > MAX_SYNC_AGE ? 'stale' : 'current'

  return { status, active, problem, problemDetail: detail, switching, mismatched, freshness, syncing, lastSync, snapshot, sync, preview, retryConnection, connect, disconnect,
    calendars, catalogBusy, catalogProblem, refreshCalendars, selectedCalendars, selectCalendars }
}
