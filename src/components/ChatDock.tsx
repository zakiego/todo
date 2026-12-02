import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, PointerEvent, RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Sparkles } from 'lucide-react'
import { SheetHandle, useDragToDismiss } from '@/components/BottomSheet'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChat } from '@/hooks/useChat'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useSidebarCollapsed } from '@/hooks/useSidebarCollapsed'
import type { ChatQuote } from '@/lib/chat'
import { getChat, setChatOpen, setChatQuote } from '@/lib/chat-store'
import {
  CHAT_MAX_WIDTH,
  CHAT_MIN_WIDTH,
  chatWidthCss,
  clampChatWidth,
  getChatWidth,
  setChatWidth,
  subscribeChatWidth,
} from '@/lib/chat-width'
import { cn } from '@/lib/utils'

// Where the assistant lives on screen. On a wide screen it's a panel down the
// right side that stays open beside the lists, so you can watch it change them;
// from 1024px the page makes room for it (AppShell reads --chat-w), below that
// it lies over the page. Its left edge drags to make it wider or narrower
// (lib/chat-width.ts keeps the width per device). On a phone it's a sheet. Its
// insides (ChatPanel, and the Markdown renderer with it) load the first time
// they're needed.

const loadPanel = () => import('./ChatPanel')
const ChatPanel = lazy(loadPanel)

// Opened with a tap or ⌘J, the caret goes straight to the composer. Opened by
// itself (the panel was open when the page was last here), it doesn't. The
// panel reads the request while it renders and clears it once it's mounted.
let focusOnOpen = false
export const chatFocusRequested = () => focusOnOpen
export function chatFocusTaken(): void {
  focusOnOpen = false
}

export function toggleChat(): void {
  const open = !getChat().open
  focusOnOpen = open
  // Mounted inside the tap, so iOS raises the keyboard for the composer.
  flushSync(() => setChatOpen(open))
}

/**
 * Ask the assistant about some text the user selected: it goes along with the
 * next message, and the panel opens (or, already open, takes the caret).
 */
export function askAssistant(quote: ChatQuote): void {
  setChatQuote(quote)
  if (getChat().open) return
  focusOnOpen = true
  flushSync(() => setChatOpen(true))
}

export function ChatDock() {
  const desktop = useIsDesktop()
  const { open } = useChat()
  // Load the panel's code ahead of the first tap, once the app has settled.
  useEffect(() => {
    const timer = setTimeout(() => void loadPanel(), 3000)
    return () => clearTimeout(timer)
  }, [])
  if (desktop) return open ? <DockedChat /> : null
  return <ChatSheet open={open} />
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Spinner className="text-muted-foreground" />
    </div>
  )
}

// Portalled to <body>: the screen's surface carries a view-transition name,
// which makes it a stacking context of its own. No fade: ⌘J opens it, and it
// arrives with the page making room, all at once.
function DockedChat() {
  const saved = useSyncExternalStore(subscribeChatWidth, getChatWidth, () => null)
  const viewport = useViewportWidth()
  const width = chatWidthCss(saved, viewport)
  const panel = useRef<HTMLElement>(null)
  // The page makes room before the panel first paints, and follows a resize.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--chat-w', width)
  }, [width])
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty('--chat-w')
    },
    [],
  )
  return createPortal(
    <aside
      ref={panel}
      aria-label="Assistant"
      style={{ width }}
      className="fixed inset-y-0 right-0 z-30 flex flex-col border-l border-border bg-background shadow-lg lg:shadow-none"
    >
      <ResizeHandle panel={panel} />
      <Suspense fallback={<Loading />}>
        <ChatPanel variant="docked" />
      </Suspense>
    </aside>,
    document.body,
  )
}

// Re-renders the panel on a window resize only while a dragged width is in
// play, since the default width is CSS that follows the window by itself.
function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return width
}

/** Pixels one arrow key press moves the edge. */
const KEY_STEP = 16

// The panel's left edge. A drag writes the width straight onto the panel and
// --chat-w each frame, then keeps it once on release, so the panel's insides
// don't re-render while it moves. A double-click goes back to the default
// width, and the arrow keys move it once it has focus.
function ResizeHandle({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; width: number; next: number } | null>(null)

  const apply = (width: number) => {
    const css = `${width}px`
    if (panel.current) panel.current.style.width = css
    document.documentElement.style.setProperty('--chat-w', css)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !panel.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const width = panel.current.getBoundingClientRect().width
    drag.current = { x: e.clientX, width, next: width }
    setDragging(true)
    // The whole page shows the resize cursor and selects no text on the way.
    document.documentElement.setAttribute('data-chat-resizing', '')
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    // The panel sits on the right, so moving left makes it wider.
    d.next = clampChatWidth(d.width + d.x - e.clientX, window.innerWidth)
    apply(d.next)
  }
  const onPointerEnd = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setDragging(false)
    document.documentElement.removeAttribute('data-chat-resizing')
    if (d.next !== d.width) setChatWidth(d.next)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!panel.current) return
    const step = e.key === 'ArrowLeft' ? KEY_STEP : e.key === 'ArrowRight' ? -KEY_STEP : 0
    if (e.key === 'Home') setChatWidth(CHAT_MIN_WIDTH)
    else if (e.key === 'End') setChatWidth(clampChatWidth(CHAT_MAX_WIDTH, window.innerWidth))
    else if (step) setChatWidth(clampChatWidth(panel.current.getBoundingClientRect().width + step, window.innerWidth))
    else return
    e.preventDefault()
  }

  const now = panel.current ? Math.round(panel.current.getBoundingClientRect().width) : undefined
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize assistant"
      aria-valuemin={CHAT_MIN_WIDTH}
      aria-valuemax={CHAT_MAX_WIDTH}
      aria-valuenow={now}
      tabIndex={0}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onDoubleClick={() => setChatWidth(null)}
      onKeyDown={onKeyDown}
      // An 8px grab area centred on the border. The line it lights is 2px,
      // shown after a beat on hover (so passing over it on the way to a
      // scrollbar doesn't flash) and at once while dragging or focused.
      className={cn(
        'group/resize absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none',
        'before:absolute before:inset-y-0 before:left-[3px] before:w-0.5 before:bg-ring before:opacity-0 before:transition-opacity before:duration-150',
        'hover:before:opacity-100 hover:before:delay-200 focus-visible:before:opacity-100 data-dragging:before:opacity-100 data-dragging:before:delay-0',
        'motion-reduce:before:transition-none',
      )}
    />
  )
}

// The phone's assistant: a tall sheet. Only the handle drags it away, since a
// swipe over the conversation is for scrolling it.
function ChatSheet({ open }: { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useDragToDismiss(ref, () => setChatOpen(false))
  return (
    <Sheet open={open} onOpenChange={setChatOpen}>
      <SheetContent
        ref={ref}
        side="bottom"
        showCloseButton={false}
        className="h-[92dvh] gap-0 rounded-t-2xl p-0 outline-none"
        // The panel decides where the caret goes.
        initialFocus="none"
      >
        <SheetTitle className="sr-only">Assistant</SheetTitle>
        <SheetHandle {...drag.handleProps} />
        {/* No open check: the sheet's content only mounts while it's open or
            leaving, and the panel has to stay through the slide out. */}
        <Suspense fallback={<Loading />}>
          <ChatPanel variant="sheet" />
        </Suspense>
      </SheetContent>
    </Sheet>
  )
}

/** The sidebar's way in, an icon beside Search in its header. */
export function ChatNavButton() {
  const { open } = useChat()
  // Folded to the rail, the tip opens to the right, clear of the icon below.
  const collapsed = useSidebarCollapsed()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            data-chat-trigger
            onClick={toggleChat}
            aria-label="Assistant"
            aria-keyshortcuts="Meta+J"
            aria-expanded={open}
            // Open, it lights up its icon: the brand colour says the panel is
            // out without competing with the row that marks the screen.
            className={cn('text-muted-foreground', open && 'text-foreground')}
          />
        }
      >
        <Sparkles className={cn('size-4', open && 'text-brand')} />
      </TooltipTrigger>
      <TooltipContent side={collapsed ? 'right' : 'bottom'}>
        Assistant <Kbd className="ms-1">⌘J</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

/** The phone top bar's way in, beside Search. */
export function ChatTopbarButton() {
  const { open } = useChat()
  return (
    <button
      type="button"
      data-chat-trigger
      onClick={toggleChat}
      aria-label="Assistant"
      aria-expanded={open}
      className="relative flex size-8 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1.5 active:bg-accent"
    >
      <Sparkles className="size-[18px]" />
    </button>
  )
}
