// The Worker's settings. The Cloudflare Vite plugin reads this file for
// `pnpm dev` and `pnpm build`, and `cf deploy --prebuilt` ships what the build
// wrote. wrangler.jsonc stays for Wrangler's D1 commands and `wrangler types`,
// so a change to a binding or a var goes in both files.
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { bindings, defineConfig, triggers } from 'cf/config'

// Plain vars, the same values as `vars` in wrangler.jsonc. See the comments
// there for what each one does.
const vars = {
  BETTER_AUTH_URL: 'https://todo.zakiego.com',
  VAPID_SUBJECT: 'https://todo.zakiego.com',
  GATEWAY_URL: 'https://gateway.zakiego.com',
  SIGNUP_ENABLED: 'false',
}

// The plugin only passes a .dev.vars key to the Worker when it's declared as a
// secret, and never lets one replace a plain var. In `pnpm dev` (mode
// development) and `pnpm preview` (mode preview), declare every key in
// .dev.vars as a secret, so they all reach the Worker and win over the vars
// above, the way Wrangler did it. A production build skips this: a deploy fails
// on a declared secret that isn't set on the Worker, and CI writes its own
// .dev.vars.
const LOCAL_MODES = ['development', 'preview']

function devVarsKeys(mode: string | undefined): string[] {
  const file = '.dev.vars'
  if (!LOCAL_MODES.includes(mode ?? '') || !existsSync(file)) return []
  return Object.keys(parseEnv(readFileSync(file, 'utf8')))
}

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'oslo',
    compatibilityDate: '2025-09-02',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/worker.ts',
    env: {
      DB: bindings.d1({ id: 'cf2648bc-dd35-4a64-af4e-a844256cb41b', name: 'oslo' }),
      ...Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, bindings.text(value)])),
      // Set with `wrangler secret put`. Optional secrets (VAPID keys,
      // GATEWAY_KEY, Google) aren't declared: a deploy keeps every secret the
      // Worker already has.
      BETTER_AUTH_SECRET: bindings.secret(),
      ...Object.fromEntries(devVarsKeys(mode).map((name) => [name, bindings.secret()])),
    },
    // Dispatched by `event.cron` in src/worker.ts `scheduled`: hourly
    // recurring tasks, and reminders every minute.
    triggers: [triggers.scheduled({ schedule: '0 * * * *' }), triggers.scheduled({ schedule: '* * * * *' })],
    domains: ['todo.zakiego.com'],
    // Keep workers.dev on, so per-PR preview URLs are generated. Production is
    // still served at todo.zakiego.com.
    workersDev: true,
    observability: { enabled: true },
  },
}))
