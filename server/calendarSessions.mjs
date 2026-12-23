import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const format = 'runflex.calendar-sessions.v1'

/** Optional encrypted, single-process storage for authorized calendar sessions. */
export function calendarSessions(env, now) {
  const sessions = new Map()
  if (!env.RUNFLEX_SESSION_FILE) return { sessions, save() {} }

  const path = resolve(env.RUNFLEX_SESSION_FILE)
  const secret = env.RUNFLEX_SESSION_SECRET
  if (!/^[a-fA-F0-9]{64}$/.test(secret ?? '')) {
    throw new Error('RUNFLEX_SESSION_SECRET must contain 64 hexadecimal characters when a session file is enabled')
  }
  const key = Buffer.from(secret, 'hex')
  let encoded
  try { encoded = readFileSync(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (encoded) {
    try {
      const data = JSON.parse(encoded.toString('utf8'))
      if (data.format !== format) throw new Error('Unsupported session file')
      const decrypt = createDecipheriv('aes-256-gcm', key, Buffer.from(data.nonce, 'base64'))
      decrypt.setAAD(Buffer.from(format))
      decrypt.setAuthTag(Buffer.from(data.tag, 'base64'))
      const saved = JSON.parse(Buffer.concat([decrypt.update(Buffer.from(data.body, 'base64')), decrypt.final()]))
      for (const session of saved) {
        if (session.token && session.expires > now()) sessions.set(session.id, session)
      }
    } catch (error) {
      throw new Error('Could not read the encrypted calendar sessions', { cause: error })
    }
  }

  function save() {
    const saved = [...sessions.values()].filter((s) => s.token && s.expires > now())
      .map(({ id, expires, accountId, calendarKey, token, aiWindow, aiCount }) => ({ id, expires, accountId, calendarKey, token, aiWindow, aiCount }))
    const nonce = randomBytes(12)
    const encrypt = createCipheriv('aes-256-gcm', key, nonce)
    encrypt.setAAD(Buffer.from(format))
    const body = Buffer.concat([encrypt.update(JSON.stringify(saved)), encrypt.final()])
    const data = JSON.stringify({ format, nonce: nonce.toString('base64'), tag: encrypt.getAuthTag().toString('base64'), body: body.toString('base64') })
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const staged = `${path}.${randomBytes(8).toString('hex')}.tmp`
    try {
      writeFileSync(staged, data, { mode: 0o600, flag: 'wx' })
      renameSync(staged, path)
    } finally { rmSync(staged, { force: true }) }
  }
  return { sessions, save }
}
