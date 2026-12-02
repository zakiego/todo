import { describe, expect, it } from 'vitest'
import { open, seal } from './secret-box'

const SECRET = 'test-secret-that-is-long-enough'

// The same AES-GCM sealing secret-box.ts does, under another HKDF info string.
async function sealWith(info: string, plain: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  )
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)))
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
  return `v1.${b64(iv)}.${b64(data)}`
}

describe('secret-box', () => {
  it('opens what it sealed', async () => {
    expect(await open(SECRET, await seal(SECRET, 'bearer-123'))).toBe('bearer-123')
  })

  it('opens a value sealed while the app was called Oslo', async () => {
    expect(await open(SECRET, await sealWith('oslo:mcp-server-token', 'bearer-old'))).toBe('bearer-old')
  })

  it('returns null for another secret, another key or a value that was never sealed', async () => {
    expect(await open('another-secret-entirely', await seal(SECRET, 'x'))).toBeNull()
    expect(await open(SECRET, await sealWith('something-else', 'x'))).toBeNull()
    expect(await open(SECRET, 'plain-token')).toBeNull()
  })
})
