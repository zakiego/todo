import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { NotepadText, X } from 'lucide-react'
import { toast } from 'sonner'
import { SheetHandle, useDragToDismiss } from '@/components/BottomSheet'
import { MarkdownEditor, type MarkdownEditorHandle } from '@/components/MarkdownEditor'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { usePad, usePadsSync, type PadName } from '@/hooks/useScratchpad'
import { SCRATCHPAD_MAX } from '@/lib/constants'
import { setFocusPrefs } from '@/lib/focus-prefs'
import { cn } from '@/lib/utils'

/** How much of a desktop window the open pad takes, on the right. */
const PANEL_WIDTH = 'clamp(20rem, 40vw, 40rem)'

// The scratchpad: one note that's always a tap away on the Focus and Timer
// screens, for whatever comes to mind mid-session (something to check, someone
// to reply to), so it's parked without leaving the timer. Its button sits in the
// header, which keeps the page to the timer until it's wanted. On desktop it
// opens as a panel down the right side; on a phone, as a sheet. It saves as you
// type and is the same note on every device (src/lib/scratchpad.ts). When a
// focus session is stopped, what's on it goes into that session's notes, which
// History shows, and it starts empty for the next one. A break leaves it as it
// is. Its Todo tab is a second pad, for the next session: a stop leaves it
// alone, and when the next focus session starts, what's on it moves onto the
// scratchpad, which the panel then shows.
export function FocusScratchpad() {
  const desktop = useIsDesktop()
  usePadsSync()
  return desktop ? <PadPanel /> : <PadSheetButton />
}

// The after: overlay grows the 36px button to a 44px touch target.
function Trigger({ className, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label="Scratchpad"
      title="Scratchpad"
      className={cn('relative after:absolute after:-inset-1', className)}
      {...props}
    >
      <NotepadText className="size-4" />
    </Button>
  )
}

// Desktop: the pad takes the right side of the window, top to bottom, and
// stays open beside the timer until it's closed, from one visit to the next on
// this device. The page makes room for it (AppShell reads --scratchpad-w), so
// the time stays in view while you type. Opening it puts the caret in it and,
// with a tap, fades it in; finding it already open (going between Focus and the
// Timer, or coming back) does neither, since it was there all along.
function PadPanel() {
  const { scratchpadOpen: open } = useFocusPrefs()
  const [typeNow, setTypeNow] = useState(false)
  // Opened from the keyboard (a click with no detail), it shows at once.
  const [fade, setFade] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  return (
    <>
      <Trigger
        ref={trigger}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={cn(open && 'bg-accent text-accent-foreground dark:bg-input/50')}
        onClick={(e) => {
          setTypeNow(!open)
          setFade(!open && e.detail !== 0)
          setFocusPrefs({ scratchpadOpen: !open })
        }}
      />
      {open && (
        <DockedPad
          id={id}
          autoFocus={typeNow}
          fade={fade}
          onClose={() => {
            setFade(false)
            setFocusPrefs({ scratchpadOpen: false })
            trigger.current?.focus()
          }}
        />
      )}
    </>
  )
}

// Portalled to <body>: the screen's surface carries a view-transition name,
// which makes it a stacking context of its own.
function DockedPad({
  id,
  autoFocus,
  fade,
  onClose,
}: {
  id: string
  autoFocus: boolean
  fade: boolean
  onClose: () => void
}) {
  // The page makes room before the panel first paints.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--scratchpad-w', PANEL_WIDTH)
    return () => {
      root.style.removeProperty('--scratchpad-w')
    }
  }, [])
  return createPortal(
    <aside
      id={id}
      aria-label="Scratchpad"
      style={{ width: PANEL_WIDTH }}
      className={cn(
        'fixed inset-y-0 right-0 z-30 flex flex-col border-l border-border bg-background pt-10',
        fade && 'animate-fade',
      )}
    >
      <Pads
        autoFocus={autoFocus}
        onClose={onClose}
        headerClassName="px-6"
        fieldClassName="min-h-0 flex-1 [--md-pb:2.5rem] [--md-px:1.5rem] pointer-fine:text-[15px]"
      />
    </aside>,
    document.body,
  )
}

function PadSheetButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      {/* flushSync mounts the field inside this tap, so its autofocus still
          counts as part of the gesture and iOS raises the keyboard. */}
      <Trigger onClick={() => flushSync(() => setOpen(true))} />
      <PadSheet open={open} onOpenChange={setOpen} />
    </>
  )
}

// The phone's pad. Only the handle drags it away: a swipe over the text is
// for the text.
function PadSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useDragToDismiss(ref, () => onOpenChange(false))
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={ref}
        side="bottom"
        showCloseButton={false}
        className="h-[70dvh] gap-0 rounded-t-2xl p-0 outline-none"
      >
        <SheetTitle className="sr-only">Scratchpad</SheetTitle>
        <SheetHandle {...drag.handleProps} />
        <div className="flex min-h-0 flex-1 flex-col pb-safe-footer">
          {/* No open check: the sheet's content only mounts while it's open or
              leaving, and the pads have to stay through the slide out. */}
          <Pads autoFocus headerClassName="px-4" fieldClassName="min-h-0 flex-1 [--md-pb:1rem] [--md-px:1rem]" />
        </div>
      </SheetContent>
    </Sheet>
  )
}

const PADS: Record<PadName, { label: string; field: string; placeholder: string }> = {
  scratchpad: {
    label: 'Scratchpad',
    field: 'Scratchpad',
    placeholder: "Park stray thoughts here. When a focus session stops, they're saved with it.",
  },
  todo: {
    label: 'Todo',
    field: 'Todo pad',
    placeholder: 'Plan your next focus session here. When it starts, this list moves onto the scratchpad.',
  },
}

// The two pads behind tabs, one at a time at full height, on the tab last
// shown on this device. A focus session's start switches back to the
// scratchpad, where the Todo pad's list has just gone.
function Pads({
  autoFocus,
  onClose,
  headerClassName,
  fieldClassName,
}: {
  /** Put the caret in it, at the end, ready to type. */
  autoFocus: boolean
  /** A close button, for a pad that doesn't close by itself. */
  onClose?: () => void
  headerClassName: string
  fieldClassName: string
}) {
  const { padTab } = useFocusPrefs()
  const pad = usePad(padTab)
  const editor = useRef<MarkdownEditorHandle>(null)
  // Opening it puts the caret in it; going to the other pad doesn't.
  const [openedOn] = useState(padTab)
  const [switched, setSwitched] = useState(false)
  if (!switched && padTab !== openedOn) setSwitched(true)
  const copy = PADS[padTab]

  // Undo, not a confirm: the text comes back as it was.
  function clear() {
    const { text: before, edit, save } = pad
    edit('')
    save()
    editor.current?.focus()
    toast(`${copy.field} cleared`, {
      action: {
        label: 'Undo',
        onClick: () => {
          edit(before)
          save()
        },
      },
    })
  }

  return (
    <Tabs
      value={padTab}
      onValueChange={(tab) => setFocusPrefs({ padTab: tab === 'todo' ? 'todo' : 'scratchpad' })}
      className="min-h-0 flex-1 gap-0"
    >
      <div className={cn('flex h-11 shrink-0 items-center justify-between gap-2', headerClassName)}>
        <TabsList aria-label="Pads">
          {(['scratchpad', 'todo'] as const).map((tab) => (
            <TabsTrigger
              key={tab}
              value={tab}
              // The after: overlay grows the tab to a 44px touch target.
              className="py-2 text-[13px] after:absolute after:inset-x-0 after:-inset-y-1.5 md:py-1.5 md:text-xs"
            >
              {PADS[tab].label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="-mr-2 flex items-center gap-1">
          {pad.text && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={clear}>
              Clear
            </Button>
          )}
          {onClose && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close scratchpad"
              title="Close"
              className="text-muted-foreground"
              onClick={onClose}
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>
      {/* No tab stop of its own: the field inside is the next one. */}
      <TabsContent value={padTab} tabIndex={-1} className="flex min-h-0 flex-col">
        <MarkdownEditor
          key={padTab}
          ref={editor}
          value={pad.text}
          onChange={pad.edit}
          onBlur={pad.save}
          foldKey={`pad:${padTab}`}
          autoFocus={autoFocus && !switched}
          maxLength={SCRATCHPAD_MAX}
          placeholder={copy.placeholder}
          label={copy.field}
          className={fieldClassName}
        />
      </TabsContent>
    </Tabs>
  )
}
