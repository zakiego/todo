#!/usr/bin/env node
// Copies the site's static export (apps/site/out, the landing page at / and the
// docs at /docs) into the app's client build (dist/client), so the one Worker
// serves both. Static assets answer first, so `/` and `/docs/*` never reach
// the app, and everything else (/app, /api, /login) falls through to it.
//
// Runs after `vite build` (see the root `build` script). A file the app's build
// already has is a collision: it fails the build rather than let one side
// silently replace the other.
import { cpSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const site = join(root, 'apps/site/out')
const client = join(root, 'dist/client')

if (!existsSync(site)) throw new Error(`No site build at ${relative(root, site)}. Run: pnpm --filter @todo/site build`)
if (!existsSync(client)) throw new Error(`No app build at ${relative(root, client)}. Run: vite build`)

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const all = files(site)
const clashes = all.map((f) => relative(site, f)).filter((rel) => existsSync(join(client, rel)))
if (clashes.length) {
  throw new Error(`The site and the app both have:\n  ${clashes.join('\n  ')}\nRename one of them.`)
}

cpSync(site, client, { recursive: true })
console.log(`merge-site: copied ${all.length} files from apps/site/out into dist/client`)
