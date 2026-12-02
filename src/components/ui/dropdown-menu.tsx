import * as React from "react"
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react"
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu"

import { cn } from "@/lib/utils"
import { Switch } from "@/components/ui/switch"

type Styled<P> = Omit<P, "className"> & { className?: string }
type Wrapped<P> = Omit<P, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}
type OptionalValue<P extends { value: string }> = Omit<P, "value"> & {
  value?: string
}

// A group label only names a group from inside one. Outside, it's a plain heading.
const InGroupContext = React.createContext(false)

function DropdownMenu(props: React.ComponentProps<typeof Menu>) {
  return <Menu {...props} />
}

function DropdownMenuTrigger(props: React.ComponentProps<typeof MenuTrigger>) {
  return <MenuTrigger {...props} />
}

function DropdownMenuContent({
  className,
  ...props
}: Styled<React.ComponentProps<typeof MenuContent>>) {
  return (
    <MenuContent
      className={cn(
        "z-50 max-h-(--available-height) min-w-[8rem] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-100",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuGroup(props: React.ComponentProps<typeof MenuGroup>) {
  return (
    <InGroupContext.Provider value>
      <MenuGroup {...props} />
    </InGroupContext.Provider>
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: Styled<React.ComponentProps<typeof MenuItem>> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MenuItem
      data-inset={inset}
      data-variant={variant}
      destructive={variant === "destructive"}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive dark:data-[variant=destructive]:data-highlighted:bg-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:*:[svg]:text-destructive!",
        className
      )}
      {...props}
    />
  )
}

// Checkbox and radio items close the menu like any other item, as Radix's did.
// Pass closeOnSelect={false} to keep it open.
function DropdownMenuCheckboxItem({
  className,
  children,
  value,
  closeOnSelect = true,
  ...props
}: Wrapped<OptionalValue<React.ComponentProps<typeof MenuCheckboxItem>>>) {
  const id = React.useId()
  return (
    <MenuCheckboxItem
      value={value ?? id}
      closeOnSelect={closeOnSelect}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <MenuItemIndicator>
          <CheckIcon className="size-4" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuCheckboxItem>
  )
}

// A checkbox item for on/off settings: same semantics, but the state shows as a
// switch on the right. The switch is decoration only, the item handles input.
function DropdownMenuSwitchItem({
  className,
  children,
  value,
  closeOnSelect = true,
  ...props
}: Wrapped<OptionalValue<React.ComponentProps<typeof MenuCheckboxItem>>>) {
  const id = React.useId()
  return (
    <MenuCheckboxItem
      value={value ?? id}
      closeOnSelect={closeOnSelect}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm whitespace-nowrap outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    >
      {(state) => (
        <>
          {children}
          <Switch
            checked={state.checked}
            render={<button tabIndex={-1} />}
            aria-hidden
            className="pointer-events-none ml-auto"
          />
        </>
      )}
    </MenuCheckboxItem>
  )
}

function DropdownMenuRadioGroup<T extends string = string>(
  props: React.ComponentProps<typeof MenuRadioGroup<T>>
) {
  return (
    <InGroupContext.Provider value>
      <MenuRadioGroup<T> {...props} />
    </InGroupContext.Provider>
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  closeOnSelect = true,
  ...props
}: Wrapped<React.ComponentProps<typeof MenuRadioItem>>) {
  return (
    <MenuRadioItem
      closeOnSelect={closeOnSelect}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <MenuItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuRadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & {
  inset?: boolean
}) {
  const classes = cn("px-2 py-1.5 text-sm font-medium data-[inset]:pl-8", className)
  return React.useContext(InGroupContext) ? (
    <MenuGroupLabel data-inset={inset} className={classes} {...props} />
  ) : (
    <div data-inset={inset} className={classes} {...props} />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: Styled<React.ComponentProps<typeof MenuSeparator>>) {
  return (
    <MenuSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub(props: React.ComponentProps<typeof MenuSub>) {
  return <MenuSub {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: Wrapped<React.ComponentProps<typeof MenuSubTrigger>> & {
  inset?: boolean
}) {
  return (
    <MenuSubTrigger
      data-inset={inset}
      className={cn(
        "flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[inset]:pl-8 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon aria-hidden className="ml-auto size-4" />
    </MenuSubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  ...props
}: Styled<React.ComponentProps<typeof MenuSubContent>>) {
  return (
    <MenuSubContent
      className={cn(
        "z-50 min-w-[8rem] origin-(--transform-origin) overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-lg transition-[opacity,scale] duration-150 ease-out-quint data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-100",
        className
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuSwitchItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
