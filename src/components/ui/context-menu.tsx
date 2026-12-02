import * as React from "react"
import { Menu, MenuContent, MenuContextTrigger } from "@ui-sdk/react/menu"

import { cn } from "@/lib/utils"

// One menu covers both, so the parts inside are the dropdown's.
export {
  DropdownMenuItem as ContextMenuItem,
  DropdownMenuCheckboxItem as ContextMenuCheckboxItem,
  DropdownMenuRadioItem as ContextMenuRadioItem,
  DropdownMenuLabel as ContextMenuLabel,
  DropdownMenuSeparator as ContextMenuSeparator,
  DropdownMenuShortcut as ContextMenuShortcut,
  DropdownMenuGroup as ContextMenuGroup,
  DropdownMenuSub as ContextMenuSub,
  DropdownMenuSubContent as ContextMenuSubContent,
  DropdownMenuSubTrigger as ContextMenuSubTrigger,
  DropdownMenuRadioGroup as ContextMenuRadioGroup,
} from "@/components/ui/dropdown-menu"

// Set when the finger that long-pressed the trigger lifts with the menu open.
// The browser can still send a click for that release, and a phone snaps it to
// the nearest item, which sits a few pixels from the finger. The menu drops that
// click. A new press or key inside the menu clears it.
const ReleaseGuardContext = React.createContext<React.RefObject<boolean> | null>(
  null
)

function ContextMenu(props: React.ComponentProps<typeof Menu>) {
  const releaseGuard = React.useRef(false)
  return (
    <ReleaseGuardContext.Provider value={releaseGuard}>
      <Menu {...props} />
    </ReleaseGuardContext.Provider>
  )
}

// select-none, or iOS starts selecting the text under the finger before the
// long press opens the menu.
function ContextMenuTrigger({
  className,
  onPointerDown,
  onPointerUp,
  ...props
}: Omit<React.ComponentProps<typeof MenuContextTrigger>, "className"> & {
  className?: string
}) {
  const releaseGuard = React.useContext(ReleaseGuardContext)
  return (
    <MenuContextTrigger
      className={cn("pointer-coarse:select-none", className)}
      onPointerDown={(e) => {
        onPointerDown?.(e)
        if (releaseGuard) releaseGuard.current = false
      }}
      onPointerUp={(e) => {
        onPointerUp?.(e)
        // A touch stays captured to the element it started on, so this fires
        // here even though the menu is now under the finger.
        if (releaseGuard && e.pointerType !== "mouse") {
          releaseGuard.current = e.currentTarget.hasAttribute("data-open")
        }
      }}
      {...props}
    />
  )
}

function ContextMenuContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuContent>, "className"> & {
  className?: string
}) {
  const releaseGuard = React.useContext(ReleaseGuardContext)
  const clearGuard = () => {
    if (releaseGuard) releaseGuard.current = false
  }
  return (
    // Two changes from the dropdown's classes. No slide-in: this menu opens at
    // the cursor, and sliding toward it would put an item under the cursor while
    // the right button is still down. Releasing there selects that item. And a
    // width cap, so a wide menu opened mid-screen on a narrow window wraps its
    // text instead of running off the edge.
    <MenuContent
      onPointerDownCapture={clearGuard}
      onKeyDownCapture={clearGuard}
      onClickCapture={(e) => {
        if (!releaseGuard?.current) return
        releaseGuard.current = false
        e.preventDefault()
        e.stopPropagation()
      }}
      className={cn(
        "z-50 max-h-(--available-height) max-w-(--available-width) min-w-[8rem] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-100",
        className
      )}
      {...props}
    />
  )
}

export { ContextMenu, ContextMenuTrigger, ContextMenuContent }
