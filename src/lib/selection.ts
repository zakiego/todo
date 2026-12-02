// Which tasks are picked for a bulk edit, and whether the list is in that mode
// at all. A store rather than context: the mode starts from a row's action
// sheet, the rows read it, and the toolbar that acts on it lives in the app
// shell.
interface SelectionState {
  active: boolean
  ids: ReadonlySet<string>
}

let state: SelectionState = { active: false, ids: new Set() }
const listeners = new Set<() => void>()

function publish(next: SelectionState) {
  state = next
  for (const l of listeners) l()
}

/** Enter selection mode with one task already picked. */
export function startSelection(id: string): void {
  publish({ active: true, ids: new Set([id]) })
}

export function toggleSelected(id: string): void {
  const ids = new Set(state.ids)
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  // Unpicking the last one leaves the mode too: there's nothing left to act on.
  publish(ids.size ? { active: true, ids } : { active: false, ids })
}

export function clearSelection(): void {
  if (!state.active && state.ids.size === 0) return
  publish({ active: false, ids: new Set() })
}

export function subscribeSelection(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSelection(): SelectionState {
  return state
}
