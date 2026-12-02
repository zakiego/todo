import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusActions } from '@/hooks/useFocusActions'
import type { FocusSession } from '@/lib/types'

/** Typing that stops for this long is saved. */
const IDLE_MS = 2000

// Notes typed against a focus session. They're kept here while you type and
// saved two seconds after you stop, when the field loses focus, or when it
// goes away (a sheet closing, the session changing), whichever comes first.
// Each save is one request, and one that changes nothing isn't sent. Notes
// that change elsewhere (the server's copy of the scratchpad a session took
// in, say) replace the text, unless you've edited it since. A save the server
// turned down keeps its text on screen, and isn't sent again until it changes:
// its failure toast already offers a Retry.
export function useFocusNotes(session: FocusSession) {
  const actions = useFocusActions()
  const [text, setText] = useState(session.notes)
  const [id, setId] = useState(session.id)
  const [seen, setSeen] = useState(session.notes)
  // The last save, to tell its rollback from a change made elsewhere.
  const sent = useRef<{ from: string; to: string } | null>(null)
  const refused = useRef<string | null>(null)
  if (id !== session.id) {
    setId(session.id)
    setText(session.notes)
    setSeen(session.notes)
  } else if (seen !== session.notes) {
    setSeen(session.notes)
    if (sent.current?.to === seen && sent.current.from === session.notes) refused.current = text
    else if (text === seen) setText(session.notes)
  }
  // What was last on screen, for the save that runs as it goes away.
  const latest = useRef({ session, text })
  useEffect(() => {
    latest.current = { session, text }
  })
  const save = useCallback(() => {
    const { session: s, text: t } = latest.current
    if (t === s.notes || t === refused.current) return
    sent.current = { from: s.notes, to: t }
    actions.setNotes(s, t)
  }, [actions])
  useEffect(() => {
    if (text === session.notes) return
    const timer = setTimeout(save, IDLE_MS)
    return () => clearTimeout(timer)
  }, [text, session.notes, save])
  useEffect(() => save, [save, session.id])
  return { text, setText, save }
}
