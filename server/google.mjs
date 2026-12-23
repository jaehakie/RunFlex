import { createHash, randomBytes } from 'node:crypto'

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly'
export const CALENDAR_LIST_SCOPE = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'
const LEGACY_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned.readonly'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USER_INFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const EVENT_FIELDS = 'nextPageToken,timeZone,items(id,iCalUID,recurringEventId,originalStartTime(date,dateTime,timeZone),status,transparency,start(date,dateTime,timeZone),end(date,dateTime,timeZone),attendees(self,responseStatus))'
const CONTEXT_FIELDS = 'id,summary,status,transparency,start(date,dateTime,timeZone),end(date,dateTime,timeZone),attendees(self,responseStatus)'
const LIST_FIELDS = 'nextPageToken,items(id,summary,summaryOverride,primary,accessRole,timeZone)'
const LIST_ROLES = new Set(['owner', 'writer', 'reader'])
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24)

export class ProviderError extends Error {
  constructor(status) {
    super('Provider request failed')
    this.status = status
  }
}

const apiJson = async (response) => {
  if (!response.ok) throw new ProviderError(response.status)
  return response.json()
}

const postForm = (fetcher, url, parameters) => fetcher(url, {
  method: 'POST', body: new URLSearchParams(parameters), signal: AbortSignal.timeout(10_000),
})

const validDate = (date) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = Date.parse(date + 'T00:00:00Z')
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date
}

const includesTimeZone = /(Z|[+-]\d{2}:\d{2})$/i

function validZone(zone) {
  if (typeof zone !== 'string') return false
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true } catch { return false }
}

function intervalPoint(value, calendarZone) {
  if (validDate(value?.date) && validZone(calendarZone)) return { value: value.date, zone: calendarZone }
  const time = value?.dateTime
  if (typeof time === 'string' && time.length <= 40 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(time)) {
    if (includesTimeZone.test(time) && Number.isFinite(Date.parse(time))) return { value: time }
    if (validZone(value.timeZone) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(time)) {
      return { value: time, zone: value.timeZone }
    }
  }
  throw new ProviderError(502)
}

export function toCalendarBlock(event, calendarZone) {
  const answer = event.attendees?.find((a) => a.self)?.responseStatus
  if (event.status === 'cancelled' || event.transparency === 'transparent' || answer === 'declined') return null
  if (typeof event.id !== 'string') throw new ProviderError(502)
  return {
    id: hash(event.id),
    start: intervalPoint(event.start, calendarZone),
    end: intervalPoint(event.end, calendarZone),
    status: event.status === 'tentative' || answer === 'tentative' || answer === 'needsAction' ? 'tentative' : 'busy',
  }
}

function pointKey(point) {
  return point.zone ? `${point.value}/${point.zone}` : String(Date.parse(point.value))
}

function windowKey(block) {
  return JSON.stringify([pointKey(block.start), pointKey(block.end)])
}

function mergeBlocks(entries) {
  const grouped = new Map()
  for (const { event, calendar, block } of entries) {
    const original = event.originalStartTime ? pointKey(intervalPoint(event.originalStartTime, calendar.zone)) :
      event.recurringEventId ? pointKey(block.start) : null
    const logical = JSON.stringify(event.iCalUID ? ['ical', event.iCalUID, original] : ['calendar', calendar.id, event.id])
    const window = windowKey(block)
    if (!grouped.has(logical)) grouped.set(logical, new Map())
    const windows = grouped.get(logical)
    const prior = windows.get(window)
    if (!prior || block.status === 'busy') windows.set(window, { block, calendarId: calendar.id, zone: calendar.zone, eventId: event.id })
  }
  const blocks = []
  const references = new Map()
  for (const [logical, windows] of grouped) {
    for (const [window, { block, ...reference }] of windows) {
      const id = hash(windows.size > 1 ? `${logical}/${window}` : logical)
      blocks.push({ ...block, id })
      references.set(id, { ...reference, window, status: block.status })
    }
  }
  return { blocks, references }
}

const calendarCategories = [
  ['exam', /시험|중간고사|기말고사|\b(?:exam|finals)\b/i],
  ['work', /회의|근무|출근|\b(?:meeting|shift|work)\b/i],
  ['travel', /여행|비행|항공편|출장|\b(?:flight|travel|trip)\b/i],
]

export function googleClient({ clientId, clientSecret, redirectUri }, fetcher, now) {
  const credentials = { client_id: clientId, client_secret: clientSecret }
  async function token(parameters, previous) {
    const result = await apiJson(await postForm(fetcher, TOKEN_URL, { ...credentials, ...parameters }))
    if (typeof result.access_token !== 'string' || !Number.isFinite(result.expires_in)) throw new ProviderError(502)
    const scopes = result.scope?.split(/\s+/)
    if (scopes && !scopes.includes(CALENDAR_SCOPE) && !scopes.includes(LEGACY_SCOPE)) throw new ProviderError(403)
    return {
      access: result.access_token,
      refresh: result.refresh_token || previous?.refresh,
      expires: now() + result.expires_in * 1000,
      canSelect: scopes ? scopes.includes(CALENDAR_SCOPE) && scopes.includes(CALENDAR_LIST_SCOPE) : previous ? Boolean(previous.canSelect) : true,
    }
  }

  async function listPages(url, accessToken) {
    const pages = []
    for (let page = 0; page < 20; page++) {
      const data = await apiJson(await fetcher(url.href, {
        headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000),
      }))
      if (!data || (data.items !== undefined && !Array.isArray(data.items))) throw new ProviderError(502)
      pages.push(data)
      if (!data.nextPageToken) return pages
      url.searchParams.set('pageToken', data.nextPageToken)
    }
    throw new ProviderError(502)
  }

  return {
    authorization() {
      const state = randomBytes(32).toString('base64url')
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const url = new URL(AUTH_URL)
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: `openid ${CALENDAR_SCOPE} ${CALENDAR_LIST_SCOPE}`,
        access_type: 'offline', prompt: 'select_account consent', state, code_challenge: challenge, code_challenge_method: 'S256',
      })
      return { state, verifier, url: url.href }
    },
    exchange: (code, verifier) => token({ code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    async subject(accessToken) {
      const { sub } = await apiJson(await fetcher(USER_INFO_URL, {
        headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000),
      }))
      if (typeof sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(sub)) throw new ProviderError(502)
      return sub
    },
    refresh: (previous) => token({ refresh_token: previous.refresh, grant_type: 'refresh_token' }, previous),
    async revoke(value) {
      await postForm(fetcher, REVOKE_URL, { token: value })
    },
    async calendars(accessToken, accountKey) {
      const url = new URL(`${CALENDAR_API}/users/me/calendarList`)
      url.search = new URLSearchParams({ maxResults: '250', minAccessRole: 'reader', fields: LIST_FIELDS })
      const calendars = new Map()
      for (const { items } of await listPages(url, accessToken)) {
        for (const entry of items ?? []) {
          const { id, primary, accessRole, timeZone: zone } = entry
          const label = entry.summaryOverride || entry.summary
          if (typeof id !== 'string' || !id || !LIST_ROLES.has(accessRole) || typeof label !== 'string' || !label.trim()) continue
          const key = primary ? 'primary' : hash(JSON.stringify([accountKey, id]))
          calendars.set(key, { id: primary ? 'primary' : id, key, label: label.trim().slice(0, 120), primary: primary === true, zone })
        }
      }
      return [...calendars.values()].sort((a, b) => Number(b.primary) - Number(a.primary) || a.label.localeCompare(b.label))
    },
    async blocks(accessToken, from, to, calendars = [{ id: 'primary' }]) {
      const pulls = await Promise.all(calendars.map(async (source) => {
        const url = new URL(`${CALENDAR_API}/calendars/${encodeURIComponent(source.id)}/events`)
        url.search = new URLSearchParams({
          timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(),
          singleEvents: 'true', showDeleted: 'false', maxResults: '250', fields: EVENT_FIELDS,
        })
        const entries = []
        for (const page of await listPages(url, accessToken)) {
          const calendar = { ...source, zone: page.timeZone ?? source.zone }
          for (const event of page.items ?? []) {
            const block = toCalendarBlock(event, calendar.zone)
            if (block) entries.push({ event, calendar, block })
          }
        }
        return entries
      }))
      return mergeBlocks(pulls.flat())
    },
    async contextTags(accessToken, reference) {
      const url = new URL(`${CALENDAR_API}/calendars/${encodeURIComponent(reference.calendarId)}/events/${encodeURIComponent(reference.eventId)}`)
      url.searchParams.set('fields', CONTEXT_FIELDS)
      const event = await apiJson(await fetcher(url.href, {
        headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(5000),
      }))
      if (event?.id !== reference.eventId || typeof event.summary !== 'string') return []
      const block = toCalendarBlock(event, reference.zone)
      if (!block || block.status !== reference.status || windowKey(block) !== reference.window) return []
      const title = event.summary.slice(0, 512)
      return calendarCategories.filter(([, pattern]) => pattern.test(title)).map(([tag]) => tag)
    },
  }
}
