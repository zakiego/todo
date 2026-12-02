#!/usr/bin/env node
// Mint / list / revoke personal MCP bearer tokens for the Todo MCP server.
//
//   node scripts/mcp-token.mjs --email you@example.com [--label laptop] [--remote] [--url https://todo.example.com]
//   node scripts/mcp-token.mjs --email you@example.com --scope changes:read --label recall [--remote]
//   node scripts/mcp-token.mjs --list [--remote]
//   node scripts/mcp-token.mjs --revoke <token or token id from --list> [--remote]
//   node scripts/mcp-token.mjs --hash-existing [--remote]
//
// Talks to D1 through `wrangler d1 execute`. Defaults to the --local database;
// pass --remote to target the deployed Cloudflare D1 (needs `wrangler login`).
//
// The database keeps only the SHA-256 hex of each token, so a minted token is
// shown once and can't be read back. --hash-existing turns tokens minted before
// that (still stored as plaintext) into hashes in place; running it again is safe.
//
// --scope: `full` (default) reaches MCP and every REST endpoint; `changes:read`
// reaches only the read-only changes feed, GET /api/v1/changes (for Recall).
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DB = 'oslo'

const argv = process.argv.slice(2)
const remote = argv.includes('--remote')
const scope = remote ? '--remote' : '--local'

function opt(name) {
  const i = argv.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : true
}

// Base URL that goes into the mcporter snippet. Override with --url; otherwise
// remote defaults to a placeholder (edit after you know your deployed origin).
const urlBase =
  typeof opt('url') === 'string'
    ? opt('url')
    : remote
      ? 'https://todo.example.workers.dev'
      : 'http://localhost:3000'

const localWrangler = resolve(ROOT, 'node_modules/.bin/wrangler')
const useLocalBin = existsSync(localWrangler)

function runD1(sql) {
  const baseArgs = ['d1', 'execute', DB, scope, '--json', '--command', sql]
  const cmd = useLocalBin ? localWrangler : 'npx'
  const args = useLocalBin ? baseArgs : ['wrangler', ...baseArgs]
  let out
  try {
    out = execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    const stderr = (e.stderr || '').toString().trim()
    throw new Error(stderr || e.message)
  }
  const start = out.indexOf('[')
  const parsed = JSON.parse(start >= 0 ? out.slice(start) : out)
  return parsed[0]?.results ?? []
}

// Same digest as hashToken in src/server/mcp/tokens.ts: SHA-256 hex of the UTF-8 token.
const sha256 = (t) => createHash('sha256').update(t, 'utf8').digest('hex')
const esc = (s) => String(s).replace(/'/g, "''")
const mask = (t) => (t.length > 12 ? `${t.slice(0, 12)}…${t.slice(-4)}` : t)

function mint() {
  const email = opt('email')
  if (typeof email !== 'string') {
    console.error('Usage: node scripts/mcp-token.mjs --email you@example.com [--label name] [--remote]')
    process.exit(1)
  }
  const label = typeof opt('label') === 'string' ? opt('label') : 'mcp'
  const tokenScope = typeof opt('scope') === 'string' ? opt('scope') : 'full'
  if (!['full', 'changes:read'].includes(tokenScope)) {
    console.error(`Unknown --scope "${tokenScope}". Use full or changes:read.`)
    process.exit(1)
  }
  const users = runD1(`SELECT id, name, email FROM user WHERE email = '${esc(email)}'`)
  if (!users.length) {
    console.error(`No user found with email "${email}" in the ${remote ? 'remote' : 'local'} database. Sign up in the app first.`)
    process.exit(1)
  }
  const u = users[0]
  const token = 'todo_live_' + randomBytes(24).toString('base64url')
  const id = 'mcptok_' + randomBytes(8).toString('hex')
  const now = Math.floor(Date.now() / 1000)
  runD1(
    `INSERT INTO mcp_tokens (id, token, user_id, label, created_at, last_used_at, revoked, scope) ` +
      `VALUES ('${id}', '${sha256(token)}', '${esc(u.id)}', '${esc(label)}', ${now}, NULL, 0, '${tokenScope}')`,
  )
  if (tokenScope === 'changes:read') {
    console.log(`\n✓ Minted a changes:read token for ${u.email} (${u.name}), ${remote ? 'remote' : 'local'} db, label "${label}"\n`)
    console.log(`  ${token}\n`)
    console.log('Shown once. Only its hash is stored, so copy it now.\n')
    console.log(`It only reads the changes feed:\n\n  curl -H 'Authorization: Bearer ${token}' ${urlBase}/api/v1/changes\n`)
    return
  }
  console.log(`\n✓ Minted MCP token for ${u.email} (${u.name}), ${remote ? 'remote' : 'local'} db, label "${label}"\n`)
  console.log(`  ${token}\n`)
  console.log('Shown once. Only its hash is stored, so copy it now.\n')
  console.log('Add to ~/.mcporter/mcporter.json under "mcpServers":\n')
  console.log(
    JSON.stringify(
      {
        todo: {
          description: '[Personal] Todo to-do CRUD',
          baseUrl: `${urlBase}/api/mcp`,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
      null,
      2,
    )
      .split('\n')
      .map((l) => '  ' + l)
      .join('\n'),
  )
  console.log('')
}

function list() {
  const rows = runD1(
    `SELECT t.id, substr(t.token, 1, 10) IN ('todo_live_', 'oslo_live_') AS legacy, t.label, t.revoked, t.scope, t.created_at, t.last_used_at, u.email ` +
      `FROM mcp_tokens t JOIN user u ON u.id = t.user_id ORDER BY t.created_at DESC`,
  )
  if (!rows.length) {
    console.log(`No MCP tokens in the ${remote ? 'remote' : 'local'} database.`)
    return
  }
  console.log(`MCP tokens (${remote ? 'remote' : 'local'}):\n`)
  for (const r of rows) {
    const used = r.last_used_at ? new Date(r.last_used_at * 1000).toISOString() : 'never'
    const status = r.revoked ? 'REVOKED' : 'active'
    const note = r.legacy ? ' (plaintext, run --hash-existing)' : ''
    console.log(`  [${status}] ${r.id}${note}  ${r.email}  label="${r.label}"  scope=${r.scope}  last used: ${used}`)
  }
  console.log('')
}

function revoke() {
  const arg = opt('revoke')
  if (typeof arg !== 'string') {
    console.error('Usage: node scripts/mcp-token.mjs --revoke <token or token id> [--remote]')
    process.exit(1)
  }
  if (arg.startsWith('todo_live_') || arg.startsWith('oslo_live_')) {
    runD1(`UPDATE mcp_tokens SET revoked = 1 WHERE token IN ('${sha256(arg)}', '${esc(arg)}')`)
    console.log(`✓ Revoked ${mask(arg)} (${remote ? 'remote' : 'local'}).`)
  } else {
    runD1(`UPDATE mcp_tokens SET revoked = 1 WHERE id = '${esc(arg)}'`)
    console.log(`✓ Revoked ${arg} (${remote ? 'remote' : 'local'}).`)
  }
}

// Hash every token still stored as plaintext. Each UPDATE re-checks the old
// value, so a row changed in between is left alone.
function hashExisting() {
  const rows = runD1(`SELECT id, token FROM mcp_tokens WHERE substr(token, 1, 10) IN ('todo_live_', 'oslo_live_')`)
  for (const r of rows) {
    runD1(`UPDATE mcp_tokens SET token = '${sha256(r.token)}' WHERE id = '${esc(r.id)}' AND token = '${esc(r.token)}'`)
  }
  console.log(`Hashed ${rows.length} token(s) (${remote ? 'remote' : 'local'}).`)
}

try {
  if (argv.includes('--hash-existing')) hashExisting()
  else if (argv.includes('--list')) list()
  else if (opt('revoke') !== undefined) revoke()
  else mint()
} catch (e) {
  console.error(`Error: ${e.message}`)
  process.exit(1)
}
