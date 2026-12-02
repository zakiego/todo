import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import { pullMindmapFromServer, runMutation, saveMindmapMutation, useSessionUser } from '@/hooks/queries'
import { isNewMindmap, mindmapPad } from '@/lib/mindmap'
import { parseDoc, serializeDoc, type MindmapDoc } from '@/lib/mindmap-tree'
import type { PadState } from '@/lib/scratchpad'

/** Changes that stop for this long are saved. */
const IDLE_MS = 700

const NONE: PadState = { owner: null, text: '', saved: '' }

export type MindmapDocStatus = 'loading' | 'error' | 'ready'

// A map's document, for the canvas that edits it. Every change is kept on the
// device at once; the server gets it after a pause, when the map is left, or
// when the app goes to the back. The server's copy comes in as the map opens
// and whenever the app comes back to the front, which is how an idea added on
// another device (or by the assistant) shows up here.
//
// A map this device has never had waits for the server's copy before it can be
// edited: a change made over the empty page would be saved over the whole map.
export function useMindmapDoc(id: string) {
  const qc = useQueryClient()
  const owner = useSessionUser()?.id ?? null
  const pad = mindmapPad(id)
  const state = useSyncExternalStore(pad.subscribe, () => pad.get(owner), () => NONE)
  const doc = useMemo(() => parseDoc(state.text), [state.text])
  const [pulled, setPulled] = useState<'no' | 'failed' | 'yes'>('no')
  const save = useCallback(() => {
    if (mindmapPad(id).isDirty()) void runMutation(qc, saveMindmapMutation(qc, id), undefined).catch(() => {})
  }, [qc, id])
  const change = useCallback((next: MindmapDoc) => mindmapPad(id).edit(serializeDoc(next)), [id])

  const dirty = state.text !== state.saved
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(save, IDLE_MS)
    return () => clearTimeout(timer)
  }, [state.text, dirty, save])

  const pull = useCallback(
    () =>
      void pullMindmapFromServer(qc, id).then(
        () => setPulled('yes'),
        () => setPulled((was) => (was === 'yes' ? was : 'failed')),
      ),
    [qc, id],
  )

  useEffect(() => {
    if (!owner) return
    mindmapPad(id).get(owner)
    save()
    pull()
    const off = focusManager.subscribe((focused) => (focused ? pull() : save()))
    return () => {
      off()
      save()
    }
  }, [owner, id, save, pull])

  const known = pulled === 'yes' || state.saved !== '' || isNewMindmap(id)
  const status: MindmapDocStatus = !owner ? 'loading' : known ? 'ready' : pulled === 'failed' ? 'error' : 'loading'
  const retry = useCallback(() => {
    setPulled('no')
    pull()
  }, [pull])
  return { doc, change, status, retry }
}
