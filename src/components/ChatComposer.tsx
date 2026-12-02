import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { ArrowUp, Square, TextQuote, X } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { ModelPicker, PermissionPicker } from './ChatSettings'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { CHAT_MESSAGE_MAX, type ChatQuote } from '@/lib/chat'
import { cn } from '@/lib/utils'

// Where a message is written. Docked on desktop: the text on top, and under it
// what the assistant may change without asking, the model and its effort, and
// Send. On a phone it's one row, text and Send, since the pickers sit in the
// header. The text
// grows with what's typed, up to a few lines, then scrolls. With a keyboard,
// Enter sends and Shift+Enter starts a new line; on a touch screen Enter is a
// new line and the arrow sends, since there's no Shift to reach for. While a
// reply streams in, the arrow turns into Stop.

const MAX_HEIGHT = 160

export interface ComposerHandle {
  focus: () => void
}

export const ChatComposer = forwardRef<
  ComposerHandle,
  {
    value: string
    onChange: (value: string) => void
    onSend: () => void
    onStop: () => void
    streaming: boolean
    /** Typing works, sending waits (a conversation still loading). */
    busy?: boolean
    disabled?: boolean
    placeholder: string
    autoFocus?: boolean
    /** Docked on desktop, with the pickers under the text; a phone's sheet, one row. */
    layout: 'docked' | 'sheet'
    /** Text the user selected to ask about, shown over what they type. */
    quote?: ChatQuote | null
    onClearQuote?: () => void
    className?: string
  }
>(function ChatComposer(
  {
    value,
    onChange,
    onSend,
    onStop,
    streaming,
    busy,
    disabled,
    placeholder,
    autoFocus,
    layout,
    quote,
    onClearQuote,
    className,
  },
  ref,
) {
  const field = useRef<HTMLTextAreaElement>(null)
  const touch = useMediaQuery('(pointer: coarse)')
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus() }), [])

  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [value])

  const canSend = !disabled && !streaming && !busy && !!value.trim()
  const sheet = layout === 'sheet'
  const action = streaming ? (
    <InputGroupButton
      size="icon-sm"
      variant="default"
      className="ms-auto size-10 shrink-0 pointer-fine:size-8"
      onClick={onStop}
      aria-label="Stop the reply"
    >
      <Square className="size-3 fill-current" />
    </InputGroupButton>
  ) : (
    <InputGroupButton
      type="submit"
      size="icon-sm"
      variant="default"
      className="ms-auto size-10 shrink-0 pointer-fine:size-8"
      disabled={!canSend}
      aria-label="Send"
    >
      <ArrowUp />
    </InputGroupButton>
  )
  return (
    <form
      className={cn('shrink-0 px-3 pt-2', className)}
      onSubmit={(e) => {
        e.preventDefault()
        if (canSend) onSend()
      }}
    >
      {/* No focus ring: the border just firms up while the field is focused. */}
      <InputGroup
        data-disabled={disabled}
        className="rounded-2xl has-[[data-slot=input-group-control]:focus-visible]:border-foreground/50 has-[[data-slot=input-group-control]:focus-visible]:ring-0"
      >
        {/* What "this" is in the message: the selection goes along with it. */}
        {quote && (
          <InputGroupAddon align="block-start" className="px-2 pt-2 pb-0">
            <div
              role="group"
              aria-label="Selected text"
              className="flex min-w-0 flex-1 items-start gap-2 rounded-lg bg-muted py-1.5 ps-2.5 pe-1"
            >
              <TextQuote aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <p className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 font-normal break-words whitespace-pre-wrap text-muted-foreground">
                {quote.text}
              </p>
              <InputGroupButton size="icon-xs" className="shrink-0" aria-label="Remove quote" onClick={onClearQuote}>
                <X />
              </InputGroupButton>
            </div>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={field}
          rows={1}
          value={value}
          autoFocus={autoFocus}
          disabled={disabled}
          maxLength={CHAT_MESSAGE_MAX}
          placeholder={placeholder}
          dir="auto"
          aria-label="Message the assistant"
          enterKeyHint={touch ? 'enter' : 'send'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && streaming) {
              e.preventDefault()
              e.stopPropagation()
              onStop()
            } else if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (canSend) onSend()
            }
          }}
          className={cn('min-h-0 px-3.5 leading-6 pointer-fine:text-[13px] pointer-fine:leading-5', sheet ? 'py-2.5' : 'pt-3 pb-1')}
          style={{ maxHeight: MAX_HEIGHT }}
        />
        {sheet ? (
          // A phone keeps the box one row: the pickers sit under the chat's title.
          <InputGroupAddon align="inline-end" className="self-end pb-1.5">
            {action}
          </InputGroupAddon>
        ) : (
          <InputGroupAddon align="block-end" className="@container/composer cursor-default gap-0.5 px-1.5 pb-1.5">
            <PermissionPicker disabled={disabled} />
            <ModelPicker disabled={disabled} />
            {action}
          </InputGroupAddon>
        )}
      </InputGroup>
    </form>
  )
})
