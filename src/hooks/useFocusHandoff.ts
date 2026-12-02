import { useCallback, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { MenuFinalFocus } from '@ui-sdk/react/menu'

// A menu still on screen fights a dialog opened from it for focus, and one
// closing sends focus back to its trigger. `handOff` closes it at once, leaving
// focus alone, and opens the dialog only once the menu is gone.
export function useFocusHandoff() {
  const contentRef = useRef<HTMLDivElement>(null)
  const pending = useRef<(() => void) | null>(null)
  const [handing, setHanding] = useState(false)

  const handOff = useCallback((openDialog: () => void) => {
    pending.current = openDialog
    const content = contentRef.current
    if (content) {
      content.style.transition = 'none'
      content.style.animation = 'none'
    }
    // The menu closes right after the item's onSelect returns and reads
    // finalFocus then, so the new value has to be rendered before that.
    flushSync(() => setHanding(true))
  }, [])

  const onOpenChangeComplete = useCallback((open: boolean) => {
    if (open) return
    const openDialog = pending.current
    pending.current = null
    setHanding(false)
    openDialog?.()
  }, [])

  return useMemo(() => {
    const finalFocus: MenuFinalFocus = handing ? 'none' : 'trigger'
    return {
      handOff,
      menuProps: { onOpenChangeComplete },
      contentProps: { ref: contentRef, finalFocus },
    }
  }, [handing, handOff, onOpenChangeComplete])
}
