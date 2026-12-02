import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import type { MutationOptions } from '@tanstack/react-query'
import {
  pullScratchpadFromServer,
  pullTodoPadFromServer,
  runMutation,
  saveScratchpadMutation,
  saveTodoPadMutation,
  useSessionUser,
} from '@/hooks/queries'
import { scratchpad, todoPad, type Pad, type PadState } from '@/lib/scratchpad'

/** Typing that stops for this long is saved. */
const IDLE_MS = 1500

const NONE: PadState = { owner: null, text: '', saved: '' }

export type PadName = 'scratchpad' | 'todo'

const PADS: Record<PadName, { pad: Pad; save: MutationOptions<void, Error, void>; pull: () => Promise<void> }> = {
  scratchpad: { pad: scratchpad, save: saveScratchpadMutation, pull: pullScratchpadFromServer },
  todo: { pad: todoPad, save: saveTodoPadMutation, pull: pullTodoPadFromServer },
}

// Send a pad's edit, if it has one. Through the QueryClient, so it counts
// toward the sync indicator and a failure gets the Retry toast.
function useSave(name: PadName) {
  const qc = useQueryClient()
  return useCallback(() => {
    const { pad, save } = PADS[name]
    if (pad.isDirty()) void runMutation(qc, save, undefined).catch(() => {})
  }, [qc, name])
}

// One of the Focus pads (src/lib/scratchpad.ts), for the field that edits it.
// Every keystroke is kept on the device at once; the server gets it a moment
// after you stop typing, when the field loses focus, or when the pad closes,
// whichever comes first.
export function usePad(name: PadName) {
  const owner = useSessionUser()?.id ?? null
  const { pad } = PADS[name]
  const state = useSyncExternalStore(pad.subscribe, () => pad.get(owner), () => NONE)
  const save = useSave(name)
  const dirty = state.text !== state.saved
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(save, IDLE_MS)
    return () => clearTimeout(timer)
  }, [state.text, dirty, save])
  useEffect(() => save, [save])
  return { text: state.text, edit: pad.edit, save }
}

// Keeps this device's copy of both pads current while the Focus screen is
// open. The server's copies come in as the screen opens and whenever the app
// comes back to the front. An edit that never went out (the app was closed
// first, or offline) goes as the screen opens, and one still waiting on its
// pause goes as the app leaves the front, where the timer might not get to run.
export function usePadsSync() {
  const owner = useSessionUser()?.id ?? null
  const saveScratchpad = useSave('scratchpad')
  const saveTodo = useSave('todo')
  useEffect(() => {
    if (!owner) return
    for (const { pad } of Object.values(PADS)) pad.get(owner)
    const save = () => {
      saveScratchpad()
      saveTodo()
    }
    const pull = () => {
      for (const sync of Object.values(PADS)) void sync.pull().catch(() => {})
    }
    save()
    pull()
    return focusManager.subscribe((focused) => (focused ? pull() : save()))
  }, [owner, saveScratchpad, saveTodo])
}
