// The Notebook: as many notebooks as you like, each a title and a page of
// notes. The page is plain text (markdown, drawn as it reads), kept apart from
// the tasks: nothing written here makes, moves or changes a to-do.
//
// Each notebook's page is a pad (src/lib/scratchpad.ts): kept on the device on
// every keystroke, sent to the server after a pause, and pulled back when the
// notebook opens or the app regains focus, with an edit still to send beating
// the server's copy. Everything else a device sends about a notebook (making
// it, a new title, deleting it) goes out in the order it was made, ahead of the
// page saves that come after it (inNotebookOrder).
import { forgetFolds } from './fold-memory'
import { createPad, type Pad } from './scratchpad'

const PREFIX = 'todo:notebook:'
const pads = new Map<string, Pad>()

/** The pad for a notebook's page. */
export function notebookPad(id: string): Pad {
  let pad = pads.get(id)
  if (!pad) {
    pad = createPad(PREFIX + id)
    pads.set(id, pad)
  }
  return pad
}

/** A deleted notebook's page leaves the device with it. */
export function dropNotebookPad(id: string): void {
  pads.get(id)?.forget()
  pads.delete(id)
  forgetFolds(`notebook:${id}`)
}

/** Sign-out: every page kept on this device goes, not only the ones opened. */
export function forgetNotebook(): void {
  for (const pad of pads.values()) pad.forget()
  pads.clear()
  queues.clear()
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

// ---- Writes, one notebook at a time ----

const queues = new Map<string, Promise<unknown>>()

/** Run a server write for a notebook once its earlier ones are in. */
export function inNotebookOrder<T>(id: string, write: () => Promise<T>): Promise<T> {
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

export function hideNotebook(id: string): void {
  if (!hidden.has(id)) publishHidden(new Set([...hidden, id]))
}

export function unhideNotebook(id: string): void {
  if (!hidden.has(id)) return
  const next = new Set(hidden)
  next.delete(id)
  publishHidden(next)
}

export function subscribeHiddenNotebooks(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getHiddenNotebooks(): ReadonlySet<string> {
  return hidden
}

// How a notebook reads lives apart, so the server can use it without the pads.
export { editedLabel, notebookName, notebookPreview, UNTITLED } from './notebook-format'
