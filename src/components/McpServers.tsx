// Settings → MCP servers: the other MCP servers whose tools the assistant may
// use. A row per server (switch it off, list its tools again, remove it), and a
// dialog to add one, which connects before it saves so a wrong URL or token
// says so there.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Ellipsis, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { ActionMenu } from '@/components/ActionMenu'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import {
  mcpServersQuery,
  useAddMcpServer,
  removeMcpServerLater,
  useRefreshMcpServer,
  useSetMcpServerEnabled,
} from '@/hooks/queries'
import { linkHost } from '@/lib/links'
import { saveFailure } from '@/lib/errors'
import type { McpServer } from '@/server/services/mcp-servers'

const toolCount = (n: number) => (n === 1 ? '1 tool' : `${n} tools`)

export function McpServers() {
  const { data: servers, isPending, isError, refetch, isRefetching } = useQuery(mcpServersQuery)
  const [adding, setAdding] = useState(false)
  // Remounts the form on every open, so it starts empty.
  const [opens, setOpens] = useState(0)

  if (isPending) return <Skeleton className="h-16 rounded-md" />
  if (isError) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Couldn't load.</p>
        <Button variant="outline" size="sm" disabled={isRefetching} onClick={() => void refetch()}>
          {isRefetching && <Spinner />}
          Retry
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {servers.length > 0 && (
        <ItemGroup className="gap-2">
          {servers.map((s) => (
            <ServerRow key={s.id} server={s} />
          ))}
        </ItemGroup>
      )}
      <Button
        variant="outline"
        className="self-start"
        onClick={() => {
          setOpens((n) => n + 1)
          setAdding(true)
        }}
      >
        <Plus />
        Add server
      </Button>
      <AddServerDialog key={opens} open={adding} onOpenChange={setAdding} />
    </div>
  )
}

function ServerRow({ server }: { server: McpServer }) {
  const queryClient = useQueryClient()
  const setEnabled = useSetMcpServerEnabled()
  const refresh = useRefreshMcpServer()

  function relist() {
    refresh.mutate(server.id, {
      onSuccess: (s) => toast.success(`${s.name}: ${toolCount(s.tools.length)}`),
      onError: (e) => toast.error(`${server.name}: ${saveFailure(e)}`),
    })
  }

  return (
    <Item variant="outline" size="sm">
      <ItemMedia variant="icon" className={server.enabled ? 'text-foreground' : 'text-muted-foreground'}>
        {refresh.isPending ? <Spinner /> : <Plug />}
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="max-w-full">
          <span className="truncate">{server.name}</span>
        </ItemTitle>
        <ItemDescription className="truncate">
          {linkHost(server.url)} · {toolCount(server.tools.length)}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Switch
          checked={server.enabled}
          onCheckedChange={(enabled) => setEnabled.mutate({ id: server.id, enabled })}
          aria-label={`Let the assistant use ${server.name}`}
        />
        <ActionMenu
          title={server.name}
          heading={server.name}
          groups={[
            [{ label: 'Refresh tools', icon: <RefreshCw />, onSelect: relist, disabled: refresh.isPending }],
            [{ label: 'Remove', icon: <Trash2 />, onSelect: () => removeMcpServerLater(queryClient, server), destructive: true }],
          ]}
        >
          <Button variant="ghost" size="icon" className="size-10 pointer-fine:size-8" aria-label={`More for ${server.name}`}>
            <Ellipsis />
          </Button>
        </ActionMenu>
      </ItemActions>
    </Item>
  )
}

// "https://mcp.linear.app/mcp" suggests "Linear".
export function nameFromUrl(raw: string): string {
  let host: string
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`).hostname
  } catch {
    return ''
  }
  const parts = host.split('.').filter((p) => !['www', 'mcp', 'api', 'app'].includes(p))
  const word = parts.length > 1 ? parts[parts.length - 2] : (parts[0] ?? '')
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : ''
}

function AddServerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const add = useAddMcpServer()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false)
  const [token, setToken] = useState('')
  const ready = !!url.trim() && !!name.trim()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || add.isPending) return
    try {
      const server = await add.mutateAsync({ name, url, token: token || undefined })
      toast.success(`${server.name}: ${toolCount(server.tools.length)}`)
      onOpenChange(false)
    } catch {
      // The error line under the form says why; the button tries again.
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add MCP server</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="mcp-url">URL</FieldLabel>
              <Input
                id="mcp-url"
                autoFocus
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="https://mcp.example.com/mcp"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  if (!named) setName(nameFromUrl(e.target.value))
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="mcp-name">Name</FieldLabel>
              <Input
                id="mcp-name"
                placeholder="GitHub"
                maxLength={40}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNamed(true)
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="mcp-token">Token</FieldLabel>
              <Input
                id="mcp-token"
                type="password"
                autoComplete="off"
                placeholder="Optional"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
          </FieldGroup>
          {add.error && <FieldError>{saveFailure(add.error)}</FieldError>}
          <DialogFooter>
            <Button type="submit" disabled={!ready || add.isPending} className={add.isPending ? 'disabled:opacity-100' : ''}>
              {add.isPending && <Spinner />}
              {add.isPending ? 'Connecting…' : 'Connect'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
