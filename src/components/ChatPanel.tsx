import { useEffect, useMemo, useRef, useState } from 'react'
import { useMatch } from '@tanstack/react-router'
import { ChevronLeft, History, Sparkles, SquarePen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { ChatComposer, type ComposerHandle } from './ChatComposer'
import { ChatHistory } from './ChatHistory'
import { ChatMessages, type MessageActions } from './ChatMessages'
import { ModelPicker, PermissionPicker } from './ChatSettings'
import { chatFocusRequested, chatFocusTaken } from './ChatDock'
import { useProjectTree } from '@/hooks/queries'
import { useChat, useChatHooks, useChatThreads } from '@/hooks/useChat'
import { chatTitle, pendingApprovals } from '@/lib/chat'
import {
  answerChat,
  canResend,
  newChat,
  openChat,
  regenerateChat,
  retryChat,
  sendChat,
  setChatDraft,
  setChatHistory,
  setChatOpen,
  setChatQuote,
  stopChat,
} from '@/lib/chat-store'
import { cn } from '@/lib/utils'

// The assistant's panel: a header, the conversation (or the list of past ones)
// and the composer. Loaded the first time the panel opens (ChatDock), along
// with the Markdown renderer its replies need.

export default function ChatPanel({ variant }: { variant: 'docked' | 'sheet' }) {
  const chat = useChat()
  const hooks = useChatHooks()
  const threads = useChatThreads()
  const enabled = threads.data?.enabled ?? true
  const composer = useRef<ComposerHandle>(null)
  const streaming = chat.status === 'streaming'
  const actions = useMemo<MessageActions>(
    () => ({
      regenerate: () => regenerateChat(hooks),
      retry: () => retryChat(hooks),
      answer: (yes) => answerChat(yes, hooks),
    }),
    [hooks],
  )

  // The conversation this device had open last time, from the server.
  useEffect(() => {
    if (!chat.loaded && chat.status === 'idle' && !chat.error) void openChat(chat.threadId, hooks, true)
  }, [chat.loaded, chat.status, chat.error, chat.threadId, hooks])

  const send = (text: string) => {
    sendChat(text, hooks)
    composer.current?.focus()
  }

  // Asked about a selection with the panel already open: the caret goes to the message.
  useEffect(() => {
    if (chat.quote) composer.current?.focus()
  }, [chat.quote])

  // A tap on the trigger puts the caret in the composer, on a phone only for a
  // new conversation: in an old one the keyboard would cover what you came to read.
  const [focusNow] = useState(() => chatFocusRequested() && (variant === 'docked' || chat.messages.length === 0))
  useEffect(chatFocusTaken, [])

  const asking = pendingApprovals(chat.messages.at(-1)).length > 0
  // The chat's title as the history lists it, or its first message until the
  // list catches up.
  const firstText = chat.messages[0]?.parts.find((p) => p.type === 'text')?.text ?? ''
  const title =
    threads.data?.threads.find((t) => t.id === chat.threadId)?.title || chatTitle(firstText) || 'Assistant'
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        // Escape closes the docked panel, once nothing inside wanted it.
        if (e.key === 'Escape' && variant === 'docked' && !e.defaultPrevented) {
          setChatOpen(false)
          // The first one that isn't behind a full-screen page (inert).
          const triggers = document.querySelectorAll<HTMLElement>('[data-chat-trigger]')
          Array.from(triggers).find((t) => !t.closest('[inert]') && t.checkVisibility())?.focus()
        }
      }}
    >
      <header
        className={cn(
          'flex shrink-0 items-center gap-0.5 pe-2',
          variant === 'docked' ? 'h-14 border-b border-border ps-4' : 'min-h-12 pb-1 ps-3',
        )}
      >
        {chat.history ? (
          <>
            <HeaderButton label="Back to the chat" onClick={() => setChatHistory(false)} className="-ms-2">
              <ChevronLeft className="size-[18px]" />
            </HeaderButton>
            <h2 className="flex-1 text-[15px] font-semibold">Chats</h2>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col items-start">
            <h2 className="max-w-full truncate text-[15px] leading-5 font-semibold">{title}</h2>
            {/* A phone's composer is one row, so its pickers sit here. */}
            {variant === 'sheet' && enabled && (
              <div className="-ms-1.5 flex max-w-full min-w-0 items-center">
                <ModelPicker compact />
                <PermissionPicker compact />
              </div>
            )}
          </div>
        )}
        {!chat.history && (
          <HeaderButton label="Past chats" onClick={() => setChatHistory(true)}>
            <History className="size-[18px]" />
          </HeaderButton>
        )}
        <HeaderButton
          label="New chat"
          disabled={chat.loaded && chat.messages.length === 0 && !chat.history}
          onClick={() => {
            newChat()
            composer.current?.focus()
          }}
        >
          <SquarePen className="size-[18px]" />
        </HeaderButton>
        <HeaderButton label="Close" onClick={() => setChatOpen(false)}>
          <X className="size-[18px]" />
        </HeaderButton>
      </header>

      {chat.history ? (
        <ChatHistory
          threads={threads.data?.threads}
          loading={threads.isLoading}
          currentId={chat.threadId}
          onOpen={(id) => void openChat(id, hooks)}
        />
      ) : (
        <>
          {chat.status === 'loading' ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner className="text-muted-foreground" />
            </div>
          ) : !chat.loaded && chat.error ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
              {chat.error}
              <Button size="sm" variant="outline" onClick={() => void openChat(chat.threadId, hooks)}>
                Try again
              </Button>
            </div>
          ) : chat.messages.length === 0 ? (
            <EmptyState enabled={enabled} onPick={send} />
          ) : (
            <ChatMessages
              messages={chat.messages}
              streaming={streaming}
              error={chat.error}
              // Retry sends the failed request again, or carries on a reply
              // found broken off.
              retry={canResend() || chat.interrupted}
              interrupted={chat.interrupted}
              actions={actions}
            />
          )}
          <ChatComposer
            ref={composer}
            value={chat.draft}
            onChange={setChatDraft}
            onSend={() => send(chat.draft)}
            onStop={() => stopChat(hooks)}
            streaming={streaming}
            busy={chat.status === 'loading'}
            disabled={!enabled}
            placeholder={asking ? 'Or say something else…' : chat.quote ? 'Ask about this…' : 'Ask about your tasks…'}
            quote={chat.quote}
            onClearQuote={() => {
              setChatQuote(null)
              composer.current?.focus()
            }}
            autoFocus={focusNow && enabled}
            layout={variant}
            className={variant === 'docked' ? 'pb-3' : 'pb-safe-footer'}
          />
        </>
      )}
    </div>
  )
}

function HeaderButton({
  label,
  className,
  ...props
}: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      {...props}
    />
  )
}

const SUGGESTIONS = ["What's due today?", "What's overdue?", 'Plan my week', 'What did I finish this week?']

function EmptyState({ enabled, onPick }: { enabled: boolean; onPick: (text: string) => void }) {
  // On a project's page, one suggestion is about that project.
  const projectId = useMatch({
    from: '/_app/projects/$projectId',
    shouldThrow: false,
    select: (m) => m.params.projectId,
  })
  const project = useProjectTree().byId.get(projectId ?? '')
  const suggestions = project ? [`What's left in ${project.name}?`, ...SUGGESTIONS.slice(0, 3)] : SUGGESTIONS
  return (
    <Empty className="min-h-0 overflow-y-auto px-6 py-8 md:p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="rounded-full bg-brand/15 text-brand">
          <Sparkles />
        </EmptyMedia>
        <EmptyTitle>How can I help?</EmptyTitle>
        <EmptyDescription className="max-w-64">
          {enabled ? (
            'Ask about your tasks, or tell me what to add, move or finish.'
          ) : (
            <>
              The assistant isn't set up yet. Add a <code className="font-mono text-[0.9em]">GATEWAY_KEY</code> secret
              (a key for the AI gateway) to the Worker, then reload.
            </>
          )}
        </EmptyDescription>
      </EmptyHeader>
      {enabled && (
        <EmptyContent className="max-w-80 flex-row flex-wrap justify-center gap-2">
          {suggestions.map((s) => (
            <Button key={s} variant="outline" size="sm" className="rounded-full font-normal" onClick={() => onPick(s)}>
              {s}
            </Button>
          ))}
        </EmptyContent>
      )}
    </Empty>
  )
}
