// Draws the launch frames iOS shows a Home Screen app while it starts: the app's
// background with the logo's dot in the middle, light and dark, one per iPhone
// size in src/lib/splash-screens.json. iOS ignores the manifest for this and only
// takes an exact match on size, so each one has to exist.
//
//   node scripts/gen-splash.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const SCREENS = JSON.parse(readFileSync('src/lib/splash-screens.json', 'utf8'))
const THEMES = {
  // --background and --brand in app.css, in hex.
  light: { bg: [0xfd, 0xfb, 0xf7], dot: [0xe2, 0x93, 0x3a] },
  dark: { bg: [0x0d, 0x0c, 0x0a], dot: [0xec, 0xa5, 0x5a] },
}
const DOT_RADIUS = 22 // in points

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

function png(width, height, { bg, dot }, radius) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y++) {
    let at = y * (width * 3 + 1) + 1
    for (let x = 0; x < width; x++) {
      // A soft pixel at the edge, so the circle doesn't look stepped.
      const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)))
      for (let i = 0; i < 3; i++) raw[at++] = Math.round(bg[i] + (dot[i] - bg[i]) * cover)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

mkdirSync('public/splash', { recursive: true })
for (const { width, height, ratio } of SCREENS) {
  for (const [name, theme] of Object.entries(THEMES)) {
    const file = `public/splash/${width}x${height}-${ratio}x-${name}.png`
    writeFileSync(file, png(width * ratio, height * ratio, theme, DOT_RADIUS * ratio))
    console.log(file)
  }
}
