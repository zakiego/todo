import * as React from "react"
import {
  SegmentedControl as SegmentedControlPrimitive,
  SegmentedControlIndicator,
  SegmentedControlItem as SegmentedControlItemPrimitive,
} from "@ui-sdk/react/segmented-control"

import { cn } from "@/lib/utils"

// ui-sdk's SegmentedControl in the Tabs look (ui/tabs.tsx), for a choice that
// owns no panel: the pickers' Day | Week and AM | PM. A radio group, so one tab
// stop and arrow keys. The checked pill is one indicator that slides between
// items on the Tabs indicator's 200ms ease-out-quint, and holds still on its
// first placement and under Reduce Motion.
function SegmentedControl({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SegmentedControlPrimitive>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}) {
  return (
    <SegmentedControlPrimitive
      className={cn(
        "relative isolate grid auto-cols-fr grid-flow-col gap-0.5 rounded-lg bg-muted p-0.5 text-muted-foreground",
        className
      )}
      {...props}
    >
      <SegmentedControlIndicator className="absolute top-(--segmented-control-indicator-top) left-0 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) translate-x-(--segmented-control-indicator-left) rounded-md bg-background shadow-xs transition-[translate] duration-200 ease-out-quint data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
      {children}
    </SegmentedControlPrimitive>
  )
}

// A press dims the label over the app's 150ms press; the label's color follows
// the pill over 200ms. 40px tall under a finger, 24px with a mouse.
function SegmentedControlItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof SegmentedControlItemPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <SegmentedControlItemPrimitive
      className={cn(
        "relative z-10 rounded-md py-3 text-xs font-medium [transition:color_200ms_var(--ease-out-quint),opacity_150ms_var(--ease-out-quint)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-60 data-checked:text-foreground data-disabled:opacity-50 pointer-fine:py-1 pointer-fine:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export { SegmentedControl, SegmentedControlItem }
