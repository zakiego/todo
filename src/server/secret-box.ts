// Seals a secret the app has to send back out later (another MCP server's bearer
// token), so the database alone doesn't give it away. AES-GCM with a key
// derived from BETTER_AUTH_SECRET by HKDF, a fresh IV each time. Rotating that
// secret makes every sealed value unreadable, and the server asks for its token
// again.

const VERSION = 'v1'
const INFO = 'todo:mcp-server-token'
// Values sealed while the app was called Oslo still open with this one.
const LEGACY_INFO = 'oslo:mcp-server-token'

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

async function keyFrom(secret: string, info = INFO): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function seal(secret: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(secret), new TextEncoder().encode(plain))
  return `${VERSION}.${b64(iv)}.${b64(new Uint8Array(data))}`
}

/** The secret, or null when it was sealed with another key or isn't sealed at all. */
export async function open(secret: string, sealed: string): Promise<string | null> {
  const [version, iv, data] = sealed.split('.')
  if (version !== VERSION || !iv || !data) return null
  for (const info of [INFO, LEGACY_INFO]) {
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await keyFrom(secret, info), unb64(data))
      return new TextDecoder().decode(plain)
    } catch {
      // Not this key: try the next.
    }
  }
  return null
}
