import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { calendarSessions } from './calendarSessions.mjs'
import { explainPlan, verifiedFacts } from './explain.mjs'
import { googleClient, ProviderError } from './google.mjs'
import { createTravel, TravelError } from './travel.mjs'

const DAY = 86_400_000
const SESSION_TTL = 7 * DAY
const AUTH_TTL = 600_000
const SESSION_COOKIE = 'runflex_oauth'
const MAX_BODY = 8192
const MAX_CALENDARS = 20
const MAX_CONTEXT_IDS = 6
const CONTEXT_MAX_AGE = 3 * 60_000

class ApiError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

function originOf(value) {
  try {
    const url = new URL(value)
    if (value !== url.origin) return null
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) ? url.origin : null
  } catch {
    return null
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'invalid-facts')
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > MAX_BODY) throw new ApiError(413, 'invalid-facts')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ApiError(400, 'invalid-facts') }
}

const opaqueId = () => randomBytes(24).toString('base64url')

function validState(a, b) {
  if (typeof a !== 'string' || !/^[A-Za-z0-9_-]+$/.test(a) || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export function createApi(env, { fetcher = fetch, now = Date.now } = {}) {
  const origin = originOf(env.RUNFLEX_ORIGIN)
  const google = origin && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && googleClient({
    clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: origin + '/api/calendar/callback',
  }, fetcher, now)
  const ai = { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-5.4-mini' }
  const travel = createTravel({ fetcher, now, overpassUrl: env.RUNFLEX_OVERPASS_URL || undefined })
  const { sessions, save: saveSessions } = calendarSessions(env, now)

  function writeCookie(res, id, maxAge) {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${id}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${origin?.startsWith('https:') ? '; Secure' : ''}`)
  }

  function startSession(res, accountId) {
    for (const [key, session] of sessions) {
      if (session.expires <= now()) sessions.delete(key)
    }
    if (sessions.size >= 1000) throw new ApiError(503, 'unavailable')
    const session = { id: opaqueId(), expires: now() + AUTH_TTL, accountId }
    sessions.set(session.id, session)
    writeCookie(res, session.id, SESSION_TTL / 1000)
    return session
  }

  function sessionOf(req) {
    const id = req.headers.cookie?.match(/(?:^|;\s*)runflex_oauth=([A-Za-z0-9_-]{32})(?:;|$)/)?.[1]
    const session = sessions.get(id)
    if (session?.expires > now()) return (session.accountId ?? null) === (req.runflexAccountId ?? null) ? session : undefined
    if (session) sessions.delete(id)
  }

  async function refresh(session) {
    if (!session.token.refresh) throw new ApiError(401, 'expired')
    session.refreshing ??= google.refresh(session.token).then((token) => {
      if (sessions.get(session.id) !== session) throw new ApiError(401, 'expired')
      session.token = token
      saveSessions()
    }).catch((error) => {
      if ([400, 401, 403].includes(error.status)) throw new ApiError(401, 'permission')
      throw error
    }).finally(() => { session.refreshing = undefined })
    await session.refreshing
  }

  async function readGoogle(session, read) {
    if (session.token.expires <= now() + 30_000) await refresh(session)
    try {
      return await read(session.token.access)
    } catch (error) {
      if (error.status !== 401) throw error
      await refresh(session)
      try { return await read(session.token.access) } catch (retry) {
        if (retry.status === 401) throw new ApiError(401, 'permission')
        throw retry
      }
    }
  }

  function readCalendars(session, fresh = false) {
    if (!session.token.canSelect) throw new ApiError(403, 'calendar-scope')
    if (fresh || !session.catalog || session.catalog.expires <= now()) {
      session.catalog = { expires: now() + 60_000, promise: readGoogle(session, (access) => google.calendars(access, session.calendarKey)) }
    }
    const catalog = session.catalog
    return catalog.promise.catch((error) => {
      if (session.catalog === catalog) session.catalog = undefined
      if (error instanceof ProviderError && [403, 404].includes(error.status)) throw new ApiError(403, 'calendar-scope')
      throw error
    })
  }

  async function readBlocks(session, from, to, keys, fresh) {
    const defaults = keys.length === 1 && keys[0] === 'primary'
    const available = defaults ? [{ key: 'primary', id: 'primary' }] : await readCalendars(session, fresh)
    const selected = keys.map((key) => available.find((entry) => entry.key === key))
    if (selected.some((entry) => !entry)) throw new ApiError(403, 'calendar-access')
    try {
      return await readGoogle(session, (access) => google.blocks(access, from, to, selected))
    } catch (error) {
      if (error instanceof ProviderError && [403, 404, 410].includes(error.status)) {
        if (defaults) throw new ApiError(401, 'permission')
        session.catalog = undefined
        throw new ApiError(403, 'calendar-access')
      }
      throw error
    }
  }

  async function calendarContextTags(session, context, current) {
    if (!context || !google) return []
    const snapshot = session.calendar
    if (!snapshot || snapshot.contextKey !== context.snapshot) return []
    const { references, fetchedAt } = await snapshot.promise
    if (snapshot !== session.calendar || current - fetchedAt > CONTEXT_MAX_AGE) return []
    const sources = [...new Set(context.eventIds)].map((id) => references.get(id)).filter(Boolean)
    const reads = await Promise.allSettled(sources.map((source) => readGoogle(session, (access) => google.contextTags(access, source))))
    if (snapshot !== session.calendar || sessions.get(session.id) !== session || session.expires <= now()) return []
    return reads.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
  }

  async function handleApi(req, res, next = () => { res.writeHead(404).end() }) {
    const url = new URL(`http://localhost${req.url?.startsWith('/') ? req.url : '/'}`)
    if (!url.pathname.startsWith('/api/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const session = sessionOf(req)
    const { pathname } = url
    const method = req.method
    const route = `${method} ${pathname}`
    try {
      if (method === 'POST' && (!origin || req.headers.origin !== origin)) throw new ApiError(403, 'origin')
      if (route === 'GET /api/travel/places') return json(res, 200, { places: await travel.places(url.searchParams) })
      if (route === 'GET /api/travel/course') return json(res, 200, await travel.course(url.searchParams))
      if (route === 'GET /api/travel/weather') return json(res, 200, await travel.weather(url.searchParams))
      if (route === 'GET /api/integrations') {
        return json(res, 200, { calendarConfigured: Boolean(google), calendarConnected: Boolean(session?.token), aiConfigured: Boolean(ai.apiKey),
          ...(session?.token && { calendarKey: session.calendarKey, calendarSelectionAvailable: Boolean(session.token.canSelect) }),
        })
      }
      if (route === 'POST /api/calendar/connect') {
        if (!google) throw new ApiError(503, 'not-configured')
        if (session?.token && url.searchParams.get('switch') !== '1') throw new ApiError(409, 'already-connected')
        if (session) sessions.delete(session.id)
        if (session?.token) saveSessions()
        const pending = startSession(res, req.runflexAccountId ?? null)
        pending.authorization = google.authorization()
        return json(res, 200, { url: pending.authorization.url })
      }
      if (route === 'GET /api/calendar/callback') {
        const pending = session?.authorization
        if (!google || !pending || !validState(url.searchParams.get('state'), pending.state)) {
          return res.writeHead(303, { Location: '/?calendar=error' }).end()
        }
        delete session.authorization
        const code = url.searchParams.get('code')
        try {
          if (!code || url.searchParams.has('error')) throw new ApiError(400, 'oauth-error')
          const token = await google.exchange(code, pending.verifier)
          const subject = await google.subject(token.access)
          if (sessions.get(session.id) !== session || session.expires <= now()) {
            return res.writeHead(303, { Location: '/?calendar=error' }).end()
          }
          session.token = token
          sessions.delete(session.id)
          session.id = opaqueId()
          const identity = `google-calendar:${env.GOOGLE_CLIENT_ID}:${subject}`
          session.calendarKey = createHmac('sha256', env.RUNFLEX_CALENDAR_KEY || env.GOOGLE_CLIENT_SECRET)
            .update(session.accountId ? JSON.stringify([identity, session.accountId]) : identity).digest('base64url').slice(0, 32)
          session.expires = now() + SESSION_TTL
          sessions.set(session.id, session)
          saveSessions()
          writeCookie(res, session.id, SESSION_TTL / 1000)
          return res.writeHead(303, { Location: '/?calendar=connected' }).end()
        } catch {
          sessions.delete(session.id)
          writeCookie(res, '', 0)
          return res.writeHead(303, { Location: '/?calendar=error' }).end()
        }
      }
      if (route === 'POST /api/calendar/disconnect') {
        sessions.delete(session?.id)
        writeCookie(res, '', 0)
        if (session?.token) saveSessions()
        if (google && session?.token) {
          try { await google.revoke(session.token.refresh || session.token.access) } catch { /* Local access is already removed. */ }
        }
        return json(res, 200, { disconnected: true })
      }
      if (route === 'GET /api/calendar/calendars') {
        if (!google || !session?.token) throw new ApiError(401, 'expired')
        const entries = await readCalendars(session, url.searchParams.get('fresh') === '1')
        if (sessions.get(session.id) !== session) throw new ApiError(401, 'expired')
        return json(res, 200, { calendarKey: session.calendarKey, calendars: entries.map(({ key, label, primary }) => ({ key, label, primary })) })
      }
      if (route === 'GET /api/calendar/events') {
        if (!google || !session?.token) throw new ApiError(401, 'expired')
        const from = Number(url.searchParams.get('from'))
        const to = Number(url.searchParams.get('to'))
        const current = now()
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > current || to <= current ||
            to - from < 6 * DAY || to - from > 8 * DAY) throw new ApiError(400, 'invalid-window')
        const keys = [...new Set((url.searchParams.get('calendars') ?? 'primary').split(','))].sort()
        if (keys.length > MAX_CALENDARS || keys.some((key) => key !== 'primary' && !/^[a-f0-9]{24}$/.test(key))) {
          throw new ApiError(400, 'invalid-calendars')
        }
        const key = `${from}:${to}:${keys.join(',')}`
        const fresh = url.searchParams.get('fresh') === '1'
        if (fresh || session.calendar?.key !== key || session.calendar.expires <= current) {
          session.calendar = { key, contextKey: opaqueId(), expires: current + 5000, promise: readBlocks(session, from, to, keys, fresh)
            .then((snapshot) => ({ ...snapshot, fetchedAt: now() })) }
        }
        const snapshot = session.calendar
        try {
          const { blocks, fetchedAt } = await snapshot.promise
          if (sessions.get(session.id) !== session) throw new ApiError(401, 'expired')
          return json(res, 200, { calendarKey: session.calendarKey, contextKey: snapshot.contextKey, fetchedAt, from, to, blocks })
        } catch (error) {
          if (session.calendar === snapshot) session.calendar = undefined
          throw error
        }
      }
      if (route === 'POST /api/explain') {
        if (!session?.token) throw new ApiError(401, 'reconnect')
        if (!ai.apiKey) throw new ApiError(503, 'not-configured')
        const body = await readJson(req)
        const facts = verifiedFacts(body)
        if (!facts) throw new ApiError(400, 'invalid-facts')
        const context = body.calendarContext
        if (context !== undefined && (context?.consent !== true || typeof context.snapshot !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(context.snapshot) ||
            !Array.isArray(context.eventIds) || !context.eventIds.length || context.eventIds.length > MAX_CONTEXT_IDS ||
            !context.eventIds.every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id)))) throw new ApiError(400, 'invalid-facts')
        const current = now()
        if (current - (session.aiWindow ?? -Infinity) >= 60_000) {
          session.aiWindow = current
          session.aiCount = 0
        }
        if (session.aiCount >= 5) throw new ApiError(429, 'rate-limited')
        session.aiCount++
        const tags = await calendarContextTags(session, context, current).catch(() => [])
        if (sessions.get(session.id) !== session || session.expires <= now()) throw new ApiError(401, 'reconnect')
        if (tags.length) facts.context = [...new Set([...(facts.context ?? []), ...tags])]
        const explanation = await explainPlan(facts, ai, fetcher)
        if (!explanation) throw new ApiError(502, 'explanation-unavailable')
        return json(res, 200, { explanation, ...(context && { calendarContextUsed: tags.length > 0 }) })
      }
      return json(res, 404, { error: 'not-found' })
    } catch (error) {
      if (error instanceof TravelError) return json(res, error.status, { error: error.code })
      if (error instanceof ApiError) {
        if (error.status === 401 && error.code === 'permission' && session && sessions.get(session.id) === session) {
          sessions.delete(session.id)
          try { saveSessions() } catch { return json(res, 503, { error: 'unavailable' }) }
        }
        return json(res, error.status, { error: error.code })
      }
      if (error instanceof ProviderError && error.status === 429) return json(res, 429, { error: 'rate-limited' })
      return json(res, 502, { error: 'provider-unavailable' })
    }
  }
  handleApi.purgeAccount = (accountId) => {
    const owned = [...sessions].filter(([, session]) => session.accountId === accountId)
    if (!owned.length) return
    for (const [id] of owned) sessions.delete(id)
    try { saveSessions() } catch (error) {
      for (const [id, session] of owned) sessions.set(id, session)
      throw error
    }
  }
  return handleApi
}
