// Tasks deleted while their Undo toast is still up. The row folds away, then
// hides, and the delete only goes to the server when the toast closes, so Undo
// is just forgetting the id. If the app is killed first the task survives,
// which is the safe way to fail. useTasks() leaves these ids out of every screen.
let pending: ReadonlySet<string> = new Set()
// Deleted rows still on screen for their fold (TaskRow's FoldAway). They move
// to `pending` when the fold ends, or after FOLD_TIMEOUT_MS if none runs (a row
// that isn't mounted, a tab in the background).
let folding: ReadonlySet<string> = new Set()
const foldTimers = new Map<string, ReturnType<typeof setTimeout>>()
const FOLD_TIMEOUT_MS = 1000
const listeners = new Set<() => void>()

function publish(nextPending: ReadonlySet<string>, nextFolding: ReadonlySet<string>) {
  pending = nextPending
  folding = nextFolding
  for (const l of listeners) l()
}

export function hideTasks(ids: string[], { fold = false }: { fold?: boolean } = {}): void {
  if (!fold) {
    publish(new Set([...pending, ...ids]), folding)
    return
  }
  publish(pending, new Set([...folding, ...ids]))
  for (const id of ids) {
    clearTimeout(foldTimers.get(id))
    foldTimers.set(
      id,
      setTimeout(() => finishDeleteFold(id), FOLD_TIMEOUT_MS),
    )
  }
}

// The row finished folding away: hide it for good.
export function finishDeleteFold(id: string): void {
  if (!folding.has(id)) return
  clearTimeout(foldTimers.get(id))
  foldTimers.delete(id)
  const nextFolding = new Set(folding)
  nextFolding.delete(id)
  publish(new Set([...pending, id]), nextFolding)
}

export function unhideTasks(ids: string[]): void {
  if (!ids.some((id) => pending.has(id) || folding.has(id))) return
  const nextPending = new Set(pending)
  const nextFolding = new Set(folding)
  for (const id of ids) {
    nextPending.delete(id)
    nextFolding.delete(id)
    clearTimeout(foldTimers.get(id))
    foldTimers.delete(id)
  }
  publish(nextPending, nextFolding)
}

export function subscribePendingDeletes(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getPendingDeletes(): ReadonlySet<string> {
  return pending
}

export function getFoldingDeletes(): ReadonlySet<string> {
  return folding
}
