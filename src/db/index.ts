// D1 + Drizzle client, resolved from the Worker env binding.
import { drizzle } from 'drizzle-orm/d1'
import { env } from 'cloudflare:workers'
import * as schema from './schema'

export function getDb() {
  return drizzle(env.DB, { schema })
}

export type DB = ReturnType<typeof getDb>
export { schema }
