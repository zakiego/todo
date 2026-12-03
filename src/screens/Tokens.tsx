// Settings → Personal tokens: the tokens the desktop app, the CLI and Recall
// sign in with. Make one (it's shown once, to copy), and revoke one behind an
// Undo toast. The same rows `pnpm mcp:token` mints.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronLeft, Copy, Ellipsis, KeyRound, Plus, Trash2 } from 'lucide-react'
import { ActionMenu } from '@/components/ActionMenu'
import { ScreenHeader } from '@/components/ScreenHeader'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { revokeTokenLater, tokensQuery, useCreateToken } from '@/hooks/queries'
import { saveFailure } from '@/lib/errors'
import type { PersonalTokenRow } from '@/server/services/tokens'
import type { TokenScope } from '@/server/mcp/tokens'

const SCOPE_LABEL: Record<TokenScope, string> = { full: 'Full access', 'changes:read': 'Changes feed only' }

function when(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function Tokens() {
  const { data: tokens, isPending, isError, refetch, isRefetching } = useQuery(tokensQuery)
  const [creating, setCreating] = useState(false)
  // Remounts the dialog on every open, so it starts empty.
  const [opens, setOpens] = useState(0)

  return (
    <div>
      <Link
        to="/settings"
        className="-ms-2 mb-2 inline-flex h-8 items-center gap-0.5 rounded-lg pe-2.5 ps-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
        Settings
      </Link>
      <ScreenHeader
        subtitle="Settings"
        title="Personal tokens"
        action={
          <Button
            onClick={() => {
              setOpens((n) => n + 1)
              setCreating(true)
            }}
          >
            <Plus />
            Create token
          </Button>
        }
      />
      <p className="mb-6 text-sm text-muted-foreground">
        A token signs in the desktop app, the CLI, or another MCP client, with everything this account can do. Anyone
        holding one can read and change your tasks, so keep it secret and revoke the ones you no longer use.
      </p>
      {isPending ? (
        <Skeleton className="h-16 rounded-md" />
      ) : isError ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Couldn't load.</p>
          <Button variant="outline" size="sm" disabled={isRefetching} onClick={() => void refetch()}>
            {isRefetching && <Spinner />}
            Retry
          </Button>
        </div>
      ) : tokens.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
          No tokens yet.
        </div>
      ) : (
        <ItemGroup className="gap-2">
          {tokens.map((t) => (
            <TokenRow key={t.id} token={t} />
          ))}
        </ItemGroup>
      )}
      <CreateTokenDialog key={opens} open={creating} onOpenChange={setCreating} />
    </div>
  )
}

function TokenRow({ token }: { token: PersonalTokenRow }) {
  const queryClient = useQueryClient()
  return (
    <Item variant="outline" size="sm">
      <ItemMedia variant="icon">
        <KeyRound />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="max-w-full">
          <span className="truncate">{token.label || 'Untitled'}</span>
        </ItemTitle>
        <ItemDescription className="truncate">
          {SCOPE_LABEL[token.scope]} · Made {when(token.createdAt)} ·{' '}
          {token.lastUsedAt ? `Last used ${when(token.lastUsedAt)}` : 'Never used'}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <ActionMenu
          title={token.label}
          heading={token.label}
          groups={[
            [{ label: 'Revoke', icon: <Trash2 />, onSelect: () => revokeTokenLater(queryClient, token), destructive: true }],
          ]}
        >
          <Button variant="ghost" size="icon" className="size-10 pointer-fine:size-8" aria-label={`More for ${token.label}`}>
            <Ellipsis />
          </Button>
        </ActionMenu>
      </ItemActions>
    </Item>
  )
}

function CreateTokenDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const create = useCreateToken()
  const [label, setLabel] = useState('')
  const [scope, setScope] = useState<TokenScope>('full')
  const [made, setMade] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!label.trim() || create.isPending) return
    try {
      const { token } = await create.mutateAsync({ label, scope })
      setMade(token)
    } catch {
      // The error line under the form says why; the button tries again.
    }
  }

  function copy() {
    if (!made) return
    void navigator.clipboard.writeText(made).then(() => setCopied(true))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {made ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your token</DialogTitle>
              <DialogDescription>It won't be shown again. Paste it into the desktop app or your MCP client.</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2.5 font-mono text-xs" aria-label="Token">
                {made}
              </code>
              <Button variant="outline" onClick={copy} aria-label="Copy token">
                {copied ? <Check /> : <Copy />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create token</DialogTitle>
            </DialogHeader>
            <form onSubmit={submit} className="flex flex-col gap-4">
              <FieldGroup className="gap-4">
                <Field>
                  <FieldLabel htmlFor="token-label">Name</FieldLabel>
                  <Input
                    id="token-label"
                    autoFocus
                    maxLength={60}
                    placeholder="Desktop app"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel>Access</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    spacing={2}
                    value={scope}
                    onValueChange={(v: string) => {
                      if (v) setScope(v as TokenScope)
                    }}
                    className="w-full"
                  >
                    <ToggleGroupItem value="full" className="flex-1">
                      {SCOPE_LABEL.full}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="changes:read" className="flex-1">
                      {SCOPE_LABEL['changes:read']}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </Field>
              </FieldGroup>
              {create.error && <FieldError>{saveFailure(create.error)}</FieldError>}
              <DialogFooter>
                <Button
                  type="submit"
                  disabled={!label.trim() || create.isPending}
                  className={create.isPending ? 'disabled:opacity-100' : ''}
                >
                  {create.isPending && <Spinner />}
                  {create.isPending ? 'Creating…' : 'Create token'}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
