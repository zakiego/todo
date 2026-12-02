// Standalone Vitest config, deliberately NOT vite.config.ts, whose cloudflare()
// plugin needs a workerd environment and breaks plain unit tests.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
