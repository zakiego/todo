// User settings service, currently just the account timezone, which anchors
// server-side "today" (agenda default date, recurrence generation).
import { eq } from 'drizzle-orm'
import type { DB } from '@/db'
import { userPrefs } from '@/db/schema'
import { isValidTimezone } from '@/lib/date'

export async function getTimezone(db: DB, userId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: userPrefs.timezone })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .limit(1)
  return row?.timezone ?? 'UTC'
}

export async function setTimezone(db: DB, userId: string, timezone: string): Promise<{ timezone: string }> {
  if (!isValidTimezone(timezone)) {
    throw new Error(`Unknown IANA timezone: "${timezone}" (e.g. "Asia/Makassar", "UTC").`)
  }
  await db
    .insert(userPrefs)
    .values({ userId, timezone, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: { timezone, updatedAt: new Date() },
    })
  return { timezone }
}
