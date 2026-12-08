import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { createApi } from './api.mjs'
import { CALENDAR_SCOPE } from './google.mjs'

const origin = 'http://localhost:4174'
const now = Date.parse('2026-12-12T05:20:00Z')
const from = Date.parse('2026-12-06T15:00:00Z')
const to = Date.parse('2026-12-13T15:00:00Z')
const eventsPath = `/api/calendar/events?from=${from}&to=${to}`
const env = { RUNFLEX_ORIGIN: origin, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', OPENAI_API_KEY: 'test-key' }

async function request(api, path, { method = 'GET', cookie, body, requestOrigin = origin } = {}) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    method, url: path, headers: { origin: requestOrigin, cookie, 'content-type': 'application/json' },
  })
  const headers = new Map()
  let code
  let output
  const res = {
    setHeader(key, value) { headers.set(key.toLowerCase(), value) },
    writeHead(status, values = {}) {
      code = status
      Object.entries(values).forEach(([key, value]) => this.setHeader(key, value))
      return this
    },
    end(value) { output = value },
  }
  await api(req, res)
  return { code, headers, body: output ? JSON.parse(output) : null, cookie: headers.get('set-cookie')?.split(';')[0] }
}

function mockProviders({ clock = () => now } = {}) {
  const googleEvent = (id, fields = {}) => ({
    id, status: 'confirmed', start: { dateTime: '2026-12-12T15:00:00+09:00' }, end: { dateTime: '2026-12-12T17:00:00+09:00' },
    ...fields,
  })
  let output = 'Your schedule changed, so the long run moves to another slot.'
  const fetcher = vi.fn(async (url, opts) => {
    const target = new URL(url)
    if (target.pathname === '/token') {
      return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, scope: CALENDAR_SCOPE })
    }
    if (target.pathname === '/revoke') return new Response(null, { status: 200 })
    if (target.pathname.endsWith('/events')) {
      if (target.searchParams.has('pageToken')) {
        return Response.json({ timeZone: 'Asia/Seoul', items: [googleEvent('all-day', { start: { date: '2026-12-13' }, end: { date: '2026-12-14' } })] })
      }
      return Response.json({ timeZone: 'Asia/Seoul', nextPageToken: 'page-2', items: [
        googleEvent('private-event', { summary: 'Private', description: 'Do not export' }),
        googleEvent('cancelled', { status: 'cancelled' }),
        googleEvent('free', { transparency: 'transparent' }),
        googleEvent('declined', { attendees: [{ self: true, responseStatus: 'declined' }] }),
        googleEvent('tentative', { attendees: [{ self: true, responseStatus: 'tentative' }] }),
      ] })
    }
    if (target.pathname === '/v1/responses') {
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ explanation: output }) }] }] })
    }
    throw new Error(`Unexpected endpoint ${target.pathname} ${opts.method}`)
  })
  return { api: createApi(env, { fetcher, now: clock }), fetcher, setOutput(value) { output = value } }
}

async function start(api) {
  const initial = await request(api, '/api/calendar/connect', { method: 'POST' })
  return { initial, auth: new URL(initial.body.url) }
}

async function finish(api, { initial, auth }, state = auth.searchParams.get('state')) {
  const callback = new URLSearchParams({ code: 'test-code', state })
  return request(api, `/api/calendar/callback?${callback}`, { cookie: initial.cookie })
}

describe('Google Calendar integration', () => {
  it('does not require configuration for the sample app and rejects cross-origin connect requests', async () => {
    const local = await request(createApi({}), '/api/integrations')
    expect(local.body).toEqual({ calendarConfigured: false, calendarConnected: false, aiConfigured: false })
    const { api, fetcher } = mockProviders()
    expect((await request(api, '/api/calendar/connect', { method: 'POST', requestOrigin: 'https://example.invalid' })).code).toBe(403)
    expect((await request(api, eventsPath)).code).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('uses the read-only scope and exchanges the authorization code once using the bound verifier', async () => {
    const { api, fetcher } = mockProviders()
    const authorization = await start(api)
    const { initial, auth } = authorization
    expect(auth.searchParams.get('scope')).toBe(CALENDAR_SCOPE)
    expect(auth.searchParams.get('redirect_uri')).toBe(origin + '/api/calendar/callback')
    expect(initial.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Lax')
    expect((await finish(api, authorization, 'wrong-state')).headers.get('location')).toBe('/?calendar=error')
    expect(fetcher).not.toHaveBeenCalled()
    const connected = await finish(api, authorization)
    expect(connected.headers.get('location')).toBe('/?calendar=connected')
    expect(connected.cookie).not.toBe(initial.cookie)
    const posted = fetcher.mock.calls[0][1].body
    expect(createHash('sha256').update(posted.get('code_verifier')).digest('base64url')).toBe(auth.searchParams.get('code_challenge'))
    expect((await request(api, '/api/integrations', { cookie: connected.cookie })).body.calendarConnected).toBe(true)
    expect((await finish(api, authorization)).headers.get('location')).toBe('/?calendar=error')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('reads an expanded, paginated primary calendar and returns only busy or tentative intervals', async () => {
    const { api, fetcher } = mockProviders()
    const { cookie } = await finish(api, await start(api))
    const sync = await request(api, eventsPath, { cookie })
    expect(sync.code).toBe(200)
    expect(sync.headers.get('cache-control')).toBe('no-store')
    expect(sync.body.blocks.map((b) => b.status)).toEqual(['busy', 'tentative', 'busy'])
    expect(sync.body.blocks[2].start).toEqual({ value: '2026-12-13', zone: 'Asia/Seoul' })
    expect(JSON.stringify(sync.body)).not.toMatch(/private-event|Private|Do not export|test-access/)
    const query = new URL(fetcher.mock.calls[1][0])
    expect(query.pathname).toContain('/calendars/primary/events')
    expect(query.searchParams.get('singleEvents')).toBe('true')
    expect(query.searchParams.get('fields')).not.toMatch(/summary|location|description|email/)
    expect(fetcher.mock.calls[1][1].method).toBeUndefined()
    expect((await request(api, eventsPath, { cookie })).body).toEqual(sync.body)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect((await request(api, eventsPath + '&fresh=1', { cookie })).code).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(5)
  })

  it('refreshes expired access and removes local authorization on disconnect', async () => {
    let current = now
    const { api, fetcher } = mockProviders({ clock: () => current })
    const { cookie } = await finish(api, await start(api))
    current += 3_600_001
    expect((await request(api, eventsPath, { cookie })).code).toBe(200)
    expect(fetcher.mock.calls[1][1].body.get('grant_type')).toBe('refresh_token')
    expect((await request(api, '/api/calendar/disconnect', { method: 'POST', cookie })).code).toBe(200)
    expect(fetcher.mock.calls.at(-1)[0]).toMatch(/\/revoke$/)
    expect((await request(api, eventsPath, { cookie })).code).toBe(401)
  })
})

describe('proposal explanations', () => {
  const facts = { lang: 'en', needsConfirmation: true, changes: [
    { kind: 'move', reason: 'conflict', before: { type: 'long', minutes: 100 }, after: { type: 'long', minutes: 100 } },
  ], tasks: [{ kind: 'fueling-rehearsal', before: 'scheduled', after: 'scheduled' }] }

  it('accepts bounded structured facts, removes private fields, and rejects ungrounded dates or counts', async () => {
    const { api, fetcher, setOutput } = mockProviders()
    const { cookie } = await finish(api, await start(api))
    const body = { ...facts, events: ['Sensitive title'], notes: 'Sensitive note' }
    expect((await request(api, '/api/explain', { method: 'POST', body, cookie })).body.explanation).toMatch(/long run moves/)
    const call = JSON.parse(fetcher.mock.calls.at(-1)[1].body)
    expect(call.store).toBe(false)
    expect(call.text.format.type).toBe('json_schema')
    expect(JSON.parse(call.input)).toEqual(facts)
    setOutput('Your run starts at 18:00.')
    expect((await request(api, '/api/explain', { method: 'POST', body, cookie })).code).toBe(502)
    expect((await request(api, '/api/explain', { method: 'POST', body: { ...body, lang: 'plain text' }, cookie })).code).toBe(400)
  })
})
