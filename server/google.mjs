import { createHash, randomBytes } from 'node:crypto'

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned.readonly'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const CALENDAR_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const EVENT_FIELDS = 'nextPageToken,timeZone,items(id,status,transparency,start(date,dateTime,timeZone),end(date,dateTime,timeZone),attendees(self,responseStatus))'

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
    id: createHash('sha256').update(event.id).digest('hex').slice(0, 24),
    start: intervalPoint(event.start, calendarZone),
    end: intervalPoint(event.end, calendarZone),
    status: event.status === 'tentative' || answer === 'tentative' || answer === 'needsAction' ? 'tentative' : 'busy',
  }
}

export function googleClient({ clientId, clientSecret, redirectUri }, fetcher, now) {
  const credentials = { client_id: clientId, client_secret: clientSecret }
  async function token(parameters, previousRefreshToken) {
    const result = await apiJson(await postForm(fetcher, TOKEN_URL, { ...credentials, ...parameters }))
    if (typeof result.access_token !== 'string' || !Number.isFinite(result.expires_in)) throw new ProviderError(502)
    if (result.scope && !result.scope.split(/\s+/).includes(CALENDAR_SCOPE)) throw new ProviderError(403)
    return {
      access: result.access_token,
      refresh: result.refresh_token || previousRefreshToken,
      expires: now() + result.expires_in * 1000,
    }
  }

  return {
    authorization() {
      const state = randomBytes(32).toString('base64url')
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const url = new URL(AUTH_URL)
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: CALENDAR_SCOPE,
        access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
      })
      return { state, verifier, url: url.href }
    },
    exchange: (code, verifier) => token({ code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    refresh: (refreshToken) => token({ refresh_token: refreshToken, grant_type: 'refresh_token' }, refreshToken),
    async revoke(value) {
      await postForm(fetcher, REVOKE_URL, { token: value })
    },
    async blocks(accessToken, from, to) {
      const blocks = new Map()
      const url = new URL(CALENDAR_URL)
      url.search = new URLSearchParams({
        timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(),
        singleEvents: 'true', showDeleted: 'false', maxResults: '250', fields: EVENT_FIELDS,
      })
      for (let page = 0; page < 20; page++) {
        const data = await apiJson(await fetcher(url.href, {
          headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000),
        }))
        for (const event of data.items ?? []) {
          const block = toCalendarBlock(event, data.timeZone)
          if (block) blocks.set(block.id, block)
        }
        if (!data.nextPageToken) return [...blocks.values()]
        url.searchParams.set('pageToken', data.nextPageToken)
      }
      throw new ProviderError(502)
    },
  }
}
