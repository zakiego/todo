// Repeats stopped while their Undo toast is still up, by rule id. The repeat
// goes from every menu and from the editor at once, and the rule is only
// deleted on the server when the toast closes, so Undo is just forgetting the
// id. If the app is killed first the rule survives, which is the safe way to
// fail. useIsRepeating() reads this.
let pending: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

function publish(next: ReadonlySet<string>) {
  pending = next
  for (const l of listeners) l()
}

export function hideRule(id: string): void {
  if (!pending.has(id)) publish(new Set([...pending, id]))
}

export function unhideRule(id: string): void {
  if (!pending.has(id)) return
  const next = new Set(pending)
  next.delete(id)
  publish(next)
}

export function subscribePendingRuleDeletes(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getPendingRuleDeletes(): ReadonlySet<string> {
  return pending
}
