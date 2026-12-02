import * as React from "react"
import { XIcon } from "lucide-react"
import {
  Dialog as Sheet,
  DialogBackdrop,
  DialogClose as SheetClose,
  DialogContent as SheetContentPart,
  DialogDescription as SheetDescriptionPart,
  DialogTitle as SheetTitlePart,
  DialogTrigger as SheetTrigger,
} from "@ui-sdk/react/dialog"

import { KeyboardInset } from "@/hooks/useKeyboardInset"
import { cn } from "@/lib/utils"
import { closeButtonClass } from "@/components/ui/dialog"

// A plain ui-sdk Dialog dressed as a sheet, not a Drawer: the app drags its
// sheets itself (useDragToDismiss), and the Drawer would fight it for translate.
function SheetOverlay({
  className,
  instant = false,
  ...props
}: Omit<React.ComponentProps<typeof DialogBackdrop>, "className"> & {
  className?: string
  instant?: boolean
}) {
  return (
    <DialogBackdrop
      className={cn(
        "fixed inset-0 z-50 m-0 size-auto border-0 bg-black/50 p-0",
        !instant && "transition-opacity duration-180 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-150",
        className
      )}
      {...props}
    />
  )
}

// The bottom sheet is the phone's dialog, so it tracks the on-screen keyboard:
// it sits on top of it (bottom: var(--kb)) and caps its height by the visible
// area (--vvh), instead of hiding its footer underneath. It only holds those two
// numbers while it's open, on itself. See KeyboardInset.
// The content is a popover element, whose UA style sets inset: 0 and
// width: fit-content, so the sheet resets the top edge and the width.
// Every sheet in the app comes up from the bottom; shadcn's other sides (and
// their 500ms ease-in-out slides) went unused, so they're gone.
const bottomSide =
  "inset-x-0 top-auto bottom-[var(--kb,0px)] h-auto max-h-[calc(var(--vvh,100dvh)*0.92)] w-auto border-t"

// Kept apart so `instant` can leave it off. Keyframes rather than a transition:
// useDragToDismiss writes inline transitions on the sheet, which would cancel
// a class transition but leave an animation alone.
// It opens in 300ms with the app's ease-out-quint and closes in 200ms.
const bottomMotion = "animate-sheet data-ending-style:animate-sheet-out"

function SheetContent({
  className,
  children,
  side: _side = "bottom",
  showCloseButton = true,
  instant = false,
  ...props
}: Omit<React.ComponentProps<typeof SheetContentPart>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
  side?: "bottom"
  showCloseButton?: boolean
  // No open or close motion, for a sheet opened from the keyboard many times a day.
  instant?: boolean
}) {
  return (
    <>
      <SheetOverlay instant={instant} />
      <SheetContentPart
        className={cn(
          "fixed z-50 m-0 flex flex-col gap-4 overflow-visible bg-background p-0 text-foreground shadow-lg outline-none",
          bottomSide,
          !instant && bottomMotion,
          className
        )}
        data-close-button={showCloseButton || undefined}
        {...props}
      >
        <KeyboardInset />
        {children}
        {showCloseButton && (
          <SheetClose className={closeButtonClass}>
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetClose>
        )}
      </SheetContentPart>
    </>
  )
}

// Clears the close button (28px, 10px in from the corner) when the sheet has one.
function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4 in-data-close-button:pr-12", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof SheetTitlePart>, "className"> & { className?: string }) {
  return (
    <SheetTitlePart
      className={cn("font-semibold text-foreground", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof SheetDescriptionPart>, "className"> & { className?: string }) {
  return (
    <SheetDescriptionPart
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
