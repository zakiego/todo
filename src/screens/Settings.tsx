import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Bell, BellOff, CalendarDays, CalendarOff, KeyRound, LayoutList, List, LogOut, Monitor, Moon, Sun } from 'lucide-react'
import { InstallSteps } from '@/components/InstallHint'
import { McpServers } from '@/components/McpServers'
import { ScreenHeader } from '@/components/ScreenHeader'
import { Button } from '@/components/ui/button'
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { googleStatusQuery, useDisconnectGoogle, useSessionUser } from '@/hooks/queries'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import { useSignOut } from '@/hooks/useSignOut'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { parseInterface, setInterface, type InterfaceStyle } from '@/lib/interface'
import { isStandalone, needsInstallHint } from '@/lib/standalone'
import { authClient } from '@/lib/auth-client'
import { getStoredTheme, setTheme, type Theme } from '@/lib/theme'
import { appPath } from '@/lib/app-paths'
import { avatarInitial, cn } from '@/lib/utils'

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

// A choice tile: the option's icon over its name. The press comes from Toggle.
const TILE = 'h-auto flex-col gap-2 py-4'

const INTERFACES: { value: InterfaceStyle; label: string; icon: typeof Sun }[] = [
  { value: 'standard', label: 'Standard', icon: LayoutList },
  { value: 'simple', label: 'Simple', icon: List },
]

export function Settings() {
  const user = useSessionUser()
  const { signOut, pending: signingOut } = useSignOut()
  const [theme, setThemeState] = useState<Theme>('system')
  const simple = useSimpleInterface()
  const [origin, setOrigin] = useState('')
  useEffect(() => {
    setThemeState(getStoredTheme())
    setOrigin(window.location.origin)
  }, [])

  return (
    <div>
      <ScreenHeader subtitle="Preferences" title="Settings" />
      <div className="flex flex-col gap-6">
        <Section title="Account">
          {/* Sign out has its own row, so a long name and email have somewhere
              to be read in full. */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-foreground text-lg font-semibold text-background">
                {avatarInitial(user?.name, user?.email)}
              </span>
              <div className="min-w-0 flex-1">
                <p dir="auto" className="font-medium [overflow-wrap:anywhere]">
                  {user?.name}
                </p>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{user?.email}</p>
              </div>
            </div>
            <Button
              variant="outline"
              className={cn('w-full gap-2 md:w-auto md:self-start', signingOut && 'disabled:opacity-100')}
              disabled={signingOut}
              onClick={() => void signOut()}
            >
              {signingOut ? <Spinner /> : <LogOut className="size-4" />}
              {signingOut ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
        </Section>

        <Section title="Appearance">
          <FieldGroup>
            <FieldSet className="gap-3">
              <FieldLegend id="theme-label" variant="label">
                Theme
              </FieldLegend>
              <ToggleGroup
                aria-labelledby="theme-label"
                type="single"
                variant="outline"
                spacing={2}
                value={theme}
                onValueChange={(v) => {
                  // A single group sends '' when its pressed item is pressed again.
                  if (!v) return
                  setTheme(v as Theme)
                  setThemeState(v as Theme)
                }}
                className="grid w-full grid-cols-3"
              >
                {THEMES.map((t) => (
                  <ToggleGroupItem key={t.value} value={t.value} className={TILE}>
                    <t.icon />
                    {t.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </FieldSet>
            <FieldSet className="gap-3">
              <FieldLegend id="interface-label" variant="label">
                Interface
              </FieldLegend>
              <FieldDescription id="interface-description">
                Simple is one list: add a to-do, tick it off. Tap a to-do to change its words. Everything else
                stays in Standard, untouched. This device only.
              </FieldDescription>
              <ToggleGroup
                aria-labelledby="interface-label"
                aria-describedby="interface-description"
                type="single"
                variant="outline"
                spacing={2}
                value={simple ? 'simple' : 'standard'}
                onValueChange={(v) => v && setInterface(parseInterface(v))}
                className="grid w-full grid-cols-2"
              >
                {INTERFACES.map((t) => (
                  <ToggleGroupItem key={t.value} value={t.value} className={TILE}>
                    <t.icon />
                    {t.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </FieldSet>
          </FieldGroup>
        </Section>

        <HomeScreen />

        <Section
          title="Notifications"
          description="Reminders set on tasks, and the Focus timer saying time's up, arrive as notifications, even when Todo is closed."
        >
          <Notifications />
        </Section>

        {!simple && (
          <Section title="Google Calendar" description="Your events on Today, next to your tasks.">
            <GoogleCalendar />
          </Section>
        )}

        {!simple && (
          <Section title="AI & MCP" description="Todo is an MCP server: let an AI assistant read and manage your tasks.">
            <div className="flex flex-col gap-3 text-sm">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">MCP endpoint</p>
                <code className="block truncate rounded-lg bg-muted px-3 py-2 font-mono text-xs">
                  {origin}/api/mcp
                </code>
              </div>
              <p className="text-muted-foreground">
                Connect from the Claude web/desktop connector (OAuth), or sign in the desktop app, the CLI or another
                client with a personal token.
              </p>
              <Button variant="outline" className="self-start" render={<Link to="/settings/tokens" />}>
                <KeyRound />
                Personal tokens
              </Button>
            </div>
          </Section>
        )}

        {!simple && (
          <Section title="MCP servers" description="The assistant can use their tools too.">
            <McpServers />
          </Section>
        )}

        <Section title="About">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">Todo</span>, a calm place for your tasks. Light.
            Simple. Done.
          </p>
        </Section>
      </div>
    </div>
  )
}

// On an iPhone the Home Screen app is a separate install from Safari's tab, with
// its own notifications and its own cache, so this is about the device, not the
// account. Nothing to say in a desktop browser, where there's no Home Screen.
function HomeScreen() {
  const [state, setState] = useState<'install' | 'installed' | null>(null)
  useEffect(() => {
    if (needsInstallHint()) setState('install')
    else if (isStandalone()) setState('installed')
  }, [])
  if (!state) return null
  return (
    <Section title="This device">
      {state === 'installed' ? (
        <p className="text-sm text-muted-foreground">
          Todo is on this Home Screen. It opens straight from the icon, with or without a connection.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            Add Todo to your Home Screen and it opens instantly, works offline and can send reminders.
          </p>
          <InstallSteps />
        </>
      )}
    </Section>
  )
}

// Push is per browser, not per account: the subscription belongs to this
// device, so the copy says "this device" and the switch reads its own state.
function Notifications() {
  const push = usePushNotifications()

  if (!push.supported) {
    return <p className="text-sm text-muted-foreground">This browser can't show notifications.</p>
  }
  if (push.needsInstall) {
    return (
      <p className="text-sm text-muted-foreground">
        On iPhone and iPad, notifications only work once Todo is on the Home Screen: open the share menu and
        choose <span className="font-medium text-foreground">Add to Home Screen</span>.
      </p>
    )
  }
  // As tall as the switch row below (its 36px icon and button), so the cards
  // under this one don't move when the check comes back.
  if (push.loading) {
    return <p className="flex min-h-9 items-center text-sm text-muted-foreground">Checking…</p>
  }
  if (push.unreachable) {
    return <p className="text-sm text-muted-foreground">Couldn't reach the server to check. Try again in a moment.</p>
  }
  if (!push.configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Notifications aren't set up on the server yet: it needs a VAPID key pair (
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">pnpm push:keys</code>, then see
        README → Deploy).
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2">
    <div className="flex items-center gap-3">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-full',
          push.subscribed ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
        )}
      >
        {push.subscribed ? <Bell className="size-4" /> : <BellOff className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{push.subscribed ? 'On for this device' : 'Off for this device'}</p>
        <p className="truncate text-xs text-muted-foreground">
          {push.timezone ? `Reminders fire in ${push.timezone}.` : 'Set a reminder on any task.'}
        </p>
      </div>
      <Button
        variant={push.subscribed ? 'outline' : 'default'}
        disabled={push.busy || push.loading}
        className={cn('gap-2', push.busy && 'disabled:opacity-100')}
        onClick={() => void (push.subscribed ? push.disable() : push.enable())}
      >
        {push.busy && <Spinner />}
        {push.subscribed ? 'Turn off' : 'Turn on'}
      </Button>
    </div>
    {/* Its own line: this is the explanation of what to do next, so it can't be cut off. */}
    {push.error && (
      <p role="alert" className="text-xs text-destructive">
        {push.error}
      </p>
    )}
    </div>
  )
}

// Where Better Auth sends the browser back from Google. `error` is its code
// when the link didn't go through.
const LINK_ERRORS: Record<string, string> = {
  access_denied: 'Google Calendar wasn\'t connected.',
  account_already_linked_to_different_user: 'That Google account is linked to another Todo account.',
}

function GoogleCalendar() {
  const { data: status, isPending, isError, refetch, isRefetching } = useQuery(googleStatusQuery)
  const disconnect = useDisconnectGoogle()
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [landed, setLanded] = useState(false)

  // Back from Google: say how it went once, then take the marker off the URL so
  // a reload doesn't say it again.
  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('google')
    if (!result) return
    if (result === 'connected') setLanded(true)
    else setError(LINK_ERRORS[url.searchParams.get('error') ?? ''] ?? 'Couldn\'t connect Google Calendar. Try again.')
    url.searchParams.delete('google')
    url.searchParams.delete('error')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])

  // The link goes through even when the calendar box on Google's consent screen
  // was left unticked, so success waits for the status to say it can read it.
  useEffect(() => {
    if (!landed || !status) return
    setLanded(false)
    if (!status.connected || status.needsReconnect) setError('Calendar access wasn\'t allowed. Reconnect and tick it.')
    else toast.success('Google Calendar connected')
  }, [landed, status])

  async function connect() {
    setError(null)
    setConnecting(true)
    // Navigates away to Google's consent screen; the spinner stays until it does.
    const res = await authClient
      .linkSocial({
        provider: 'google',
        callbackURL: appPath('/settings?google=connected'),
        errorCallbackURL: appPath('/settings?google=error'),
      })
      .catch(() => ({ error: { message: '' } }))
    if (res.error) {
      setError(res.error.message || 'Couldn\'t reach Google. Try again.')
      setConnecting(false)
    }
  }

  function unlink() {
    setError(null)
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success('Google Calendar disconnected'),
      onError: () => setError('Couldn\'t disconnect. Try again.'),
    })
  }

  // The connect row's height, like Notifications' check.
  if (isPending) return <p className="flex min-h-9 items-center text-sm text-muted-foreground">Checking…</p>
  if (isError || !status) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Couldn't check.</p>
        <Button variant="outline" size="sm" disabled={isRefetching} className="gap-2" onClick={() => void refetch()}>
          {isRefetching && <Spinner />}
          Retry
        </Button>
      </div>
    )
  }
  if (!status.configured) {
    return <p className="text-sm text-muted-foreground">Not set up on this server yet. See README → Google Calendar.</p>
  }

  const on = status.connected && !status.needsReconnect
  const busy = connecting || disconnect.isPending
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-full',
            on ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
          )}
        >
          {on ? <CalendarDays className="size-4" /> : <CalendarOff className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {!status.connected ? 'Not connected' : status.needsReconnect ? 'Needs reconnecting' : 'Connected'}
          </p>
          {status.email && <p className="truncate text-xs text-muted-foreground">{status.email}</p>}
        </div>
        <Button
          variant={on ? 'outline' : 'default'}
          disabled={busy}
          className={cn('gap-2', busy && 'disabled:opacity-100')}
          onClick={() => (on ? unlink() : void connect())}
        >
          {(on ? disconnect.isPending : connecting) && <Spinner />}
          {on ? 'Disconnect' : status.connected ? 'Reconnect' : 'Connect'}
        </Button>
      </div>
      {/* A broken link can be dropped as well as mended. */}
      {status.connected && status.needsReconnect && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          className="gap-2 self-end text-muted-foreground hover:text-foreground"
          onClick={unlink}
        >
          {disconnect.isPending && <Spinner />}
          Disconnect
        </Button>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function Section({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {description && <p className="mb-3 mt-0.5 text-xs text-muted-foreground">{description}</p>}
      <div className={description ? '' : 'mt-3'}>{children}</div>
    </section>
  )
}
