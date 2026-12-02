// Tombstones for the changes feed (/api/v1/changes). Tasks and projects are
// hard-deleted, so each delete also writes a `deleted_records` row in the same
// batch, and the feed reports it as `deleted: true`.
import { and, eq, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { DB } from '@/db'
import { deletedRecords, projects, tasks } from '@/db/schema'

export type TombstoneKind = 'task' | 'project'

// One statement whatever the number of ids (they go in as one JSON parameter),
// and only for rows that exist and belong to the user. It has to run before the
// delete in the same batch. A repeat id just moves its tombstone forward.
export function tombstoneStatement(
  db: DB,
  userId: string,
  kind: TombstoneKind,
  ids: string[],
  at: Date = new Date(),
): BatchItem<'sqlite'> {
  const table = kind === 'task' ? tasks : projects
  const deletedAt = Math.floor(at.getTime() / 1000)
  return db
    .insert(deletedRecords)
    .select(
      db
        .select({
          id: table.id,
          userId: table.userId,
          kind: sql<string>`${kind}`.as('kind'),
          deletedAt: sql<Date>`${deletedAt}`.as('deleted_at'),
        })
        .from(table)
        .where(and(eq(table.userId, userId), sql`${table.id} in (select value from json_each(${JSON.stringify(ids)}))`)),
    )
    .onConflictDoUpdate({ target: deletedRecords.id, set: { deletedAt: sql`excluded.deleted_at` } })
}
