import { createRequire } from 'node:module'

const MIN = 60_000
const DAY = 1440 * MIN
const deviceId = /^[a-f0-9]{32}$/
const jobs = ['proposal', 'workout']

export function pushEndpoint(value) {
  try {
    const url = new URL(value)
    const host = url.hostname
    return typeof value === 'string' && value.length <= 2048 && url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
      (host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com'))
  } catch { return false }
}

function validKey(value, bytes) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(value) && value.length < 100 && Buffer.from(value, 'base64url').length === bytes
}

export function quietAt(preferences, instant) {
  if (!preferences.quiet || preferences.start === preferences.end) return false
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: preferences.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
  const [hours, minutes] = time.split(':').map(Number)
  const minute = hours * 60 + minutes
  return preferences.start < preferences.end ? minute >= preferences.start && minute < preferences.end : minute >= preferences.start || minute < preferences.end
}

export function validatedAlerts(input, now) {
  const { device, subscription, preferences, schedule } = input ?? {}
  if (typeof device !== 'string' || !deviceId.test(device) || !pushEndpoint(subscription?.endpoint) ||
      !validKey(subscription.keys?.p256dh, 65) || !validKey(subscription.keys?.auth, 16) ||
      typeof preferences?.zone !== 'string' || preferences.zone.length > 80 || typeof preferences.quiet !== 'boolean' ||
      ![preferences.start, preferences.end].every((minute) => Number.isInteger(minute) && minute >= 0 && minute < 1440) ||
      !['en', 'ko'].includes(preferences.lang) || !Array.isArray(schedule) || schedule.length > 2) return null
  try { new Intl.DateTimeFormat('en', { timeZone: preferences.zone }).format(now) } catch { return null }
  const types = new Set()
  for (const job of schedule) {
    if (!job || !jobs.includes(job.kind) || types.has(job.kind) || typeof job.id !== 'string' || !/^[a-f0-9]{64}$/.test(job.id) ||
        !Number.isSafeInteger(job.due) || !Number.isSafeInteger(job.expires) || job.expires < job.due ||
        job.due < now - DAY || job.expires > now + 14 * DAY) return null
    types.add(job.kind)
  }
  return {
    device, subscription: { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } },
    preferences: { zone: preferences.zone, quiet: preferences.quiet, start: preferences.start, end: preferences.end, lang: preferences.lang },
    schedule: schedule.map(({ id, kind, due, expires }) => ({ id, kind, due, expires })),
  }
}

export function createPushAlerts(db, env, { now = Date.now, sender } = {}) {
  const keys = { subject: env.RUNFLEX_PUSH_SUBJECT, publicKey: env.RUNFLEX_PUSH_PUBLIC_KEY, privateKey: env.RUNFLEX_PUSH_PRIVATE_KEY }
  if (!db || !keys.subject || !validKey(keys.publicKey, 65) || !validKey(keys.privateKey, 32)) return null
  const send = sender ?? createRequire(import.meta.url)('web-push').sendNotification
  db.exec(`CREATE TABLE IF NOT EXISTS account_push (
    device TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    session_token TEXT NOT NULL REFERENCES account_sessions(token) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE, subscription TEXT NOT NULL, preferences TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_jobs (
    device TEXT NOT NULL REFERENCES account_push(device) ON DELETE CASCADE, kind TEXT NOT NULL,
    id TEXT NOT NULL, due INTEGER NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(device, kind)
  );
  CREATE INDEX IF NOT EXISTS push_jobs_due ON push_jobs(due);
  CREATE TABLE IF NOT EXISTS push_receipts (
    device TEXT NOT NULL REFERENCES account_push(device) ON DELETE CASCADE,
    id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(device, id)
  );`)
  let running = false
  let live = true

  function update(input, account, token) {
    const entry = validatedAlerts(input, now())
    if (!entry) return false
    const { device, subscription, preferences, schedule } = entry
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM account_push WHERE endpoint = ? AND account_id = ? AND device != ?').run(subscription.endpoint, account, device)
      const result = db.prepare(`INSERT INTO account_push VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(device) DO UPDATE SET
        session_token = excluded.session_token, endpoint = excluded.endpoint, subscription = excluded.subscription,
        preferences = excluded.preferences WHERE account_push.account_id = excluded.account_id`).run(device, account, token,
        subscription.endpoint, JSON.stringify(subscription), JSON.stringify(preferences))
      if (!result.changes) { db.exec('ROLLBACK'); return false }
      const previous = db.prepare('SELECT * FROM push_jobs WHERE device = ?').all(device)
      db.prepare('DELETE FROM push_jobs WHERE device = ?').run(device)
      const insert = db.prepare('INSERT INTO push_jobs VALUES (?, ?, ?, ?, ?)')
      for (const job of schedule) {
        const old = previous.find((candidate) => candidate.id === job.id)
        insert.run(device, job.kind, job.id, old?.due ?? job.due, old?.expires ?? job.expires)
      }
      db.exec('COMMIT')
      return true
    } catch { db.exec('ROLLBACK'); return false }
  }

  function remove(device, account, token) {
    if (typeof device !== 'string' || !deviceId.test(device)) return false
    db.prepare('DELETE FROM account_push WHERE device = ? AND account_id = ? AND session_token = ?').run(device, account, token)
    return true
  }

  async function flush() {
    if (running || !live) return
    running = true
    try {
      const at = now()
      db.prepare('DELETE FROM account_sessions WHERE expires <= ?').run(at)
      db.prepare('DELETE FROM push_jobs WHERE expires < ?').run(at)
      db.prepare('DELETE FROM push_receipts WHERE at < ?').run(at - 31 * DAY)
      const rows = db.prepare(`SELECT j.*, p.subscription, p.preferences FROM push_jobs j JOIN account_push p ON p.device = j.device
        WHERE j.due <= ? AND NOT EXISTS (SELECT 1 FROM push_receipts r WHERE r.device = j.device AND r.id = j.id) LIMIT 100`).all(at)
      for (const row of rows) {
        if (!live) break
        const preferences = JSON.parse(row.preferences)
        if (quietAt(preferences, at)) continue
        const claimed = db.prepare(`INSERT OR IGNORE INTO push_receipts SELECT device, id, ? FROM push_jobs
          WHERE device = ? AND id = ? AND due <= ? AND expires >= ?`).run(at, row.device, row.id, at, at)
        if (!claimed.changes) continue
        try {
          await send(JSON.parse(row.subscription), JSON.stringify({ kind: row.kind, lang: preferences.lang, tag: row.id }),
            { vapidDetails: keys, TTL: Math.max(0, Math.floor((row.expires - at) / 1000)), timeout: 5000 })
        } catch (error) {
          if (!live) break
          if ([404, 410].includes(error.statusCode)) db.prepare('DELETE FROM account_push WHERE device = ?').run(row.device)
          else if (error.statusCode === 429 || error.statusCode >= 500) {
            db.prepare('UPDATE push_jobs SET due = ? WHERE device = ? AND id = ?').run(now() + 5 * MIN, row.device, row.id)
            db.prepare('DELETE FROM push_receipts WHERE device = ? AND id = ?').run(row.device, row.id)
          }
        }
      }
    } finally { running = false }
  }

  const timer = setInterval(() => void flush().catch((error) => console.error('RunFlex push queue failed', error.code ?? error.name)), 30_000)
  timer.unref()
  return { publicKey: keys.publicKey, update, remove, flush, close: () => { live = false; clearInterval(timer) } }
}
