// Writes to the same row go out one at a time. With no refetch to reconcile
// afterwards, overlapping writes (a quick double toggle, a sub-task ticked
// before its create lands) must reach the server, and come back, in order.
//
// A write can touch several rows at once (relating two tasks writes both). It
// waits for every one of those rows' earlier writes, and each row's later
// writes wait for it. A failed write doesn't hold anything up: the next one
// still goes out.
const rowQueues = new Map<string, Promise<unknown>>()

export function inOrder(keys: string | string[], run: () => Promise<void>): Promise<void> {
  const rows = typeof keys === 'string' ? [keys] : [...new Set(keys)]
  const before = rows.map((key) => (rowQueues.get(key) ?? Promise.resolve()).catch(() => {}))
  const next = Promise.all(before).then(run)
  for (const key of rows) rowQueues.set(key, next)
  void next
    .finally(() => {
      for (const key of rows) if (rowQueues.get(key) === next) rowQueues.delete(key)
    })
    .catch(() => {})
  return next
}
