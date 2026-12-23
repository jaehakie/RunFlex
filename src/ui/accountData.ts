import { WORKSPACE_KEY } from './workspace'

export const accountKeys = [WORKSPACE_KEY, 'runflex.trip', 'runflex.trips'] as const
export type AccountData = Partial<Record<typeof accountKeys[number], string>>
export interface AccountUser { id: string; handle: string }
export interface AccountHead { revision: number; updated: number | null; data: AccountData | null }
export interface AccountCache { saved: AccountData; base: AccountHead; importDecided: boolean }
export type PlanStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const blankHead: AccountHead = { revision: 0, updated: null, data: null }
export const accountMarker = 'runflex.account.active'
const cacheKey = (id: string) => `runflex.account.cache.${id}`
const backupKey = (id: string) => `runflex.account.backup.${id}`

function read(key: string) {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}

export function rememberedUser(): AccountUser | null {
  const value = read(accountMarker)
  return value && typeof value.id === 'string' && /^[a-f0-9]{32}$/.test(value.id) && typeof value.handle === 'string' ? value : null
}

export function savedDevice(id: string): AccountCache | null {
  const value = read(cacheKey(id))
  return value && typeof value.saved === 'object' && value.saved && Number.isInteger(value.base?.revision) &&
    typeof value.importDecided === 'boolean' ? value : null
}

export function saveDevice(id: string, cache: AccountCache) { localStorage.setItem(cacheKey(id), JSON.stringify(cache)) }
export function saveDeviceBackup(id: string, data: AccountData) { localStorage.setItem(backupKey(id), JSON.stringify(data)) }
export function savedBackup(id: string): AccountData | null { return read(backupKey(id)) }

export function clearDevice(id: string) {
  localStorage.removeItem(cacheKey(id))
  localStorage.removeItem(backupKey(id))
  localStorage.removeItem(`runflex.push.${id}`)
}

export function deviceData(storage: Pick<Storage, 'getItem'> = localStorage): AccountData {
  return Object.fromEntries(accountKeys.flatMap((key) => {
    try {
      const value = storage.getItem(key)
      return value === null ? [] : [[key, value]]
    } catch { return [] }
  }))
}

function json(value: string | undefined) {
  try { return JSON.parse(value ?? 'null') } catch { return null }
}

/** A trailing clock observation can be replayed on this device. Earlier observations are needed by user decisions. */
export function syncData(data: AccountData | null): AccountData {
  const copy = { ...data }
  const workspace = json(copy[WORKSPACE_KEY])
  if (workspace?.version === 1 && workspace.sessions) {
    for (const session of Object.values(workspace.sessions)) {
      const actions = (session as { actions?: { type?: string; events?: unknown }[] } | undefined)?.actions
      if (!Array.isArray(actions)) continue
      while (actions.at(-1)?.type === 'sync-calendar' && actions.at(-1)?.events === undefined) actions.pop()
    }
    copy[WORKSPACE_KEY] = JSON.stringify(workspace)
  }
  return Object.fromEntries(Object.entries(copy).sort(([a], [b]) => a.localeCompare(b)))
}

export const sameAccountData = (a: AccountData | null, b: AccountData | null) => JSON.stringify(syncData(a)) === JSON.stringify(syncData(b))

export function hasGuestData(data: AccountData): boolean {
  const workspace = json(data[WORKSPACE_KEY])
  return Boolean(data['runflex.trip'] || data['runflex.trips'] || workspace?.personalId || workspace?.race || Object.keys(workspace?.raceDays ?? {}).length ||
    (workspace?.sessions && Object.values(workspace.sessions).some((value) => {
      const row = value as { actions?: unknown[]; starter?: unknown; calendar?: unknown } | undefined
      return row?.starter || row?.calendar || row?.actions?.length
    })))
}

/** Safe import preserves complete journals and refuses to combine competing decisions for the same week. */
export function mergeGuestData(account: AccountData, guest: AccountData): AccountData | null {
  const base = syncData(account)
  const incoming = syncData(guest)
  if (!hasGuestData(base)) return incoming
  const merged = { ...incoming, ...base }
  for (const key of ['runflex.trip', 'runflex.trips'] as const) {
    if (base[key] && incoming[key] && base[key] !== incoming[key]) return null
  }
  const saved = json(base[WORKSPACE_KEY])
  const local = json(incoming[WORKSPACE_KEY])
  if (saved?.sessions && local?.sessions) {
    const sessions = { ...saved.sessions }
    for (const [id, entry] of Object.entries(local.sessions)) {
      if (Object.hasOwn(sessions, id) && JSON.stringify(sessions[id]) !== JSON.stringify(entry)) return null
      sessions[id] = entry
    }
    const raceDays = { ...saved.raceDays }
    for (const [key, entry] of Object.entries(local.raceDays ?? {})) {
      if (Object.hasOwn(raceDays, key) && JSON.stringify(raceDays[key]) !== JSON.stringify(entry)) return null
      Object.defineProperty(raceDays, key, { value: entry, enumerable: true, configurable: true })
    }
    const active = !saved.personalId && local.personalId ? local : saved
    merged[WORKSPACE_KEY] = JSON.stringify({ ...active, sessions, ...(Object.keys(raceDays).length && { raceDays }) })
  }
  return merged
}
