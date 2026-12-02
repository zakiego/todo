import * as React from "react"
import {
  Tabs as TabsPrimitive,
  TabsIndicator,
  TabsList as TabsListPrimitive,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs"

import { cn } from "@/lib/utils"

// shadcn's Tabs, in the app's segmented look (the date picker's Day | Week).
// The selected tab's pill is one indicator that slides between tabs.
function Tabs({
  className,
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive>, "className"> & { className?: string }) {
  return <TabsPrimitive className={cn("flex flex-col gap-2", className)} {...props} />
}

function TabsList({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof TabsListPrimitive>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}) {
  return (
    <TabsListPrimitive
      className={cn(
        "relative isolate inline-flex w-fit items-center gap-0.5 rounded-lg bg-muted p-0.5 text-muted-foreground",
        className
      )}
      {...props}
    >
      {children}
      <TabsIndicator className="absolute top-(--active-tab-top) left-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) rounded-md bg-background shadow-xs transition-[translate,width] duration-200 ease-out-quint data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
    </TabsListPrimitive>
  )
}

function TabsTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof TabsTab>, "className"> & { className?: string }) {
  return (
    <TabsTab
      className={cn(
        "relative z-10 inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-200 ease-out-quint outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-disabled:pointer-events-none data-disabled:opacity-50 data-selected:text-foreground md:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof TabsPanel>, "className"> & { className?: string }) {
  return <TabsPanel className={cn("flex-1 outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
