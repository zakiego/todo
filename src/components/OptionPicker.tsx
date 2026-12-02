import { useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { BottomSheet, SheetSection, SheetRow } from '@/components/BottomSheet'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useIsDesktop } from '@/hooks/useMediaQuery'

export interface PickerOption {
  value: string
  label: string
  icon?: React.ReactNode
  /** Extra left padding, for a tree (sub-projects under their parent). */
  indent?: number
}

// Pick one of a short list: a dropdown next to the trigger on desktop, a bottom
// sheet with 48px rows on a phone, where a dropdown would open half under the
// keyboard or off the edge of the screen.
export function OptionPicker({
  title,
  value,
  options,
  onSelect,
  disabled = false,
  align = 'start',
  side,
  className,
  children,
}: {
  /** Heading for the sheet; also its screen-reader label. */
  title: string
  value: string
  options: PickerOption[]
  onSelect: (value: string) => void
  disabled?: boolean
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  /** Extra classes for the desktop menu (width, mostly). */
  className?: string
  /** The trigger. */
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)

  if (!desktop) {
    return (
      <>
        {renderElement('button', { onClick: disabled ? undefined : () => setOpen(true) }, children)}
        <BottomSheet open={open} onOpenChange={setOpen} title={title}>
          <SheetSection label={title}>
            {options.map((o) => (
              <SheetRow
                key={o.value}
                icon={o.icon}
                label={o.label}
                indent={o.indent}
                selected={o.value === value}
                onSelect={() => {
                  setOpen(false)
                  onSelect(o.value)
                }}
              />
            ))}
          </SheetSection>
        </BottomSheet>
      </>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={children} disabled={disabled} />
      <DropdownMenuContent align={align} side={side} className={className}>
        <DropdownMenuRadioGroup value={value} onValueChange={onSelect}>
          {options.map((o) => (
            <DropdownMenuRadioItem
              key={o.value}
              value={o.value}
              style={o.indent ? { paddingLeft: 32 + o.indent } : undefined}
            >
              {o.icon}
              <span className="truncate">{o.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
