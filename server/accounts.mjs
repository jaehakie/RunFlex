import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { createPushAlerts } from './pushAlerts.mjs'

const derive = promisify(scrypt)
const SESSION_MS = 14 * 86_400_000
const MAX_BYTES = 2 * 1024 * 1024
const cookie = 'runflex_account'
const passwordOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }
const dataKeys = new Set(['runflex.workspace', 'runflex.trip', 'runflex.trips'])

class AccountError extends Error {
  constructor(status, code) { super(code); this.status = status }
}

const fail = (status, code) => { throw new AccountError(status, code) }
const tokenHash = (token) => createHash('sha256').update(token).digest('hex')
const ownRecord = (value) => value && typeof value === 'object' && !Array.isArray(value)

function originOf(value) {
  if (!value) return null
  const url = new URL(value)
  if (value !== url.origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Account storage requires an HTTPS app origin or a loopback development origin')
  }
  return value
}

async function bodyOf(req, limit = MAX_BYTES) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'json-required')
  if (Number(req.headers['content-length']) > limit) fail(413, 'too-large')
  const chunks = []
  let total = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length
    if (total > limit) fail(413, 'too-large')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail(400, 'invalid-request') }
}

function normalizedSnapshot(data) {
  if (!ownRecord(data)) fail(400, 'invalid-workspace')
  const normalized = {}
  for (const key of Object.keys(data).sort()) {
    if (!dataKeys.has(key) || typeof data[key] !== 'string') fail(400, 'invalid-workspace')
    try {
      const decoded = JSON.parse(data[key])
      if (key === 'runflex.workspace' && (!ownRecord(decoded) || decoded.version !== 1 || !ownRecord(decoded.sessions))) fail(400, 'invalid-workspace')
      if (key === 'runflex.trip' && !ownRecord(decoded)) fail(400, 'invalid-workspace')
      if (key === 'runflex.trips' && !Array.isArray(decoded) && !ownRecord(decoded)) fail(400, 'invalid-workspace')
    } catch { fail(400, 'invalid-workspace') }
    normalized[key] = data[key]
  }
  return JSON.stringify(normalized)
}

function openDatabase(path) {
  const file = path === ':memory:' ? path : resolve(path)
  if (file !== ':memory:') {
    const dir = dirname(file)
    const publicRoot = resolve('dist')
    if (file === publicRoot || file.startsWith(publicRoot + sep)) throw new Error('Keep the account database outside public assets')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const realDir = realpathSync(dir)
    if (realDir === publicRoot || realDir.startsWith(publicRoot + sep)) throw new Error('Keep the account database outside public assets')
  }
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const db = new DatabaseSync(file)
  if (file !== ':memory:' && process.platform !== 'win32') chmodSync(file, 0o600)
  db.exec(`PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0, snapshot TEXT, updated INTEGER
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      token TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires);`)
  return db
}

export function createAccountApi(env, { now = Date.now, pushSender, purgeCalendar = () => {}, logError = (error) => console.error('RunFlex account operation failed', error.code ?? error.name) } = {}) {
  const path = env.RUNFLEX_ACCOUNT_DB
  const origin = path && originOf(env.RUNFLEX_ORIGIN)
  if (path && !origin) throw new Error('Set RUNFLEX_ORIGIN to enable account storage')
  const db = origin ? openDatabase(path) : null
  const push = createPushAlerts(db, env, { now, sender: pushSender })
  const attempts = new Map()
  const fallbackSalt = randomBytes(16).toString('hex')
  const accountById = db?.prepare('SELECT * FROM accounts WHERE id = ?')
  const accountByHandle = db?.prepare('SELECT * FROM accounts WHERE handle = ?')
  const session = db?.prepare(`SELECT a.* FROM accounts a JOIN account_sessions s ON s.account_id = a.id WHERE s.token = ? AND s.expires > ?`)
  const publicUser = (account) => ({ id: account.id, handle: account.handle })
  const head = (account) => ({ revision: account.revision, updated: account.updated, data: account.snapshot === null ? null : JSON.parse(account.snapshot) })
  const send = (res, status, data) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(data))
  const passwordHash = (value, salt) => derive(value, Buffer.from(salt, 'hex'), 32, passwordOptions)

  function cookieOf(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)runflex_account=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]
  }

  function setCookie(res, value, seconds) {
    res.setHeader('Set-Cookie', `${cookie}=${value}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${seconds}${origin?.startsWith('https:') ? '; Secure' : ''}`)
  }

  function removeSession(req, res) {
    const value = cookieOf(req)
    if (value) db.prepare('DELETE FROM account_sessions WHERE token = ?').run(tokenHash(value))
    setCookie(res, '', 0)
  }

  function throttle(req) {
    const address = req.socket.remoteAddress ?? 'unknown'
    const timestamp = now()
    for (const [key, entry] of attempts) if (entry.until <= timestamp) attempts.delete(key)
    const entry = attempts.get(address) ?? { count: 0, until: timestamp + 60_000 }
    if (entry.count >= 15 || (attempts.size >= 10_000 && !attempts.has(address))) fail(429, 'too-many-attempts')
    entry.count++
    attempts.set(address, entry)
  }

  async function credentials(req, res, register) {
    throttle(req)
    const body = await bodyOf(req, 4096)
    const handle = typeof body?.handle === 'string' ? body.handle.trim().toLowerCase() : ''
    const password = body?.password
    if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(handle) || typeof password !== 'string' || password.length < 12 || password.length > 128) {
      fail(400, 'invalid-credentials')
    }
    let account = accountByHandle.get(handle)
    if (register) {
      const salt = randomBytes(16).toString('hex')
      const hash = await passwordHash(password, salt)
      const id = randomBytes(16).toString('hex')
      const added = db.prepare('INSERT OR IGNORE INTO accounts(id, handle, salt, password) VALUES (?, ?, ?, ?)')
        .run(id, handle, salt, hash.toString('hex'))
      if (!added.changes) fail(409, 'handle-in-use')
      account = accountById.get(id)
    } else {
      const hash = await passwordHash(password, account?.salt ?? fallbackSalt)
      if (!account || !timingSafeEqual(hash, Buffer.from(account.password, 'hex'))) fail(401, 'incorrect-login')
    }
    const old = cookieOf(req)
    if (old) db.prepare('DELETE FROM account_sessions WHERE token = ?').run(tokenHash(old))
    db.prepare('DELETE FROM account_sessions WHERE expires <= ?').run(now())
    const token = randomBytes(32).toString('base64url')
    db.prepare('INSERT INTO account_sessions(token, account_id, expires) VALUES (?, ?, ?)').run(tokenHash(token), account.id, now() + SESSION_MS)
    setCookie(res, token, SESSION_MS / 1000)
    send(res, register ? 201 : 200, { user: publicUser(account), head: head(account) })
  }

  const handle = async (req, res, next) => {
    const url = (req.url ?? '').split('?')[0]
    try {
      const value = cookieOf(req)
      if (!url.startsWith('/api/')) return next()
      const account = value && session?.get(tokenHash(value), now())
      if (!url.startsWith('/api/account/')) {
        req.runflexAccountId = account?.id ?? null
        return next()
      }
      const route = url.slice('/api/account/'.length)
      if (route === 'session' && req.method === 'GET') return send(res, 200, { configured: Boolean(db), user: account ? publicUser(account) : null })
      if (route === 'health' && req.method === 'GET') return send(res, 200, { configured: Boolean(db), ready: db ? db.prepare('SELECT 1').get() !== undefined : true })
      if (!db) fail(503, 'accounts-disabled')
      if (req.method !== 'GET' && req.headers.origin !== origin) fail(403, 'origin-mismatch')
      if (route === 'register' && req.method === 'POST') return await credentials(req, res, true)
      if (route === 'login' && req.method === 'POST') return await credentials(req, res, false)
      if (route === 'logout' && req.method === 'POST') { removeSession(req, res); return send(res, 200, {}) }
      if (!account) fail(401, 'sign-in-required')
      if (route === 'push' && req.method === 'GET') return send(res, 200, { publicKey: push?.publicKey ?? null })
      if (route === 'push' && ['PUT', 'DELETE'].includes(req.method)) {
        if (!push) fail(503, 'push-disabled')
        const payload = await bodyOf(req, 8192)
        if (payload?.accountId !== account.id || !session.get(tokenHash(value), now())) fail(401, 'sign-in-required')
        const valid = req.method === 'PUT' ? push.update(payload, account.id, tokenHash(value)) : push.remove(payload.device, account.id, tokenHash(value))
        if (!valid) fail(400, 'invalid-alert-settings')
        return send(res, 200, {})
      }
      if (route === 'workspace' && req.method === 'GET') {
        if (req.headers['x-runflex-account'] !== account.id) fail(401, 'sign-in-required')
        return send(res, 200, head(account))
      }
      if (route === 'workspace' && req.method === 'PUT') {
        const payload = await bodyOf(req)
        if (payload?.accountId !== account.id || !Number.isSafeInteger(payload?.revision) || payload.revision < 0) fail(400, 'invalid-workspace')
        const snapshot = normalizedSnapshot(payload.data)
        db.exec('BEGIN IMMEDIATE')
        let updated, current
        try {
          updated = db.prepare(`UPDATE accounts SET revision = revision + 1, snapshot = ?, updated = ?
            WHERE id = ? AND revision = ? AND (snapshot IS NULL OR snapshot != ?)
            AND EXISTS (SELECT 1 FROM account_sessions WHERE token = ? AND expires > ? AND account_id = accounts.id)`)
            .run(snapshot, now(), account.id, payload.revision, snapshot, tokenHash(value), now())
          current = session.get(tokenHash(value), now())
          if (!current) fail(401, 'sign-in-required')
          db.exec('COMMIT')
        } catch (error) { db.exec('ROLLBACK'); throw error }
        if (!updated.changes && current.snapshot !== snapshot) return send(res, 409, { error: 'revision-conflict', head: head(current) })
        return send(res, 200, head(current))
      }
      if (route === 'delete' && req.method === 'POST') {
        throttle(req)
        const payload = await bodyOf(req, 4096)
        const password = payload?.password
        if (payload?.accountId !== account.id || typeof password !== 'string' || password.length < 12 || password.length > 128 ||
            !timingSafeEqual(await passwordHash(password, account.salt), Buffer.from(account.password, 'hex'))) fail(401, 'incorrect-login')
        db.exec('BEGIN IMMEDIATE')
        try {
          const deleted = db.prepare('DELETE FROM accounts WHERE id = ? AND EXISTS (SELECT 1 FROM account_sessions WHERE token = ? AND expires > ? AND account_id = accounts.id)')
            .run(account.id, tokenHash(value), now())
          if (!deleted.changes) fail(401, 'sign-in-required')
          purgeCalendar(account.id)
          db.exec('COMMIT')
        } catch (error) { db.exec('ROLLBACK'); throw error }
        setCookie(res, '', 0)
        return send(res, 200, {})
      }
      fail(404, 'unknown-endpoint')
    } catch (error) {
      if (!(error instanceof AccountError)) logError(error)
      send(res, error instanceof AccountError ? error.status : 503, { error: error instanceof AccountError ? error.message : 'account-unavailable' })
    }
  }
  handle.flushPush = () => push?.flush()
  handle.close = () => { push?.close(); db?.close() }
  return handle
}
