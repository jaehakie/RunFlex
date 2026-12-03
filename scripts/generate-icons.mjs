// Draws the PWA icons as PNG files in public/: a running track on a teal tile.
// Run with: node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const TEAL = [15, 118, 110]
const WHITE = [255, 255, 255]
const AMBER = [251, 191, 36]

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  const S = 4 // supersampling per axis
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const [pr, pg, pb, pa] = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size)
          r += pr * pa; g += pg * pa; b += pb * pa; a += pa
        }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4
      raw[o] = a ? Math.round(r / a) : 0
      raw[o + 1] = a ? Math.round(g / a) : 0
      raw[o + 2] = a ? Math.round(b / a) : 0
      raw[o + 3] = Math.round((a / (S * S)) * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Distance from (x, y) to a horizontal capsule centred at (0.5, 0.5). */
function capsuleDistance(x, y, halfLength, radius) {
  const dx = Math.max(Math.abs(x - 0.5) - halfLength, 0)
  return Math.hypot(dx, y - 0.5) - radius
}

function icon({ scale, rounded }) {
  return (x, y) => {
    if (rounded) {
      const r = 0.22
      const cx = Math.min(Math.max(x, r), 1 - r)
      const cy = Math.min(Math.max(y, r), 1 - r)
      if (Math.hypot(x - cx, y - cy) > r) return [0, 0, 0, 0]
    }
    const u = 0.5 + (x - 0.5) / scale
    const v = 0.5 + (y - 0.5) / scale
    if (Math.hypot(u - 0.69, v - 0.31) < 0.078) return [...AMBER, 1]
    if (Math.abs(capsuleDistance(u, v, 0.15, 0.19)) < 0.04) return [...WHITE, 1]
    return [...TEAL, 1]
  }
}

const out = (name, size, opts) => writeFileSync(new URL(`../public/${name}`, import.meta.url), png(size, icon(opts)))
out('pwa-192x192.png', 192, { scale: 1, rounded: true })
out('pwa-512x512.png', 512, { scale: 1, rounded: true })
out('pwa-maskable-512x512.png', 512, { scale: 0.72, rounded: false })
out('apple-touch-icon.png', 180, { scale: 0.86, rounded: false })
console.log('Icons written to public/')
