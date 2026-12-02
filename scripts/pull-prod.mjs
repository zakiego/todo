#!/usr/bin/env node
// Clone PRODUCTION data into your LOCAL D1 so you can develop against real data,
// and (by default) print a no-password login snippet so you never re-login.
//
//   node scripts/pull-prod.mjs [--yes] [--email you@example.com] [--no-login]
//                              [--dump-only <file>]
//
// It is READ-ONLY on production and writes ONLY to the gitignored local
// .wrangler D1. It never writes to prod.
//
// Steps:
//   1. confirm a Cloudflare login (remote reads need it)
//   2. `wrangler d1 export --remote`            → a full SQL dump of prod
//   3. rebuild the local D1 from that dump      → local D1 == prod
//   4. mint a local session + print a cookie    → open the app already logged in
//
// Flags:
//   --yes          skip the "replace local data?" confirmation
//   --email        which user to mint the login session for (default: the one
//                  account in the DB)
//   --no-login     don't mint/print a session (log in with your real password)
//   --dump-only P  just export prod to SQL file P and stop (a quick prod backup;
//                  touches nothing locally)
//
// Remote access uses your wrangler login. To use a login kept in another config
// dir (one per Cloudflare account, say), set WRANGLER_CONFIG_DIR to it.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { dirname, join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { mintLocalSession, printSnippet } from './dev-login.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DB = 'oslo'
const MINIFLARE_D1_DIR = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'
const REMOTE_CFG = process.env.WRANGLER_CONFIG_DIR || process.env.WRANGLER_PERSONAL_CONFIG || ''
const LOGIN = REMOTE_CFG ? `XDG_CONFIG_HOME="${REMOTE_CFG}" wrangler login` : 'wrangler login'

const argv = process.argv.slice(2)
const has = (f) => argv.includes(`--${f}`)
const opt = (n) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined
}

const localWrangler = resolve(ROOT, 'node_modules/.bin/wrangler')
const useLocalBin = existsSync(localWrangler)
const WR = useLocalBin ? localWrangler : 'npx'
const wrap = (a) => (useLocalBin ? a : ['wrangler', ...a])

// Single choke point for every wrangler call. `remote:true` points wrangler at
// WRANGLER_CONFIG_DIR when it's set; without it (local D1) auth is irrelevant.
// CI=true keeps wrangler from blocking on confirm prompts.
function wrangler(args, { remote = false, capture = false } = {}) {
  const env = { ...process.env, CI: 'true' }
  if (remote && REMOTE_CFG) env.XDG_CONFIG_HOME = REMOTE_CFG
  return execFileSync(WR, wrap(args), {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'],
    env,
  })
}

function d1RemoteRows(sql) {
  const out = wrangler(['d1', 'execute', DB, '--remote', '--json', '--command', sql], {
    remote: true,
    capture: true,
  })
  const s = out.indexOf('[')
  return JSON.parse(s >= 0 ? out.slice(s) : out)[0]?.results ?? []
}

function localD1File() {
  const dir = resolve(ROOT, MINIFLARE_D1_DIR)
  if (!existsSync(dir)) return null
  const f = readdirSync(dir).find((x) => x.endsWith('.sqlite') && x !== 'metadata.sqlite')
  return f ? join(dir, f) : null
}

// Rebuild the local D1 from the exported dump. We write the file directly with
// better-sqlite3 (one connection, foreign keys off) rather than `wrangler d1
// execute --file`: wrangler runs each statement separately with FKs enforced,
// so the dump's `PRAGMA defer_foreign_keys` can't span statements and an INSERT
// hits a not-yet-created parent table ("no such table: main.user"). A single
// connection with FKs off loads any table/row order cleanly.
function importDumpLocal(dumpPath) {
  // Ensure the local D1 exists so we know its (hashed) filename; a no-op local
  // query makes wrangler create it on a brand-new workspace.
  let file = localD1File()
  if (!file) {
    wrangler(['d1', 'execute', DB, '--local', '--command', 'SELECT 1'], { capture: true })
    file = localD1File()
  }
  if (!file) throw new Error(`Could not locate the local D1 under ${MINIFLARE_D1_DIR}.`)
  // Fresh slate: drop the data file + its WAL/SHM sidecars, then rebuild.
  for (const ext of ['', '-wal', '-shm']) rmSync(file + ext, { force: true })
  const db = new Database(file)
  try {
    db.pragma('foreign_keys = OFF')
    db.exec(readFileSync(dumpPath, 'utf8'))
  } finally {
    db.close()
  }
}

function ask(q) {
  if (has('yes')) return Promise.resolve('y')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((res) => rl.question(q, (a) => (rl.close(), res(a))))
}

function readPort() {
  try {
    const m = readFileSync(resolve(ROOT, '.dev.vars'), 'utf8').match(/^BETTER_AUTH_URL=.*:(\d+)\s*$/m)
    return m ? m[1] : '3000'
  } catch {
    return '3000'
  }
}

async function main() {
  // 1. Confirm the Cloudflare login (remote ops would otherwise hit
  //    the wrong account or fail).
  console.log(`→ Checking Cloudflare account (config: ${REMOTE_CFG || "default"})…`)
  let who
  try {
    who = wrangler(['whoami'], { remote: true, capture: true })
  } catch {
    throw new Error(`wrangler whoami failed. Log in:\n  ${LOGIN}`)
  }
  if (/not authenticated/i.test(who)) {
    throw new Error(`Cloudflare account not logged in. Run:\n  ${LOGIN}`)
  }
  const acct = (who.match(/email\s+([^\s,]+@[^\s,.]+\.[^\s,]+)/i) || [])[1] || 'logged in'
  console.log(`  account: ${acct}`)

  const usersRow = d1RemoteRows('SELECT COUNT(*) n FROM user')[0]
  console.log(`  prod users: ${usersRow?.n ?? '?'}`)

  // --dump-only: export prod to a file and stop. Handy as a quick prod backup.
  const dumpOnly = opt('dump-only')
  if (dumpOnly) {
    const target = resolve(process.cwd(), dumpOnly)
    console.log(`\n→ Exporting prod D1 → ${target}`)
    wrangler(['d1', 'export', DB, '--remote', '--output', target], { remote: true })
    console.log('✓ Done (local D1 untouched).')
    return
  }

  // 2. Confirm the destructive local reset, and warn if a dev server holds the DB.
  const port = readPort()
  try {
    execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { stdio: 'ignore' })
    console.log(`\n⚠  A dev server looks active on :${port}. If the import reports`)
    console.log('   "database is locked", stop it and re-run.')
  } catch {
    /* nothing listening, fine */
  }

  const ans = await ask(
    '\nThis REPLACES your local D1 (.wrangler) with a copy of PRODUCTION.\n' +
      'Local app data + sessions will be overwritten. Continue? [y/N] ',
  )
  if (!/^y(es)?$/i.test(String(ans).trim())) return console.log('Aborted.')

  // 3. Export prod → rebuild local from the dump. A full dump (schema + data +
  //    the d1_migrations table) makes local identical to prod, sidestepping any
  //    local/prod schema drift; importDumpLocal handles foreign-key ordering.
  const dir = mkdtempSync(join(tmpdir(), 'todo-pull-'))
  const dump = join(dir, 'prod.sql')
  try {
    console.log('\n→ Exporting prod D1 (remote)…')
    wrangler(['d1', 'export', DB, '--remote', '--output', dump], { remote: true })

    console.log('→ Rebuilding local D1 from the dump…')
    importDumpLocal(dump)
    console.log('✓ Local D1 now mirrors production.')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  // 4. No-relogin: mint a local session signed with this workspace's secret.
  if (!has('no-login')) {
    try {
      printSnippet(mintLocalSession(opt('email'), `http://localhost:${port}`))
    } catch (e) {
      console.log(`\n(Skipped auto-login: ${e.message})`)
      console.log('Your prod account was copied. You can log in with your real email + password.')
    }
  }

  console.log('Next: start the dev server and open the app.')
}

main().catch((e) => {
  console.error(`\nError: ${e.message}`)
  process.exit(1)
})
