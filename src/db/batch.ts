// Send several write statements together. On D1, db.batch() is one round trip
// and runs as a single transaction (all or nothing). The test driver (drizzle
// better-sqlite3) has no batch(), so there they run one by one, in order.
// Independent reads don't need this: Promise.all overlaps them on both drivers.
// Each statement's result comes back in its place, for one with `.returning()`.
import type { BatchItem } from 'drizzle-orm/batch'
import type { DB } from './index'

export async function runBatch(db: DB, statements: BatchItem<'sqlite'>[]): Promise<unknown[]> {
  const [first, ...rest] = statements
  if (!first) return []
  if (typeof db.batch === 'function') return (await db.batch([first, ...rest])) as unknown[]
  const results: unknown[] = []
  for (const s of statements) results.push(await (s as unknown as PromiseLike<unknown>))
  return results
}
