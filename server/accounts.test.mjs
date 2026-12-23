import { Readable } from 'node:stream'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAccountApi } from './accounts.mjs'
import { pushEndpoint, quietAt } from './pushAlerts.mjs'

const origin = 'http://localhost:4174'
const password = 'test-only-passphrase-1'
const env = { RUNFLEX_ORIGIN: origin, RUNFLEX_ACCOUNT_DB: ':memory:' }

// These tests use the production password derivation parameters even during parallel runs.
vi.setConfig({ testTimeout: 20_000 })

function request(api, route, { method = 'GET', cookie = '', body, account, source = origin } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.url = `/api/account/${route}`
  req.method = method
  req.headers = { cookie, origin: source, 'content-type': 'application/json', 'x-runflex-account': account }
  req.socket = { remoteAddress: 'test' }
  return new Promise((resolve, reject) => {
    const headers = {}
    let status
    const res = {
      setHeader(name, value) { headers[name] = value },
      writeHead(code, values) { status = code; Object.assign(headers, values); return this },
      end(data) { resolve({ status, headers, body: JSON.parse(data), cookie: headers['Set-Cookie']?.split(';')[0] }) },
    }
    api(req, res, () => reject(new Error('Unhandled request'))).catch(reject)
  })
}

const sign = (api, route, handle) => request(api, route, { method: 'POST', body: { handle, password } })
const records = (marker) => ({ 'runflex.workspace': JSON.stringify({ version: 1, sessions: {}, marker }) })
const save = (api, owner, revision, data) => request(api, 'workspace', {
  method: 'PUT', cookie: owner.cookie, body: { accountId: owner.body.user.id, revision, data },
})
const get = (api, who) => request(api, 'workspace', { cookie: who.cookie, account: who.body.user.id })

describe('account workspace API', () => {
  it('isolates account data and accepts an equivalent two-device write only once', async () => {
    const api = createAccountApi(env)
    try {
      const first = await sign(api, 'register', 'runner-one')
      const phone = await sign(api, 'login', 'runner-one')
      const other = await sign(api, 'register', 'runner-two')
      expect(first.status).toBe(201)
      expect(first.headers['Set-Cookie']).toContain('HttpOnly; SameSite=Lax')
      const writes = await Promise.all([save(api, first, 0, records('confirmed')), save(api, phone, 0, records('confirmed'))])
      expect(writes.map((result) => [result.status, result.body.revision])).toEqual([[200, 1], [200, 1]])
      expect((await save(api, phone, 0, records('competing'))).body).toMatchObject({ error: 'revision-conflict', head: { revision: 1, data: records('confirmed') } })
      expect((await get(api, other)).body.data).toBeNull()
      expect((await request(api, 'workspace', { cookie: phone.cookie, account: other.body.user.id })).status).toBe(401)
      expect((await request(api, 'workspace', { method: 'PUT', cookie: first.cookie, body: {}, source: 'https://wrong.example' })).status).toBe(403)
    } finally { api.close() }
  })

  it('recovers sessions and revisions from disk and a copied backup after closing', async () => {
    const path = await mkdtemp(join(tmpdir(), 'runflex-accounts-'))
    const main = join(path, 'accounts.sqlite')
    let api = createAccountApi({ ...env, RUNFLEX_ACCOUNT_DB: main })
    try {
      const first = await sign(api, 'register', 'backed-up-runner')
      await save(api, first, 0, records('after a check-in'))
      api.close()
      api = undefined
      const backup = join(path, 'restored.sqlite')
      await copyFile(main, backup)
      api = createAccountApi({ ...env, RUNFLEX_ACCOUNT_DB: backup })
      expect((await get(api, first)).body).toMatchObject({ revision: 1, data: records('after a check-in') })
    } finally { api?.close(); await rm(path, { recursive: true }) }
  })

  it('uses a Secure session cookie at the configured HTTPS origin', async () => {
    const publicOrigin = 'https://runflex.example'
    const api = createAccountApi({ ...env, RUNFLEX_ORIGIN: publicOrigin })
    try {
      const response = await request(api, 'register', { method: 'POST', source: publicOrigin, body: { handle: 'https-fixture', password } })
      expect(response.status).toBe(201)
      expect(response.headers['Set-Cookie']).toMatch(/HttpOnly; SameSite=Lax; .*; Secure$/)
    } finally { api.close() }
  })

  it('expires sessions, logs out one device and deletes all account copies with a verified password', async () => {
    let time = Date.now()
    const api = createAccountApi(env, { now: () => time })
    try {
      const first = await sign(api, 'register', 'deletion-test')
      time += 15 * 86_400_000
      expect((await get(api, first)).status).toBe(401)
      const phone = await sign(api, 'login', 'deletion-test')
      const laptop = await sign(api, 'login', 'deletion-test')
      await request(api, 'logout', { method: 'POST', cookie: phone.cookie })
      expect((await get(api, phone)).status).toBe(401)
      expect((await get(api, laptop)).status).toBe(200)
      const remove = (value) => request(api, 'delete', { method: 'POST', cookie: laptop.cookie, body: { accountId: laptop.body.user.id, password: value } })
      expect((await remove('wrong-test-password')).status).toBe(401)
      expect((await remove(password)).status).toBe(200)
      expect((await get(api, laptop)).status).toBe(401)
      expect((await sign(api, 'login', 'deletion-test')).status).toBe(401)
    } finally { api.close() }
  })

  it('holds push during quiet hours, sends the same alert once, and stops when device consent is removed', async () => {
    let time = Date.parse('2026-12-11T15:30:00Z')
    const key = (length) => Buffer.alloc(length, 1).toString('base64url')
    const delivered = []
    const api = createAccountApi({ ...env, RUNFLEX_PUSH_SUBJECT: 'mailto:test@example.com',
      RUNFLEX_PUSH_PUBLIC_KEY: key(65), RUNFLEX_PUSH_PRIVATE_KEY: key(32) }, {
      now: () => time, pushSender: async (_subscription, payload) => { delivered.push(JSON.parse(payload)) },
    })
    try {
      const who = await sign(api, 'register', 'push-runner')
      const policy = { zone: 'Asia/Seoul', quiet: true, start: 22 * 60, end: 7 * 60, lang: 'ko' }
      const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/fixture', keys: { p256dh: key(65), auth: key(16) } }
      const body = { accountId: who.body.user.id, device: 'e'.repeat(32), preferences: policy, subscription,
        schedule: [{ id: 'f'.repeat(64), kind: 'proposal', due: time, expires: time + 43_200_000 }] }
      const alerts = (method, payload) => request(api, 'push', { method, cookie: who.cookie, body: payload })
      expect(pushEndpoint('http://127.0.0.1/fixture')).toBe(false)
      expect(pushEndpoint('https://fcm.googleapis.com.invalid/fixture')).toBe(false)
      expect((await alerts('PUT', body)).status).toBe(200)
      expect(quietAt(policy, time)).toBe(true)
      await api.flushPush()
      expect(delivered.length).toBe(0)
      time += 7 * 3600_000
      await api.flushPush()
      expect(delivered).toEqual([{ kind: 'proposal', lang: 'ko', tag: 'f'.repeat(64) }])
      await alerts('PUT', body)
      await api.flushPush()
      expect(delivered.length).toBe(1)
      await alerts('DELETE', body)
      await api.flushPush()
      expect(delivered.length).toBe(1)
    } finally { api.close() }
  })
})
