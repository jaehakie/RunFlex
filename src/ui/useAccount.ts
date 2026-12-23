import { useEffect, useMemo, useRef, useState } from 'react'
import { accountKeys, accountMarker, clearDevice, deviceData, hasGuestData, mergeGuestData, rememberedUser,
  sameAccountData, saveDevice, saveDeviceBackup, savedBackup, savedDevice, syncData, type AccountData,
  type AccountHead, type AccountUser, type PlanStorage } from './accountData'

class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, readonly head?: AccountHead) { super(code) }
}

async function send<T>(path: string, method = 'GET', data?: unknown, accountId?: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  if (accountId) headers['X-RunFlex-Account'] = accountId
  const response = await fetch(`/api/account/${path}`, { method, headers, cache: 'no-store',
    body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(10_000) })
  const body = await response.json()
  if (!response.ok) throw new RequestError(response.status, body.error, body.head)
  return body as T
}

type SyncStatus = 'idle' | 'checking' | 'synced' | 'offline' | 'expired' | 'conflict' | 'error'

export function useAccount() {
  const [user, setUser] = useState(rememberedUser)
  const identity = useRef(user)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [status, setStatus] = useState<SyncStatus>('idle')
  const [problem, setProblem] = useState<string>()
  const [conflict, setConflict] = useState<AccountHead>()
  const [updated, setUpdated] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [epoch, remount] = useState(0)
  const [importRequired, setImportRequired] = useState(() => Boolean(user && savedDevice(user.id)?.importDecided === false))
  const timer = useRef<number | undefined>(undefined)
  const request = useRef<Promise<void> | undefined>(undefined)
  const conflictRef = useRef<AccountHead | undefined>(undefined)
  const waiting = useRef(false)
  const queueRef = useRef<() => void>(() => undefined)

  function setConflictState(next?: AccountHead) {
    conflictRef.current = next
    setConflict(next)
  }

  function switchTo(next: AccountUser | null) {
    window.clearTimeout(timer.current)
    if (identity.current?.id !== next?.id) {
      try { sessionStorage.removeItem('runflex.setup-draft') } catch { /* Draft storage is optional. */ }
    }
    identity.current = next
    if (next) localStorage.setItem(accountMarker, JSON.stringify(next))
    else localStorage.removeItem(accountMarker)
    setUser(next)
    setConflictState()
    setImportRequired(Boolean(next && savedDevice(next.id)?.importDecided === false))
    setUpdated(next ? savedDevice(next.id)?.base.updated ?? null : null)
  }

  function sync(prefer?: 'device' | 'cloud'): Promise<void> {
    if (request.current) {
      waiting.current = true
      return request.current
    }
    const active = identity.current
    const cached = active && savedDevice(active.id)
    if (!active || !cached?.importDecided || (conflictRef.current && !prefer)) return Promise.resolve()
    if (!navigator.onLine) { setStatus('offline'); return Promise.resolve() }
    setStatus('checking')
    setProblem(undefined)
    const run = (async () => {
      try {
        const local = syncData(cached.saved)
        const dirty = !sameAccountData(local, cached.base.data)
        const seen = conflictRef.current
        const remote = prefer === 'device' || (!prefer && dirty)
          ? await send<AccountHead>('workspace', 'PUT', { accountId: active.id, revision: prefer === 'device' ? seen!.revision : cached.base.revision, data: local })
          : await send<AccountHead>('workspace', 'GET', undefined, active.id)
        if (identity.current?.id !== active.id) return
        const latest = savedDevice(active.id) ?? cached
        const changedHere = !sameAccountData(latest.saved, cached.saved)
        let saved = latest.saved
        if (prefer === 'cloud') {
          saveDeviceBackup(active.id, latest.saved)
          saved = remote.data ?? {}
        } else if (!dirty && !changedHere && remote.revision !== cached.base.revision) {
          saved = remote.data ?? {}
        } else if (!dirty && changedHere && remote.revision !== cached.base.revision && !sameAccountData(latest.saved, remote.data)) {
          setConflictState(remote)
          setStatus('conflict')
          return
        }
        const replace = saved !== latest.saved
        saveDevice(active.id, { ...latest, saved, base: remote })
        setUpdated(remote.updated)
        setConflictState()
        setStatus('synced')
        if (replace) remount((count) => count + 1)
        if (!sameAccountData(saved, remote.data)) waiting.current = true
      } catch (err) {
        if (identity.current?.id !== active.id) return
        if (err instanceof RequestError && err.status === 409 && err.head) {
          setConflictState(err.head)
          setStatus('conflict')
        } else if (err instanceof RequestError && err.status === 401) setStatus('expired')
        else {
          setStatus(navigator.onLine ? 'error' : 'offline')
          if (err instanceof RequestError) setProblem(err.code)
        }
      } finally {
        request.current = undefined
        if (waiting.current) { waiting.current = false; queueRef.current() }
      }
    })()
    request.current = run
    return run
  }

  queueRef.current = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void sync() }, 700)
  }

  const storage = useMemo<PlanStorage>(() => {
    if (!user) return { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value), removeItem: (key) => localStorage.removeItem(key) }
    const id = user.id
    function write(key: string, value?: string) {
      if (!accountKeys.some((entry) => entry === key) || identity.current?.id !== id) return
      const cache = savedDevice(id)
      if (!cache) return
      const typed = key as keyof AccountData
      if (cache.saved[typed] === value) return
      const saved = { ...cache.saved }
      if (value === undefined) delete saved[typed]
      else saved[typed] = value
      saveDevice(id, { ...cache, saved })
      if (!sameAccountData(cache.saved, saved)) queueRef.current()
    }
    return {
      getItem: (key) => savedDevice(id)?.saved[key as keyof AccountData] ?? null,
      setItem: (key, value) => write(key, value),
      removeItem: (key) => write(key),
    }
  }, [user?.id])

  useEffect(() => {
    let live = true
    async function refresh() {
      if (!navigator.onLine) { if (identity.current) setStatus('offline'); return }
      try {
        const info = await send<{ configured: boolean; user: AccountUser | null }>('session')
        if (!live) return
        setConfigured(info.configured === true)
        if (identity.current && info.user?.id !== identity.current.id) { setStatus('expired'); return }
        if (!identity.current && info.user) {
          const next = info.user
          const remote = await send<AccountHead>('workspace', 'GET', undefined, next.id)
          if (!live || identity.current) return
          if (!savedDevice(next.id)) saveDevice(next.id, { saved: remote.data ?? {}, base: remote, importDecided: !hasGuestData(deviceData()) })
          switchTo(next)
        }
        if (identity.current) await sync()
      } catch {
        if (live) {
          setConfigured((value) => value ?? false)
          if (identity.current) setStatus(navigator.onLine ? 'error' : 'offline')
        }
      }
    }
    const offline = () => { if (identity.current) setStatus('offline') }
    const timerId = window.setInterval(() => { if (identity.current) void sync() }, 60_000)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    window.addEventListener('focus', refresh)
    void refresh()
    return () => {
      live = false
      window.clearInterval(timerId)
      window.clearTimeout(timer.current)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  async function authenticate(mode: 'register' | 'login', handle: string, password: string) {
    setBusy(true)
    setProblem(undefined)
    try {
      const { user: next, head } = await send<{ user: AccountUser; head: AccountHead }>(mode, 'POST', { handle, password })
      if (!savedDevice(next.id)) saveDevice(next.id, { saved: head.data ?? {}, base: head, importDecided: !hasGuestData(deviceData()) })
      switchTo(next)
      setConfigured(true)
      setStatus('idle')
      void sync()
      return true
    } catch (error) {
      setProblem(error instanceof RequestError ? error.code : 'network')
      return false
    } finally { setBusy(false) }
  }

  function decideImport(keep: boolean) {
    const active = identity.current
    const cache = active && savedDevice(active.id)
    if (!active || !cache) return
    try {
      const saved = keep ? mergeGuestData(cache.saved, deviceData()) : cache.saved
      if (!saved) { setProblem('import-conflict'); return }
      saveDevice(active.id, { ...cache, saved, importDecided: true })
      setImportRequired(false)
      setProblem(undefined)
      if (keep) remount((count) => count + 1)
      void sync()
    } catch { setProblem('storage') }
  }

  async function leave(mode: 'logout' | 'forget' | 'delete', password?: string) {
    if (busy) return false
    const active = identity.current
    setBusy(true)
    setProblem(undefined)
    try {
      if (!active) {
        for (const key of accountKeys) localStorage.removeItem(key)
        remount((count) => count + 1)
        return true
      }
      await request.current
      await send(mode === 'delete' ? 'delete' : 'logout', 'POST', mode === 'delete' ? { accountId: active.id, password } : undefined)
      if (mode !== 'logout') clearDevice(active.id)
      switchTo(null)
      setStatus('idle')
      return true
    } catch (error) {
      setProblem(error instanceof RequestError ? error.code : 'network')
      return false
    } finally { setBusy(false) }
  }

  async function verifyRestoreBase(): Promise<boolean> {
    const active = identity.current
    if (!active) return true
    await request.current
    if (!navigator.onLine || identity.current?.id !== active.id || conflictRef.current) return false
    try {
      const cached = savedDevice(active.id)
      if (!cached?.importDecided) return false
      const remote = await send<AccountHead>('workspace', 'GET', undefined, active.id)
      return identity.current?.id === active.id && !conflictRef.current && remote.revision === cached.base.revision
    } catch { return false }
  }

  return { user, configured, status, updated, problem, conflict, busy, importRequired, storage, epoch, authenticate,
    decideImport, sync, leave, verifyRestoreBase, backup: () => user ? savedBackup(user.id) : null }
}
