// The row currently being dragged onto another to become its sub-task. A store
// rather than context: the gesture starts on a row, the ghost that follows the
// pointer lives at the top of the app, and the rows read their own part of it.
//
// Two channels on purpose. `DragState` changes a handful of times per drag (it
// lifts, it finds a target, it ends), so React can have it. The pointer moves
// every frame, and re-rendering a list that often would drop them, so the ghost
// subscribes to `movePointer` separately and writes its transform by hand.
import type { DropReason } from './drop-target'
import type { Task } from './types'

export interface DragOrigin {
  left: number
  top: number
  width: number
}

export interface DragState {
  /** The task under the finger, or null when nothing is being dragged. */
  task: Task | null
  /** Where its row sat when the drag began, so the ghost starts on top of it. */
  origin: DragOrigin | null
  /** The task the drop would nest under. */
  target: Task | null
  /** Why it wouldn't, when there's a row under the pointer that can't take it. */
  reason: DropReason | null
}

export interface DragPoint {
  x: number
  y: number
  startX: number
  startY: number
}

const IDLE: DragState = { task: null, origin: null, target: null, reason: null }

let state: DragState = IDLE
let point: DragPoint = { x: 0, y: 0, startX: 0, startY: 0 }
const listeners = new Set<() => void>()
const pointListeners = new Set<() => void>()

function publish(next: DragState) {
  state = next
  for (const l of listeners) l()
}

export function startDrag(task: Task, origin: DragOrigin, at: { x: number; y: number }): void {
  point = { x: at.x, y: at.y, startX: at.x, startY: at.y }
  publish({ task, origin, target: null, reason: null })
}

export function setOver(target: Task | null, reason: DropReason | null): void {
  if (!state.task) return
  if (state.target?.id === target?.id && state.reason === reason) return
  publish({ ...state, target, reason })
}

export function endDrag(): void {
  if (!state.task) return
  publish(IDLE)
}

export function subscribeDrag(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getDrag(): DragState {
  return state
}

/** The per-pixel channel: no React in the path, just the ghost's transform. */
export function movePointer(x: number, y: number): void {
  point = { ...point, x, y }
  for (const l of pointListeners) l()
}

export function subscribePointer(listener: () => void): () => void {
  pointListeners.add(listener)
  return () => pointListeners.delete(listener)
}

export function getPointer(): DragPoint {
  return point
}

export type DragRole = 'source' | 'target' | null

/** What a given row is to the drag in progress, if anything. */
export function roleOf(id: string): DragRole {
  if (state.task?.id === id) return 'source'
  if (state.target?.id === id) return 'target'
  return null
}
