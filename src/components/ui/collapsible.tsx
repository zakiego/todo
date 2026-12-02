import * as React from "react"
import {
  Collapsible as CollapsiblePrimitive,
  CollapsiblePanel,
  CollapsibleTrigger as CollapsibleTriggerPrimitive,
} from "@ui-sdk/react/collapsible"

type WithClassName<T> = Omit<T, "className"> & { className?: string }

function Collapsible({
  ...props
}: WithClassName<React.ComponentProps<typeof CollapsiblePrimitive>>) {
  return <CollapsiblePrimitive {...props} />
}

function CollapsibleTrigger({
  ...props
}: WithClassName<React.ComponentProps<typeof CollapsibleTriggerPrimitive>>) {
  return <CollapsibleTriggerPrimitive {...props} />
}

function CollapsibleContent({
  ...props
}: WithClassName<React.ComponentProps<typeof CollapsiblePanel>>) {
  return <CollapsiblePanel {...props} />
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
