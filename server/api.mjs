import { randomBytes, timingSafeEqual } from 'node:crypto'
import { explainPlan, verifiedFacts } from './explain.mjs'
import { googleClient, ProviderError } from './google.mjs'
import { createTravel, TravelError } from './travel.mjs'

const DAY = 86_400_000
const SESSION_TTL = 7 * DAY
const AUTH_TTL = 600_000
const SESSION_COOKIE = 'runflex_oauth'
const MAX_BODY = 8192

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
  const sessions = new Map()

  function writeCookie(res, id, maxAge) {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${id}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${origin?.startsWith('https:') ? '; Secure' : ''}`)
  }

  function startSession(res) {
    for (const [key, session] of sessions) {
      if (session.expires <= now()) sessions.delete(key)
    }
    if (sessions.size >= 1000) throw new ApiError(503, 'unavailable')
    const session = { id: opaqueId(), expires: now() + AUTH_TTL }
    sessions.set(session.id, session)
    writeCookie(res, session.id, SESSION_TTL / 1000)
    return session
  }

  function sessionOf(req) {
    const id = req.headers.cookie?.match(/(?:^|;\s*)runflex_oauth=([A-Za-z0-9_-]{32})(?:;|$)/)?.[1]
    const session = sessions.get(id)
    if (session?.expires > now()) return session
    if (id) sessions.delete(id)
  }

  async function refresh(session) {
    if (!session.token.refresh) throw new ApiError(401, 'reconnect')
    session.refreshing ??= google.refresh(session.token.refresh).then((token) => { session.token = token }).catch((error) => {
      if ([400, 401, 403].includes(error.status)) throw new ApiError(401, 'reconnect')
      throw error
    }).finally(() => { session.refreshing = undefined })
    await session.refreshing
  }

  async function readBlocks(session, from, to) {
    if (session.token.expires <= now() + 30_000) await refresh(session)
    try {
      return await google.blocks(session.token.access, from, to)
    } catch (error) {
      if (error.status !== 401) throw error
      await refresh(session)
      try { return await google.blocks(session.token.access, from, to) } catch (retry) {
        if (retry.status === 401) throw new ApiError(401, 'reconnect')
        throw retry
      }
    }
  }

  return async function handleApi(req, res, next = () => { res.writeHead(404).end() }) {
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
      if (route === 'GET /api/integrations') {
        return json(res, 200, { calendarConfigured: Boolean(google), calendarConnected: Boolean(session?.token), aiConfigured: Boolean(ai.apiKey) })
      }
      if (route === 'POST /api/calendar/connect') {
        if (!google) throw new ApiError(503, 'not-configured')
        if (session?.token) throw new ApiError(409, 'already-connected')
        if (session) sessions.delete(session.id)
        const pending = startSession(res)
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
          session.token = await google.exchange(code, pending.verifier)
          sessions.delete(session.id)
          session.id = opaqueId()
          session.calendarKey = opaqueId()
          session.expires = now() + SESSION_TTL
          sessions.set(session.id, session)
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
        if (google && session?.token) {
          try { await google.revoke(session.token.refresh || session.token.access) } catch { /* Local access is already removed. */ }
        }
        return json(res, 200, { disconnected: true })
      }
      if (route === 'GET /api/calendar/events') {
        if (!google || !session?.token) throw new ApiError(401, 'reconnect')
        const from = Number(url.searchParams.get('from'))
        const to = Number(url.searchParams.get('to'))
        const current = now()
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > current || to <= current ||
            to - from < 6 * DAY || to - from > 8 * DAY) throw new ApiError(400, 'invalid-window')
        const key = `${from}:${to}`
        if (url.searchParams.get('fresh') === '1' || session.calendar?.key !== key || session.calendar.expires <= current) {
          session.calendar = { key, expires: current + 5000, promise: readBlocks(session, from, to) }
        }
        const snapshot = session.calendar
        try {
          const blocks = await snapshot.promise
          if (!sessions.has(session.id)) throw new ApiError(401, 'reconnect')
          return json(res, 200, { calendarKey: session.calendarKey, fetchedAt: now(), from, to, blocks })
        } catch (error) {
          if (session.calendar === snapshot) session.calendar = undefined
          throw error
        }
      }
      if (route === 'POST /api/explain') {
        if (!session?.token) throw new ApiError(401, 'reconnect')
        if (!ai.apiKey) throw new ApiError(503, 'not-configured')
        const facts = verifiedFacts(await readJson(req))
        if (!facts) throw new ApiError(400, 'invalid-facts')
        const current = now()
        if (current - (session.aiWindow ?? -Infinity) >= 60_000) {
          session.aiWindow = current
          session.aiCount = 0
        }
        if (session.aiCount >= 5) throw new ApiError(429, 'rate-limited')
        session.aiCount++
        const explanation = await explainPlan(facts, ai, fetcher)
        if (!explanation) throw new ApiError(502, 'explanation-unavailable')
        return json(res, 200, { explanation })
      }
      return json(res, 404, { error: 'not-found' })
    } catch (error) {
      if (error instanceof TravelError) return json(res, error.status, { error: error.code })
      if (error instanceof ApiError) {
        if (error.code === 'reconnect' && session) {
          sessions.delete(session.id)
          writeCookie(res, '', 0)
        }
        return json(res, error.status, { error: error.code })
      }
      if (error instanceof ProviderError && error.status === 429) return json(res, 429, { error: 'rate-limited' })
      return json(res, 502, { error: 'provider-unavailable' })
    }
  }
}
