// A real (in-memory) SQLite built from the shipped migrations, for the service
// tests, so schema drift fails there instead of in production.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from '@/db/schema'
import type { DB } from '@/db'

/** A database stopped part-way through the migrations, for testing a data migration. */
export interface StagedDb {
  db: DB
  /** The raw handle, for rows in a shape older than the schema's. */
  sqlite: Database.Database
  /** Run the migrations after the stop. */
  migrateRest: () => void
}

// `onQuery` sees every statement's bound parameters, e.g. to hold queries to
// D1's 100-parameter cap. `upTo` ("0016") stops after that migration and hands
// back the raw handle, so a test can write rows the way they looked then.
export function freshDb(opts: { upTo: string }): StagedDb
export function freshDb(onQuery?: (params: unknown[]) => void): DB
export function freshDb(arg?: ((params: unknown[]) => void) | { upTo: string }): DB | StagedDb {
  const sqlite = new Database(':memory:')
  const dir = join(process.cwd(), 'drizzle/migrations')
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  const upTo = typeof arg === 'object' ? arg.upTo : undefined
  const early = (file: string) => !upTo || file.slice(0, upTo.length) <= upTo
  const migrate = (list: string[]) => {
    for (const file of list) {
      for (const stmt of readFileSync(join(dir, file), 'utf8').split('--> statement-breakpoint')) {
        if (stmt.trim()) sqlite.exec(stmt)
      }
    }
  }
  migrate(files.filter(early))
  const onQuery = typeof arg === 'function' ? arg : undefined
  // The services are driver-agnostic; only the concrete drizzle client differs.
  const db = drizzle(sqlite, {
    schema,
    logger: onQuery && {
      logQuery(_query, params) {
        onQuery(params)
      },
    },
  }) as unknown as DB
  if (!upTo) return db
  return { db, sqlite, migrateRest: () => migrate(files.filter((f) => !early(f))) }
}
