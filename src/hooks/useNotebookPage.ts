import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import { pullNotebookFromServer, runMutation, saveNotebookMutation, useSessionUser } from '@/hooks/queries'
import { notebookPad } from '@/lib/notebook'
import type { PadState } from '@/lib/scratchpad'

/** Typing that stops for this long is saved. */
const IDLE_MS = 800

const NONE: PadState = { owner: null, text: '', saved: '' }

// A notebook's page, for the editor that writes it. Every keystroke is kept
// on the device at once; the server gets it after a pause, when the editor
// loses focus, when the page is left, or when the app goes to the back. The
// server's copy comes in as the page opens and whenever the app comes back to
// the front, which is how a line written on another device shows up here.
export function useNotebookPage(id: string) {
  const qc = useQueryClient()
  const owner = useSessionUser()?.id ?? null
  const pad = notebookPad(id)
  const state = useSyncExternalStore(pad.subscribe, () => pad.get(owner), () => NONE)
  const save = useCallback(() => {
    if (notebookPad(id).isDirty()) void runMutation(qc, saveNotebookMutation(qc, id), undefined).catch(() => {})
  }, [qc, id])

  const dirty = state.text !== state.saved
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(save, IDLE_MS)
    return () => clearTimeout(timer)
  }, [state.text, dirty, save])

  useEffect(() => {
    if (!owner) return
    notebookPad(id).get(owner)
    const pull = () => void pullNotebookFromServer(qc, id).catch(() => {})
    save()
    pull()
    const off = focusManager.subscribe((focused) => (focused ? pull() : save()))
    return () => {
      off()
      save()
    }
  }, [qc, owner, id, save])

  return { text: state.text, edit: pad.edit, save }
}
