import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { createApi } from './api.mjs'
import { CALENDAR_LIST_SCOPE, CALENDAR_SCOPE } from './google.mjs'

const origin = 'http://localhost:4174'
const now = Date.parse('2026-12-12T05:20:00Z')
const from = Date.parse('2026-12-06T15:00:00Z')
const to = Date.parse('2026-12-13T15:00:00Z')
const eventsPath = `/api/calendar/events?from=${from}&to=${to}`
const env = { RUNFLEX_ORIGIN: origin, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', OPENAI_API_KEY: 'test-key' }

async function request(api, path, { method = 'GET', cookie, body, requestOrigin = origin, accountId = null } = {}) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    method, url: path, runflexAccountId: accountId, headers: { origin: requestOrigin, cookie, 'content-type': 'application/json' },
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

function mockProviders({ clock = () => now, extraEnv = {}, provider, scope = `openid ${CALENDAR_SCOPE} ${CALENDAR_LIST_SCOPE}` } = {}) {
  const googleEvent = (id, fields = {}) => ({
    id, status: 'confirmed', start: { dateTime: '2026-12-12T15:00:00+09:00' }, end: { dateTime: '2026-12-12T17:00:00+09:00' },
    ...fields,
  })
  let output = 'Your schedule changed, so the long run moves to another slot.'
  const fetcher = vi.fn(async (url, opts) => {
    const target = new URL(url)
    const custom = await provider?.(target, opts, googleEvent)
    if (custom) return custom
    if (target.pathname === '/token') {
      const account = opts.body.get('code') === 'second-user' ? 'second' : 'first'
      return Response.json({ access_token: `test-access-${account}`, refresh_token: 'test-refresh', expires_in: 3600, scope })
    }
    if (target.pathname === '/v1/userinfo') return Response.json({
      sub: opts.headers.Authorization.endsWith('second') ? 'google-user-second' : 'google-user-first',
      email: 'unused@example.invalid',
    })
    if (target.pathname === '/revoke') return new Response(null, { status: 200 })
    if (target.pathname.endsWith('/calendarList')) return Response.json({ items: [
      { id: 'primary-user@fixture.invalid', summary: 'Personal', primary: true, accessRole: 'owner', timeZone: 'Asia/Seoul' },
      { id: 'course-fixture@group.calendar.google.com', summary: 'School', accessRole: 'reader', timeZone: 'Australia/Sydney' },
      { id: 'restricted-fixture', summary: 'Restricted', accessRole: 'freeBusyReader' },
    ] })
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
  const create = () => createApi({ ...env, ...extraEnv }, { fetcher, now: clock })
  return { api: create(), create, fetcher, setOutput(value) { output = value } }
}

async function start(api, accountId) {
  const initial = await request(api, '/api/calendar/connect', { method: 'POST', accountId })
  return { initial, auth: new URL(initial.body.url) }
}

async function finish(api, { initial, auth }, state = auth.searchParams.get('state'), code = 'test-code', accountId) {
  const callback = new URLSearchParams({ code, state })
  return request(api, `/api/calendar/callback?${callback}`, { cookie: initial.cookie, accountId })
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
    expect(auth.searchParams.get('scope')?.split(' ')).toEqual(['openid', CALENDAR_SCOPE, CALENDAR_LIST_SCOPE])
    expect(auth.searchParams.get('prompt')).toContain('select_account')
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
    expect(fetcher).toHaveBeenCalledTimes(2)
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
    const query = new URL(fetcher.mock.calls[2][0])
    expect(query.pathname).toContain('/calendars/primary/events')
    expect(query.searchParams.get('singleEvents')).toBe('true')
    expect(query.searchParams.get('fields')).not.toMatch(/summary|location|description|email/)
    expect(fetcher.mock.calls[2][1].method).toBeUndefined()
    expect((await request(api, eventsPath, { cookie })).body).toEqual(sync.body)
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect((await request(api, eventsPath + '&fresh=1', { cookie })).code).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(6)
  })

  it('lists readable calendars with account-scoped keys and reads selected instances without duplicate constraints', async () => {
    let moved = false
    const { api, fetcher } = mockProviders({ provider(target, _opts, event) {
      if (!target.pathname.endsWith('/events')) return
      const secondary = target.pathname.includes('course-fixture')
      const start = moved ? '2026-12-12T16:00:00+09:00' : '2026-12-12T15:00:00+09:00'
      const first = event(secondary ? 'mirror-id' : 'primary-id', {
        iCalUID: 'series-private', recurringEventId: 'series-master', originalStartTime: { dateTime: '2026-12-12T15:00:00+09:00' },
        start: { dateTime: secondary ? new Date(start).toISOString() : start },
        end: { dateTime: '2026-12-12T17:00:00+09:00' }, status: secondary ? 'tentative' : 'confirmed',
      })
      const second = event('other-instance', {
        iCalUID: 'series-private', recurringEventId: 'series-master', originalStartTime: { dateTime: '2026-12-13T15:00:00+09:00' },
        start: { dateTime: '2026-12-13T15:00:00+09:00' }, end: { dateTime: '2026-12-13T17:00:00+09:00' },
        status: moved ? 'cancelled' : 'confirmed',
      })
      return Response.json({ timeZone: secondary ? 'Australia/Sydney' : 'Asia/Seoul', items: [first, ...(secondary ? [] : [second])] })
    } })
    const { cookie } = await finish(api, await start(api))
    const catalog = await request(api, '/api/calendar/calendars', { cookie })
    expect(catalog.code).toBe(200)
    expect(catalog.body.calendars).toMatchObject([{ key: 'primary', label: 'Personal', primary: true }, { label: 'School', primary: false }])
    expect(JSON.stringify(catalog.body)).not.toMatch(/fixture.invalid|course-fixture|Restricted/)
    const school = catalog.body.calendars[1].key
    const first = await request(api, `${eventsPath}&calendars=${school},primary`, { cookie })
    expect(first.code).toBe(200)
    expect(first.body.blocks).toHaveLength(2)
    const occurrence = first.body.blocks.find((block) => block.start.value.startsWith('2026-12-12'))
    expect(occurrence.status).toBe('busy')
    expect(JSON.stringify(first.body)).not.toMatch(/series-private|mirror-id|primary-id/)
    const calls = fetcher.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/events'))
    expect(calls).toHaveLength(2)
    expect(calls.every(([url]) => new URL(url).searchParams.get('showDeleted') === 'false')).toBe(true)
    const second = await finish(api, await start(api), undefined, 'second-user')
    expect((await request(api, `${eventsPath}&calendars=${school}`, { cookie: second.cookie })).body).toEqual({ error: 'calendar-access' })
    moved = true
    const refreshed = await request(api, `${eventsPath}&fresh=1&calendars=${school},primary`, { cookie })
    expect(refreshed.body.blocks).toMatchObject([{ id: occurrence.id, start: { value: '2026-12-12T16:00:00+09:00' } }])
  })

  it('keeps legacy grants usable on the primary calendar and distinguishes revoked permission', async () => {
    const legacy = 'https://www.googleapis.com/auth/calendar.events.owned.readonly'
    let revoked = false
    const { api } = mockProviders({ scope: `openid ${legacy}`, provider(target) {
      if (revoked && target.pathname.endsWith('/events')) return Response.json({ error: 'insufficientPermissions' }, { status: 403 })
    } })
    const { cookie } = await finish(api, await start(api))
    expect((await request(api, '/api/integrations', { cookie })).body.calendarSelectionAvailable).toBe(false)
    expect((await request(api, '/api/calendar/calendars', { cookie })).body).toEqual({ error: 'calendar-scope' })
    expect((await request(api, eventsPath, { cookie })).code).toBe(200)
    revoked = true
    expect((await request(api, eventsPath + '&fresh=1', { cookie })).body).toEqual({ error: 'permission' })
    expect((await request(api, eventsPath, { cookie })).body).toEqual({ error: 'expired' })
  })

  it('reports the original completion time for cached snapshots and classifies provider failures', async () => {
    let current = now
    let unavailable = false
    const { api } = mockProviders({ clock: () => current, provider(target) {
      if (unavailable && target.pathname.endsWith('/events')) return Response.json({ error: 'unavailable' }, { status: 503 })
    } })
    const { cookie } = await finish(api, await start(api))
    const first = await request(api, eventsPath, { cookie })
    current += 2500
    expect((await request(api, eventsPath, { cookie })).body.fetchedAt).toBe(first.body.fetchedAt)
    unavailable = true
    expect((await request(api, eventsPath + '&fresh=1', { cookie })).body).toEqual({ error: 'provider-unavailable' })
  })

  it('rejects an outgoing snapshot from the old account after explicit account switching begins', async () => {
    const { promise, resolve } = Promise.withResolvers()
    const { promise: started, resolve: signalStarted } = Promise.withResolvers()
    const { api } = mockProviders({ async provider(target) {
      if (target.pathname.endsWith('/events')) { signalStarted(); await promise }
    } })
    const { cookie } = await finish(api, await start(api))
    expect((await request(api, '/api/calendar/connect', { method: 'POST', cookie })).code).toBe(409)
    const old = request(api, eventsPath, { cookie })
    await started
    const replacement = await request(api, '/api/calendar/connect?switch=1', { method: 'POST', cookie })
    expect(replacement.code).toBe(200)
    const restored = await finish(api, { initial: replacement, auth: new URL(replacement.body.url) }, undefined, 'second-user')
    resolve()
    expect((await old).body).toEqual({ error: 'expired' })
    expect((await old).cookie).toBeUndefined()
    expect((await request(api, eventsPath, { cookie: restored.cookie })).code).toBe(200)
  })

  it('binds authorization and calendar snapshots to the RunFlex account that started OAuth', async () => {
    const { api, fetcher } = mockProviders()
    const authorization = await start(api, 'runner-a')
    expect((await finish(api, authorization, undefined, undefined, 'runner-b')).headers.get('location')).toBe('/?calendar=error')
    expect(fetcher).not.toHaveBeenCalled()
    const { cookie } = await finish(api, authorization, undefined, undefined, 'runner-a')
    expect((await request(api, eventsPath, { cookie, accountId: 'runner-a' })).code).toBe(200)
    expect((await request(api, eventsPath, { cookie, accountId: 'runner-b' })).body).toEqual({ error: 'expired' })
    expect((await request(api, '/api/integrations', { cookie })).body.calendarConnected).toBe(false)
    expect((await request(api, eventsPath, { cookie, accountId: 'runner-a' })).code).toBe(200)
  })

  it('clears all calendar sessions for a deleted RunFlex account while preserving the other account', async () => {
    const { api } = mockProviders()
    const first = await finish(api, await start(api, 'deleted'), undefined, undefined, 'deleted')
    const second = await finish(api, await start(api, 'deleted'), undefined, undefined, 'deleted')
    const other = await finish(api, await start(api, 'other'), undefined, undefined, 'other')
    api.purgeAccount('deleted')
    expect((await request(api, eventsPath, { cookie: first.cookie, accountId: 'deleted' })).code).toBe(401)
    expect((await request(api, eventsPath, { cookie: second.cookie, accountId: 'deleted' })).code).toBe(401)
    expect((await request(api, eventsPath, { cookie: other.cookie, accountId: 'other' })).code).toBe(200)
  })

  it('refreshes expired access and removes local authorization on disconnect', async () => {
    let current = now
    const { api, fetcher } = mockProviders({ clock: () => current })
    const { cookie } = await finish(api, await start(api))
    current += 3_600_001
    expect((await request(api, eventsPath, { cookie })).code).toBe(200)
    expect(fetcher.mock.calls[2][1].body.get('grant_type')).toBe('refresh_token')
    expect((await request(api, '/api/calendar/disconnect', { method: 'POST', cookie })).code).toBe(200)
    expect(fetcher.mock.calls.at(-1)[0]).toMatch(/\/revoke$/)
    expect((await request(api, eventsPath, { cookie })).code).toBe(401)
  })

  it('restores the same account key after reconnect and isolates different accounts', async () => {
    const { api, fetcher } = mockProviders()
    const first = await finish(api, await start(api))
    const secondRequest = await start(api)
    const second = await finish(api, secondRequest, undefined, 'second-user')
    const a = await request(api, eventsPath, { cookie: first.cookie })
    const b = await request(api, eventsPath, { cookie: second.cookie })
    const reopened = await finish(api, await start(api))
    expect((await request(api, eventsPath, { cookie: reopened.cookie })).body.calendarKey).toBe(a.body.calendarKey)
    expect(b.body.calendarKey).not.toBe(a.body.calendarKey)
    expect(JSON.stringify([a.body, b.body])).not.toMatch(/google-user|unused@example|test-access/)
    const tokens = fetcher.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/events'))
      .map(([, opts]) => opts.headers.Authorization)
    expect(tokens).toEqual(expect.arrayContaining(['Bearer test-access-first', 'Bearer test-access-second']))
  })

  it('reloads encrypted sessions after restart and persists disconnect', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'runflex-calendar-test-'))
    const file = join(directory, 'sessions.json')
    try {
      const initial = mockProviders({ extraEnv: { RUNFLEX_SESSION_FILE: file, RUNFLEX_SESSION_SECRET: 'b'.repeat(64) } })
      const { cookie } = await finish(initial.api, await start(initial.api))
      expect(readFileSync(file, 'utf8')).not.toMatch(/test-access|test-refresh|google-user|runflex_oauth/)
      const restarted = initial.create()
      expect((await request(restarted, eventsPath, { cookie })).code).toBe(200)
      expect((await request(restarted, '/api/calendar/disconnect', { method: 'POST', cookie })).code).toBe(200)
      expect((await request(initial.create(), eventsPath, { cookie })).code).toBe(401)
    } finally {
      rmSync(file, { force: true })
      rmdirSync(directory)
    }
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

  it('reads just selected related Google titles on consent and gives the model only category tags', async () => {
    const { api, fetcher } = mockProviders({ provider: (target, _opts, event) => {
      if (target.pathname.endsWith('/events')) return Response.json({ timeZone: 'Asia/Seoul', items: [
        event('selected-private-id', { summary: '개인 이름이 포함된 시험 제목', description: 'raw Google description' }),
        event('unrelated-private-id', { summary: 'unrelated flight',
          start: { dateTime: '2026-12-12T19:00:00+09:00' }, end: { dateTime: '2026-12-12T20:00:00+09:00' } }),
      ] })
      if (target.pathname.endsWith('/events/selected-private-id')) {
        return Response.json(event('selected-private-id', { summary: '개인 이름이 포함된 시험 제목' }))
      }
    } })
    const { cookie } = await finish(api, await start(api, 'runner'), undefined, undefined, 'runner')
    const { body: snapshot } = await request(api, eventsPath, { cookie, accountId: 'runner' })
    expect(JSON.stringify(snapshot)).not.toMatch(/private-id|시험|unrelated|description/)
    const details = () => fetcher.mock.calls.filter(([url]) => /\/events\//.test(new URL(url).pathname))
    const modelInput = () => JSON.parse(JSON.parse(fetcher.mock.calls.at(-1)[1].body).input)
    await request(api, '/api/explain', { method: 'POST', body: facts, cookie, accountId: 'runner' })
    expect(details()).toHaveLength(0)
    expect(modelInput()).toEqual(facts)

    const consent = { consent: true, snapshot: snapshot.contextKey, eventIds: [snapshot.blocks[0].id, '0'.repeat(24)] }
    const explanation = await request(api, '/api/explain', {
      method: 'POST', body: { ...facts, calendarContext: consent, context: ['fatigue'], notes: 'raw user note' }, cookie, accountId: 'runner',
    })
    expect(explanation.body.calendarContextUsed).toBe(true)
    expect(details()).toHaveLength(1)
    expect(new URL(details()[0][0]).pathname).toBe('/calendar/v3/calendars/primary/events/selected-private-id')
    expect(new URL(details()[0][0]).searchParams.get('fields')).not.toMatch(/description|location|email/)
    expect(modelInput()).toEqual({ ...facts, context: ['fatigue', 'exam'] })

    const differentAccount = await request(api, '/api/explain', { method: 'POST', body: { ...facts, calendarContext: consent }, cookie, accountId: 'other' })
    expect(differentAccount.code).toBe(401)
    expect(details()).toHaveLength(1)
  })

  it('omits Google tags for an older snapshot, moved events, and missing consent', async () => {
    const { api, fetcher } = mockProviders({ provider: (target, _opts, event) => {
      if (target.pathname === '/calendar/v3/calendars/primary/events/private-event') {
        return Response.json(event('private-event', { summary: 'new flight',
          start: { dateTime: '2026-12-12T16:00:00+09:00' } }))
      }
    } })
    const { cookie } = await finish(api, await start(api))
    const { body: older } = await request(api, eventsPath, { cookie })
    const { body: latest } = await request(api, `${eventsPath}&fresh=1`, { cookie })
    const explain = (snapshot, consent = true) => request(api, '/api/explain', {
      method: 'POST', body: { ...facts, calendarContext: { consent, snapshot: snapshot.contextKey, eventIds: [snapshot.blocks[0].id] } }, cookie,
    })
    const details = () => fetcher.mock.calls.filter(([url]) => /^\/calendar.*\/events\//.test(new URL(url).pathname))
    expect((await explain(latest, false)).code).toBe(400)
    expect((await explain(older)).body.calendarContextUsed).toBe(false)
    expect(details()).toHaveLength(0)
    expect((await explain(latest)).body.calendarContextUsed).toBe(false)
    expect(details()).toHaveLength(1)
    expect(JSON.parse(JSON.parse(fetcher.mock.calls.at(-1)[1].body).input)).toEqual(facts)
  })
})
