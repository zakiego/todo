import * as React from "react"
import {
  Tooltip as TooltipRoot,
  TooltipContent as TooltipContentPart,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip"

import { cn } from "@/lib/utils"

const SharedDelay = React.createContext<number | undefined>(undefined)

// ui-sdk groups tooltips without a provider. This one only hands a shared
// delay to the tooltips inside it, as Radix's delayDuration did.
function TooltipProvider({
  delayDuration = 0,
  children,
}: {
  delayDuration?: number
  children?: React.ReactNode
}) {
  return <SharedDelay value={delayDuration}>{children}</SharedDelay>
}

function Tooltip({ delay, ...props }: React.ComponentProps<typeof TooltipRoot>) {
  const shared = React.use(SharedDelay)
  return <TooltipRoot delay={delay ?? shared} {...props} />
}

// The arrow is drawn with ::before, a square turned 45deg and centred 2px inside
// the edge that faces the trigger. overflow-visible: the popover UA style clips.
function TooltipContent({
  className,
  sideOffset = 5,
  ...props
}: Omit<React.ComponentProps<typeof TooltipContentPart>, "className"> & { className?: string }) {
  return (
    <TooltipContentPart
      sideOffset={sideOffset}
      className={cn(
        "z-50 m-0 w-fit origin-(--transform-origin) overflow-visible rounded-md bg-foreground px-3 py-1.5 text-xs text-balance text-background",
        "transition-[opacity,scale] duration-125 ease-out-quint data-starting-style:scale-[0.97] data-starting-style:opacity-0 data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-ending-style:duration-100 data-instant:transition-none",
        "before:absolute before:size-2.5 before:-translate-x-1/2 before:-translate-y-1/2 before:rotate-45 before:rounded-[2px] before:bg-foreground before:content-['']",
        "data-[side=top]:before:top-[calc(100%-2px)] data-[side=top]:before:left-[var(--arrow-offset,50%)] data-[side=bottom]:before:top-0.5 data-[side=bottom]:before:left-[var(--arrow-offset,50%)] data-[side=left]:before:top-[var(--arrow-offset,50%)] data-[side=left]:before:left-[calc(100%-2px)] data-[side=right]:before:top-[var(--arrow-offset,50%)] data-[side=right]:before:left-0.5",
        className
      )}
      {...props}
    />
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
