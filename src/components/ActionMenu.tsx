import { Fragment, useCallback, useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { BottomSheet, SheetHeading, SheetRow, SheetSection } from '@/components/BottomSheet'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useFocusHandoff } from '@/hooks/useFocusHandoff'
import { useLongPress } from '@/hooks/useLongPress'
import { useIsDesktop } from '@/hooks/useMediaQuery'

export interface MenuAction {
  label: string
  icon?: React.ReactNode
  onSelect: () => void
  destructive?: boolean
  disabled?: boolean
  /** Moves focus into the page (a field, a dialog), and the closing menu leaves it there. */
  movesFocus?: boolean
  /** A link rather than an action: it opens in a new tab. */
  href?: string
}

// The body of a menu on a phone: 48px rows in a sheet, rather than a dropdown's
// 32px rows opening under the finger. Groups are what a desktop menu puts a
// separator between.
function SheetGroups({
  title,
  heading,
  groups,
  run,
}: {
  title: string
  heading?: string
  groups: MenuAction[][]
  run: (action: MenuAction) => void
}) {
  return (
    <>
      {heading && <SheetHeading title={heading} />}
      {groups.map((group, i) => (
        <SheetSection key={`${title}:${i}`}>
          {group.map((a) => (
            <SheetRow
              key={a.label}
              icon={a.icon}
              label={a.label}
              destructive={a.destructive}
              disabled={a.disabled}
              onSelect={() => run(a)}
            />
          ))}
        </SheetSection>
      ))}
    </>
  )
}

// One sheet's open state and how an action runs in it. An action that puts focus
// somewhere keeps it there as the sheet closes.
function useMenuSheet() {
  const [open, setOpenState] = useState(false)
  const [keepFocus, setKeepFocus] = useState(false)
  const setOpen = useCallback((next: boolean) => {
    if (next) setKeepFocus(false)
    setOpenState(next)
  }, [])
  const run = (action: MenuAction) => {
    setKeepFocus(!!action.movesFocus)
    setOpenState(false)
    if (action.href) window.open(action.href, '_blank', 'noopener,noreferrer')
    else action.onSelect()
  }
  return { open, setOpen, run, finalFocus: keepFocus ? ('none' as const) : undefined }
}

// A button's menu: a dropdown under it on desktop, a bottom sheet on a phone.
// `children` is the button.
export function ActionMenu({
  title,
  heading,
  groups,
  children,
}: {
  /** Announced to screen readers on a phone. */
  title: string
  /** A line at the top of the sheet: what the menu is about. */
  heading?: string
  groups: MenuAction[][]
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  const sheet = useMenuSheet()
  const focus = useFocusHandoff()
  if (desktop) {
    return (
      <DropdownMenu {...focus.menuProps}>
        <DropdownMenuTrigger render={children} />
        <DropdownMenuContent {...focus.contentProps} align="end">
          {groups.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <DropdownMenuSeparator />}
              {group.map((a) => (
                <DropdownMenuItem
                  key={a.label}
                  variant={a.destructive ? 'destructive' : undefined}
                  disabled={a.disabled}
                  onSelect={() => (a.movesFocus ? focus.handOff(a.onSelect) : a.onSelect())}
                >
                  {a.icon}
                  {a.label}
                </DropdownMenuItem>
              ))}
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  return (
    <>
      {renderElement('button', { onClick: () => sheet.setOpen(true) }, children)}
      <BottomSheet open={sheet.open} onOpenChange={sheet.setOpen} title={title} finalFocus={sheet.finalFocus}>
        <SheetGroups title={title} heading={heading} groups={groups} run={sheet.run} />
      </BottomSheet>
    </>
  )
}

// A thing's own menu: right-click on desktop, press and hold on a phone, which
// is 450ms and ours rather than the menu's own long press. `children` is the thing. With
// `disabled`, right-click is left to the browser, for a field's copy and paste.
export function PressMenu({
  title,
  heading,
  groups,
  disabled = false,
  children,
}: {
  title: string
  heading?: string
  groups: MenuAction[][]
  disabled?: boolean
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  if (desktop) return <RightClickMenu groups={groups} disabled={disabled} children={children} />
  if (disabled) return <>{children}</>
  return <PressSheet title={title} heading={heading} groups={groups} children={children} />
}

function RightClickMenu({
  groups,
  disabled,
  children,
}: {
  groups: MenuAction[][]
  disabled: boolean
  children: React.ReactElement
}) {
  const focus = useFocusHandoff()
  return (
    <ContextMenu {...focus.menuProps}>
      <ContextMenuTrigger render={children} disabled={disabled} />
      <ContextMenuContent {...focus.contentProps}>
        {groups.map((group, i) => (
          <Fragment key={i}>
            {i > 0 && <ContextMenuSeparator />}
            {group.map((a) =>
              a.href ? (
                <ContextMenuItem
                  key={a.label}
                  render={<a href={a.href} target="_blank" rel="noopener noreferrer" />}
                >
                  {a.icon}
                  {a.label}
                </ContextMenuItem>
              ) : (
                <ContextMenuItem
                  key={a.label}
                  variant={a.destructive ? 'destructive' : undefined}
                  disabled={a.disabled}
                  onSelect={() => (a.movesFocus ? focus.handOff(a.onSelect) : a.onSelect())}
                >
                  {a.icon}
                  {a.label}
                </ContextMenuItem>
              ),
            )}
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function PressSheet({
  title,
  heading,
  groups,
  children,
}: {
  title: string
  heading?: string
  groups: MenuAction[][]
  children: React.ReactElement
}) {
  // False until it's first pressed, so a list doesn't hold a closed sheet per row.
  const [mounted, setMounted] = useState(false)
  const sheet = useMenuSheet()
  const { setOpen } = sheet
  const press = useLongPress(
    useCallback(() => {
      setMounted(true)
      setOpen(true)
    }, [setOpen]),
  )
  return (
    <>
      {renderElement('div', { ...press.props, 'data-open': sheet.open ? '' : undefined }, children)}
      {mounted && (
        <BottomSheet open={sheet.open} onOpenChange={sheet.setOpen} title={title} finalFocus={sheet.finalFocus}>
          <SheetGroups title={title} heading={heading} groups={groups} run={sheet.run} />
        </BottomSheet>
      )}
    </>
  )
}
