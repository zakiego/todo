#!/usr/bin/env node
// Mint a LOCAL Better Auth session and print a ready-to-paste cookie, so you can
// open the local app already logged in, no password typing, no re-login.
//
//   node scripts/dev-login.mjs [--email you@example.com] [--port 3000]
//
// Pairs with `pnpm db:pull` (scripts/pull-prod.mjs), which copies your prod user
// (incl. password hash) and data into the local D1 so this session resolves to
// your real account.
//
// LOCAL ONLY. It inserts a `session` row into the gitignored .wrangler D1 and
// signs the cookie with BETTER_AUTH_SECRET from .dev.vars. Each checkout
// has its own random secret, so the printed cookie is valid for THIS
// workspace only, which is exactly why we can't reuse a prod-signed cookie and
// must mint a fresh one here.
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DB = 'oslo'
// Default Better Auth cookie name on http (no __Secure- prefix): `<prefix>.<name>`.
// Todo sets no custom cookiePrefix, so the prefix is Better Auth's default.
const COOKIE_NAME = 'better-auth.session_token'
const SESSION_TTL_SEC = 60 * 60 * 24 * 7 // 7 days, matches Better Auth's default.

const localWrangler = resolve(ROOT, 'node_modules/.bin/wrangler')
const useLocalBin = existsSync(localWrangler)

// Run a SQL command against the LOCAL D1 and return its rows. CI=true keeps
// wrangler non-interactive so it never blocks on a confirm prompt.
export function runD1Local(sql) {
  const baseArgs = ['d1', 'execute', DB, '--local', '--json', '--command', sql]
  const cmd = useLocalBin ? localWrangler : 'npx'
  const args = useLocalBin ? baseArgs : ['wrangler', ...baseArgs]
  let out
  try {
    out = execFileSync(cmd, args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: 'true' },
    })
  } catch (e) {
    throw new Error((e.stderr || '').toString().trim() || e.message)
  }
  const start = out.indexOf('[')
  return JSON.parse(start >= 0 ? out.slice(start) : out)[0]?.results ?? []
}

const esc = (s) => String(s).replace(/'/g, "''")

// Read BETTER_AUTH_SECRET / BETTER_AUTH_URL from the gitignored .dev.vars.
export function readDevVars() {
  const p = resolve(ROOT, '.dev.vars')
  if (!existsSync(p)) {
    throw new Error('.dev.vars not found. Create it first (see README).')
  }
  const text = readFileSync(p, 'utf8')
  const get = (k) => (text.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1]?.trim()
  const secret = get('BETTER_AUTH_SECRET')
  const url = get('BETTER_AUTH_URL') || 'http://localhost:3000'
  if (!secret) throw new Error('BETTER_AUTH_SECRET missing from .dev.vars')
  return { secret, url }
}

// Choose which user to log in as. With --email, match exactly. Otherwise pick the
// lone account; error if there is more than one so you must disambiguate.
export function pickUser(emailArg) {
  const users = runD1Local('SELECT id, name, email FROM user')
  if (!users.length) {
    throw new Error('No users in local D1. Run `pnpm db:pull` first to copy prod data.')
  }
  if (emailArg) {
    const u = users.find((x) => x.email.toLowerCase() === emailArg.toLowerCase())
    if (!u) {
      throw new Error(`No local user "${emailArg}". Have: ${users.map((x) => x.email).join(', ')}`)
    }
    return u
  }
  if (users.length > 1) {
    throw new Error(`Multiple users: pass --email. Candidates: ${users.map((x) => x.email).join(', ')}`)
  }
  return users[0]
}

// Insert a fresh session row and build the signed cookie value. Better Auth
// stores `encodeURIComponent(`${token}.${HMAC_SHA256_base64(secret, token)}`)`
// (see better-call signCookieValue); we reproduce that byte-for-byte. The
// timestamp columns are Drizzle `mode: 'timestamp'` (epoch SECONDS), so we write
// seconds, not milliseconds.
export function mintLocalSession(emailArg, urlOverride) {
  const { secret, url } = readDevVars()
  const user = pickUser(emailArg)
  const token = randomBytes(32).toString('base64url')
  const id = randomBytes(16).toString('hex')
  const now = Math.floor(Date.now() / 1000)
  const expires = now + SESSION_TTL_SEC
  runD1Local(
    `INSERT INTO session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id) ` +
      `VALUES ('${id}', ${expires}, '${esc(token)}', ${now}, ${now}, NULL, 'dev-login', '${esc(user.id)}')`,
  )
  const sig = createHmac('sha256', secret).update(token, 'utf8').digest('base64')
  const cookieValue = encodeURIComponent(`${token}.${sig}`)
  return { user, url: urlOverride || url, cookieName: COOKIE_NAME, cookieValue }
}

export function printSnippet({ user, url, cookieName, cookieValue }) {
  const snippet = `document.cookie='${cookieName}=${cookieValue}; path=/; max-age=${SESSION_TTL_SEC}'`
  console.log(`\n✓ Minted a local session for ${user.email} (${user.name}).\n`)
  console.log('Log in WITHOUT a password:')
  console.log(`  1. Open ${url}`)
  console.log('  2. DevTools → Console, paste this, press Enter:\n')
  console.log(`     ${snippet}\n`)
  console.log('  3. Reload and you are logged in.\n')
}

function main() {
  const argv = process.argv.slice(2)
  const opt = (n) => {
    const i = argv.indexOf(`--${n}`)
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined
  }
  const port = opt('port')
  const url = port ? `http://localhost:${port}` : undefined
  try {
    printSnippet(mintLocalSession(opt('email'), url))
  } catch (e) {
    console.error(`Error: ${e.message}`)
    process.exit(1)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
