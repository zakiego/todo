import * as React from "react"
import {
  Popover as PopoverRoot,
  PopoverContent as PopoverContentPart,
  PopoverDescription as PopoverDescriptionPart,
  PopoverTitle as PopoverTitlePart,
  PopoverTrigger,
} from "@ui-sdk/react/popover"

import { cn } from "@/lib/utils"

// ui-sdk has no Anchor part, only an `anchor` prop on the content, so
// PopoverAnchor hands its element to the content through this.
const AnchorContext = React.createContext<((el: HTMLElement | null) => void) | null>(null)
const AnchorElement = React.createContext<HTMLElement | null>(null)

function Popover(props: React.ComponentProps<typeof PopoverRoot>) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)
  return (
    <AnchorContext value={setAnchor}>
      <AnchorElement value={anchor}>
        <PopoverRoot {...props} />
      </AnchorElement>
    </AnchorContext>
  )
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  anchor,
  ...props
}: Omit<React.ComponentProps<typeof PopoverContentPart>, "className"> & { className?: string }) {
  const anchorElement = React.use(AnchorElement)
  return (
    <PopoverContentPart
      align={align}
      sideOffset={sideOffset}
      anchor={anchor ?? anchorElement ?? undefined}
      className={cn(
        "z-50 m-0 w-72 origin-(--transform-origin) rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden transition-[opacity,scale] duration-150 ease-out-quint data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-100",
        className
      )}
      {...props}
    />
  )
}

function PopoverAnchor(props: React.ComponentProps<"div">) {
  const setAnchor = React.use(AnchorContext)
  return <div data-slot="popover-anchor" {...props} ref={setAnchor} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-1 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof PopoverTitlePart>, "className"> & { className?: string }) {
  return <PopoverTitlePart className={cn("font-medium", className)} {...props} />
}

function PopoverDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof PopoverDescriptionPart>, "className"> & { className?: string }) {
  return (
    <PopoverDescriptionPart
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
}
