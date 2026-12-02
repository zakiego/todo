"use client"

import * as React from "react"
import { XIcon } from "lucide-react"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent as DialogContentPart,
  DialogDescription as DialogDescriptionPart,
  DialogTitle as DialogTitlePart,
  DialogTrigger,
} from "@ui-sdk/react/dialog"

import { KeyboardInset } from "@/hooks/useKeyboardInset"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

// ui-sdk renders the dialog in place, in the top layer, so there's nothing to
// portal. Kept so existing imports still compile.
function DialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function DialogOverlay({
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
        // The backdrop is a popover element: the reset undoes its UA box.
        "fixed inset-0 z-50 m-0 size-auto border-0 bg-black/50 p-0",
        !instant && "transition-opacity duration-180 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-150",
        className
      )}
      {...props}
    />
  )
}

// The icon sits where the old bare X did (16px in from the corner), now on a
// 28px plate whose after: overlay grows the touch target to 44px.
const closeButtonClass =
  "absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-[color,scale] duration-150 ease-out-quint after:absolute after:-inset-2 hover:bg-accent hover:text-foreground active:scale-90 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

function DialogContent({
  className,
  children,
  showCloseButton = true,
  instant = false,
  ...props
}: Omit<React.ComponentProps<typeof DialogContentPart>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
  showCloseButton?: boolean
  // No open or close motion, for a dialog opened from the keyboard many times a day.
  instant?: boolean
}) {
  return (
    <>
      <DialogOverlay instant={instant} />
      <DialogContentPart
        // Centred in what's visible (--vvh), with an autofocused field's keyboard
        // up. minmax(0, 1fr): a long unbroken name wraps rather than widening the
        // grid and pushing the buttons out. The popover UA style sets inset: 0,
        // margin: auto and CanvasText, hence the resets and text-foreground.
        className={cn(
          "fixed top-[calc(var(--vvh,100dvh)/2)] right-auto bottom-auto left-[50%] z-50 m-0 grid max-h-[calc(var(--vvh,100dvh)-1rem)] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto rounded-lg border bg-background p-6 text-foreground shadow-lg outline-none sm:max-w-lg",
          showCloseButton && "[&_[data-slot=dialog-header]]:pr-6",
          !instant && "transition-[opacity,scale] duration-200 ease-out-quint data-starting-style:scale-[0.96] data-starting-style:opacity-0 data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-ending-style:duration-150",
          className
        )}
        {...props}
      >
        <KeyboardInset />
        {children}
        {showCloseButton && (
          <DialogClose className={closeButtonClass}>
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogClose>
        )}
      </DialogContentPart>
    </>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DialogTitlePart>, "className"> & { className?: string }) {
  return (
    <DialogTitlePart
      className={cn("text-lg leading-tight font-semibold [overflow-wrap:anywhere]", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DialogDescriptionPart>, "className"> & { className?: string }) {
  return (
    <DialogDescriptionPart
      className={cn("text-sm text-muted-foreground [overflow-wrap:anywhere]", className)}
      {...props}
    />
  )
}

export {
  closeButtonClass,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
