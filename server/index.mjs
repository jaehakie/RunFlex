import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { createApi } from './api.mjs'
import { createAccountApi } from './accounts.mjs'

for (const file of ['.env.local', '.env']) {
  try { process.loadEnvFile(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
}

const root = resolve('dist')
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'], ['.png', 'image/png'], ['.svg', 'image/svg+xml'], ['.webp', 'image/webp'],
])

async function serve(req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const path = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!path.startsWith(root + sep) || !mime.has(extname(path))) return res.writeHead(404).end()
    const file = await stat(path)
    if (!file.isFile()) return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': mime.get(extname(path)), 'Content-Length': file.size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': path.startsWith(resolve(root, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(path).on('error', () => res.destroy()).pipe(res)
  } catch {
    res.writeHead(404).end()
  }
}

const api = createApi(process.env)
const accounts = createAccountApi(process.env, { purgeCalendar: api.purgeAccount })
const host = process.env.RUNFLEX_HOST || '127.0.0.1'
const port = Number(process.env.RUNFLEX_PORT || 4174)
const server = createServer((req, res) => { void accounts(req, res, () => api(req, res, () => serve(req, res))) })
server.on('close', () => accounts.close())
server.listen(port, host, () => {
  console.log(`RunFlex listening on http://${host}:${port}`)
})
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close())
