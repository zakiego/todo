import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

// Fingerprint of the client's data types. The local task cache
// (src/lib/collections.ts) is keyed on it, so a deploy that changes the shape of
// a Task or Project drops the cache instead of painting rows in the old shape.
const typesHash = createHash('sha256')
  .update(readFileSync(new URL('./src/lib/types.ts', import.meta.url)))
  .digest('hex')
  .slice(0, 12)

// Everything the app needs to open with no network: the whole JS/CSS bundle
// plus the latin subset of each font. The other subsets (cyrillic, greek,
// vietnamese, latin-ext) are large, rarely needed, and stay cache-on-demand.
const PRECACHED = /^assets\/(?:.+\.(?:js|css)|.+-latin-wght-normal-[^/]+\.woff2)$/

// Builds the service worker from src/sw.js, fills in the build id and the
// precache list and emits it as sw.js in the client build, which the Cloudflare
// plugin serves as Workers Assets. It's generated rather than copied from
// public/ because both values are derived from this build's asset list, which
// only exists here.
//
// vite dev never serves /sw.js, which is fine: registerServiceWorker()
// unregisters the worker outside a production build.
function todoServiceWorker(): Plugin {
  return {
    name: 'todo-sw',
    applyToEnvironment: (env) => env.name === 'client',
    generateBundle(_options, bundle) {
      const build = createHash('sha256').update(Object.keys(bundle).sort().join('\n')).digest('hex').slice(0, 12)
      const precache = Object.keys(bundle).filter((name) => PRECACHED.test(name)).sort().map((name) => `/${name}`)
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
        .replace('__BUILD__', build)
        .replace('self.__PRECACHE__', JSON.stringify(precache))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

const config = defineConfig({
  define: { __TYPES_HASH__: JSON.stringify(typesHash) },
  // dedupe guards against a second React instance (shadcn deps),
  // which surfaces as "Cannot read properties of null (reading 'useState')".
  resolve: { tsconfigPaths: true, dedupe: ['react', 'react-dom'] },
  plugins: [
    tailwindcss(),
    // Keep the local D1 under .wrangler/, where Wrangler's d1 commands
    // (db:migrate:local, db:seed:local, the dev scripts) read and write it.
    // The plugin's own default is .cloudflare/state/.
    cloudflare({ viteEnvironment: { name: 'ssr' }, persistState: { path: '.wrangler/state' } }),
    tanstackStart(),
    viteReact(),
    todoServiceWorker(),
  ],
})

export default config
