// Tasks the user just brought into a list: one they added, or one an Undo put
// back after it had folded away. TaskRow's FoldAway plays these in when their
// row mounts (the rows below slide down to make room, and the row fades in), the
// mirror of the fold that took a row out. Every other mount, like a screen
// loading or a sync from another device, renders in place.
//
// Not reactive: the row asks once, as it mounts, so nothing re-renders. An id
// whose row never mounts (added to a list that isn't on screen) is forgotten
// after a moment, so it can't play later when that list opens.
const arriving = new Map<string, ReturnType<typeof setTimeout>>()
const FORGET_MS = 1000

export function markArriving(ids: Iterable<string>): void {
  for (const id of ids) {
    clearTimeout(arriving.get(id))
    arriving.set(
      id,
      setTimeout(() => arriving.delete(id), FORGET_MS),
    )
  }
}

/** True once for a row that should play in, and clears it. */
export function takeArrival(id: string): boolean {
  const timer = arriving.get(id)
  if (timer === undefined) return false
  clearTimeout(timer)
  arriving.delete(id)
  return true
}
