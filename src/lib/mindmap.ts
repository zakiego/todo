// Mindmaps on the device. Each map is one document (its title and its ideas,
// serialized by serializeDoc), kept on a pad (src/lib/scratchpad.ts) the way a
// notebook's page is: on the device at every change, sent to the server after a
// pause, and pulled back when the map opens or the app regains focus, with a
// change still to send beating the server's copy. Making and deleting a map go
// out in the order they were made, ahead of the saves that come after them
// (inMindmapOrder). Nothing on a map is a task.
import { createPad, type Pad } from './scratchpad'

const PREFIX = 'todo:mindmap:'
const pads = new Map<string, Pad>()

/** The pad for a map's document. */
export function mindmapPad(id: string): Pad {
  let pad = pads.get(id)
  if (!pad) {
    pad = createPad(PREFIX + id)
    pads.set(id, pad)
  }
  return pad
}

// Maps made on this device in this session: nothing on the server to wait for
// before they can be edited.
const made = new Set<string>()

export function markNewMindmap(id: string): void {
  made.add(id)
}

export function isNewMindmap(id: string): boolean {
  return made.has(id)
}

/** A deleted map leaves the device with it. */
export function dropMindmapPad(id: string): void {
  pads.get(id)?.forget()
  pads.delete(id)
}

/** Sign-out: every map kept on this device goes, not only the ones opened. */
export function forgetMindmaps(): void {
  for (const pad of pads.values()) pad.forget()
  pads.clear()
  queues.clear()
  made.clear()
  try {
    const keys: string[] = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key?.startsWith(PREFIX)) keys.push(key)
    }
    for (const key of keys) window.localStorage.removeItem(key)
  } catch {
    // Storage is blocked, so nothing was stored.
  }
}

// ---- Writes, one map at a time ----

const queues = new Map<string, Promise<unknown>>()

/** Run a server write for a map once its earlier ones are in. */
export function inMindmapOrder<T>(id: string, write: () => Promise<T>): Promise<T> {
  const run = (queues.get(id) ?? Promise.resolve()).then(write)
  queues.set(
    id,
    run.catch(() => {}),
  )
  return run
}

// ---- Deletes behind an Undo toast ----

let hidden: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

function publishHidden(next: ReadonlySet<string>) {
  hidden = next
  for (const l of listeners) l()
}

export function hideMindmap(id: string): void {
  if (!hidden.has(id)) publishHidden(new Set([...hidden, id]))
}

export function unhideMindmap(id: string): void {
  if (!hidden.has(id)) return
  const next = new Set(hidden)
  next.delete(id)
  publishHidden(next)
}

export function subscribeHiddenMindmaps(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getHiddenMindmaps(): ReadonlySet<string> {
  return hidden
}
