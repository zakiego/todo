import { useState } from 'react'
import { ChevronDown, Eye, Hand, ShieldCheck, Zap, type LucideIcon } from 'lucide-react'
import { BottomSheet, SheetChips, SheetRow, SheetSection } from '@/components/BottomSheet'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { InputGroupButton } from '@/components/ui/input-group'
import { useChatPrefs } from '@/hooks/useChatPrefs'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import {
  CHAT_EFFORTS,
  CHAT_MODELS,
  CHAT_PERMISSIONS,
  type ChatEffort,
  type ChatModelId,
  type ChatPermission,
} from '@/lib/chat'
import { setChatPrefs } from '@/lib/chat-prefs'
import { cn } from '@/lib/utils'

// The two pickers: what the assistant may change without asking, and which
// model answers at what effort. On desktop they sit under the message box and
// open a dropdown above it. On a phone they sit under the chat's title, the
// permission as its icon alone, and open a bottom sheet where each permission
// says what it does and effort is a row of chips under the models.

const PERMISSION_ICONS: Record<ChatPermission, LucideIcon> = {
  read: Eye,
  ask: Hand,
  deletes: ShieldCheck,
  auto: Zap,
}

const permissionOf = (id: ChatPermission) => CHAT_PERMISSIONS.find((p) => p.id === id)!
const modelOf = (id: ChatModelId) => CHAT_MODELS.find((m) => m.id === id)!
const effortOf = (id: ChatEffort) => CHAT_EFFORTS.find((e) => e.id === id)!

const MENU_LABEL = 'text-xs font-normal text-muted-foreground'

// A picker's button. In the composer's toolbar it's 40px tall under a finger
// and 32px with a mouse; in the phone's header it's a small chip under the
// chat's title.
function Trigger({
  label,
  compact,
  className,
  children,
  ...props
}: { label: string; compact?: boolean; children?: React.ReactNode } & Omit<React.ComponentProps<typeof Button>, 'size' | 'children'>) {
  const chevron = compact ? (
    <ChevronDown data-icon="inline-end" className="opacity-60" />
  ) : (
    // Dropped in the narrowest box, so both names fit beside Send.
    <ChevronDown data-icon="inline-end" className="hidden opacity-60 @xs/composer:inline" />
  )
  if (compact) {
    return (
      <Button
        variant="ghost"
        size="xs"
        aria-label={label}
        className={cn('h-7 min-w-0 gap-1 px-1.5 text-[13px] text-muted-foreground hover:text-foreground', className)}
        {...props}
      >
        {children}
        {chevron}
      </Button>
    )
  }
  return (
    <InputGroupButton
      size="sm"
      aria-label={label}
      className={cn('h-10 min-w-0 text-[13px] text-muted-foreground hover:text-foreground pointer-fine:h-8', className)}
      {...props}
    >
      {children}
      {chevron}
    </InputGroupButton>
  )
}

export function PermissionPicker({ disabled, compact }: { disabled?: boolean; compact?: boolean }) {
  const { permission } = useChatPrefs()
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  const current = permissionOf(permission)
  const Icon = PERMISSION_ICONS[permission]
  const pick = (id: string) => setChatPrefs({ permission: id as ChatPermission })
  const props = {
    label: `Permission: ${current.label}`,
    disabled,
    compact,
    // Never cut short: it's what the assistant may do on its own.
    className: 'shrink-0',
  }
  // Full access is amber, so it reads at a glance; in the header the icon
  // stands alone and the line under the message box says it in words.
  const face = (
    <>
      <Icon data-icon="inline-start" className={cn(permission === 'auto' && 'text-brand')} />
      {!compact && current.label}
    </>
  )

  if (!desktop) {
    return (
      <>
        <Trigger {...props} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          {face}
        </Trigger>
        <BottomSheet open={open} onOpenChange={setOpen} title="What the assistant may do">
          <SheetSection label="What the assistant may do">
            {CHAT_PERMISSIONS.map((p) => {
              const RowIcon = PERMISSION_ICONS[p.id]
              return (
                <SheetRow
                  key={p.id}
                  icon={<RowIcon className={cn(p.id === 'auto' && 'text-brand')} />}
                  label={p.label}
                  description={p.hint}
                  selected={p.id === permission}
                  onSelect={() => {
                    setOpen(false)
                    pick(p.id)
                  }}
                />
              )
            })}
          </SheetSection>
        </BottomSheet>
      </>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Trigger {...props}>{face}</Trigger>} />
      <DropdownMenuContent side={compact ? "bottom" : "top"} align="start" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel className={MENU_LABEL}>What the assistant may do</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={permission} onValueChange={pick}>
            {CHAT_PERMISSIONS.map((p) => {
              const RowIcon = PERMISSION_ICONS[p.id]
              return (
                <DropdownMenuRadioItem key={p.id} value={p.id} className="items-start">
                  <RowIcon className={cn('mt-0.5 text-muted-foreground', p.id === 'auto' && 'text-brand')} />
                  <span className="flex min-w-0 flex-col">
                    <span>{p.label}</span>
                    <span className="text-xs text-muted-foreground">{p.hint}</span>
                  </span>
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const NO_EFFORT = 'answers without an effort setting'

export function ModelPicker({ disabled, compact }: { disabled?: boolean; compact?: boolean }) {
  const { model, effort } = useChatPrefs()
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  const current = modelOf(model)
  const level = effortOf(effort)
  const pickModel = (id: string) => setChatPrefs({ model: id as ChatModelId })
  const pickEffort = (id: string) => setChatPrefs({ effort: id as ChatEffort })
  const props = {
    label: current.effort ? `Model: ${current.label}, ${level.label} effort` : `Model: ${current.label}`,
    disabled,
    compact,
    // The one that gives way when there's no room.
    className: 'shrink',
  }
  const face = (
    <span className="truncate">
      {current.label}
      {/* In the composer the effort steps aside when the box is narrow; the menu still shows it. */}
      {current.effort && (
        <span className={cn('opacity-70', !compact && 'hidden @sm/composer:inline')}> · {level.label}</span>
      )}
    </span>
  )

  if (!desktop) {
    return (
      <>
        <Trigger {...props} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          {face}
        </Trigger>
        <BottomSheet open={open} onOpenChange={setOpen} title="Model and effort">
          <SheetSection label="Model">
            {CHAT_MODELS.map((m) => (
              <SheetRow key={m.id} label={m.label} selected={m.id === model} onSelect={() => pickModel(m.id)} />
            ))}
          </SheetSection>
          <SheetSection label="Effort">
            {current.effort ? (
              <SheetChips
                wrap
                value={effort}
                onSelect={pickEffort}
                choices={CHAT_EFFORTS.map((e) => ({ value: e.id, label: e.label }))}
              />
            ) : (
              <p className="px-4 py-2 text-sm text-muted-foreground">
                {current.label} {NO_EFFORT}.
              </p>
            )}
          </SheetSection>
        </BottomSheet>
      </>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Trigger {...props}>{face}</Trigger>} />
      <DropdownMenuContent side={compact ? "bottom" : "top"} align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className={MENU_LABEL}>Model</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={model} onValueChange={pickModel}>
            {CHAT_MODELS.map((m) => (
              // Stays open, so the effort can be picked next.
              <DropdownMenuRadioItem key={m.id} value={m.id} closeOnSelect={false}>
                {m.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className={MENU_LABEL}>
            {current.effort ? 'Effort' : `${current.label} ${NO_EFFORT}.`}
          </DropdownMenuLabel>
          {current.effort && (
            <DropdownMenuRadioGroup value={effort} onValueChange={pickEffort}>
              {CHAT_EFFORTS.map((e) => (
                <DropdownMenuRadioItem key={e.id} value={e.id}>
                  {e.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
