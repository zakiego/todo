# Todo

A calm, mobile-first to-do app that understands what you type. Write "Call mom tomorrow 7pm #family !high" and the date, time, tag and priority fill themselves in. It runs on Cloudflare Workers, works offline once installed, and an AI assistant can read and manage your tasks over MCP.

[Website](https://todo.zakiego.com) · [Docs](https://todo.zakiego.com/docs) · [Changelog](https://todo.zakiego.com/docs/changelog)

![The Todo social card: quick add turning a typed sentence into a task with its date, time, tag and priority](public/og.png)

I built it as my own daily to-do list: one place for tasks, a focus timer and notes, on my phone and my laptop, that Claude can work with too. It runs in production at https://todo.zakiego.com (sign-up is closed there; deploy your own to use it).

## Features

- Quick add reads dates, times, tags, priority and project from what you type, in English or Indonesian, and shows each match as a chip you can undo.
- Today, Upcoming, Calendar, Inbox, All and Completed views, plus projects and sub-projects nested to any depth. Each view groups and sorts the way you set it.
- Tasks carry notes, a due date and time or a whole week, priority, tags, reminders, a checklist, links with page previews, sub-tasks, dependencies and related tasks.
- Start a task to mark it in progress, or cancel it with a reason instead of faking it done.
- Recurring tasks, made by an hourly cron in your timezone.
- Reminders arrive as push notifications, even with the app closed.
- A Focus timer (Pomodoro or stopwatch) with overtime, breaks, history, daily goals and a scratchpad each session takes with it. A separate countdown Timer is the same on every device.
- Notebooks and mindmaps in Markdown, with checkboxes, folding and keyboard shortcuts.
- A built-in assistant that chats about your tasks and changes them through the same tools as the MCP server, asking first under the permission you pick.
- An MCP server for claude.ai (OAuth) and other clients (personal tokens), a REST API for Focus and the Timer, and a changes feed.
- Google Calendar events on Today, read-only.
- Swipe, press and hold, drag to nest, select several, and Undo on every quick edit.
- Installable, with an offline app shell, a light theme and a true-black dark theme, and a Simple interface that shows only a checklist.

## How it works

The app is one TanStack Start project (React 19, TanStack Router, Query and DB) deployed as a Cloudflare Worker, with D1 (SQLite) through Drizzle and Better Auth for accounts. The landing page is at `/` and the app at `/app`.

- Tasks, projects and tags load once into TanStack DB collections on the device. Screens read them with live queries and write optimistically, so a tap shows at once and costs one request. A snapshot in localStorage paints the next visit before the network answers.
- All business logic lives in `src/server/services/`. The app's server functions and the MCP tools call the same code, so the assistant, MCP clients and the UI behave alike.
- A per-minute Cron Trigger sends due reminders and ends countdowns. An hourly one makes the next recurring tasks.
- The service worker precaches the app shell so the installed app opens with no signal, and turns Web Push messages into notifications.
- The assistant sends each turn to an AI gateway (`GATEWAY_URL`) that runs the model's loop and calls the app's tools as client tools, which the Worker runs.

## Quick start

You need Node 24 and pnpm (the version in `package.json` `packageManager`).

```bash
git clone https://github.com/zakiego/todo.git && cd todo
pnpm install
pnpm cf-typegen            # generate worker-configuration.d.ts from wrangler.jsonc
printf 'BETTER_AUTH_SECRET=%s\nBETTER_AUTH_URL=http://localhost:3000\nSIGNUP_ENABLED=true\n' "$(openssl rand -base64 32)" > .dev.vars
pnpm db:migrate:local      # create and migrate the local D1 in .wrangler/
pnpm dev                   # http://localhost:3000
```

Open http://localhost:3000, sign up, and you land in the app at `/app`.

## Configuration

Settings are Worker vars (in `cloudflare.config.ts`, with the same values in `wrangler.jsonc`) and secrets (`wrangler secret put`). Locally, all of them go in `.dev.vars`. Only the first two are required; each feature below stays off until its keys are set, and Settings says so.

| Name | Kind | What it does |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | secret | Signs sessions and seals stored tokens. Rotating it signs everyone out. |
| `BETTER_AUTH_URL` | var | The app's public origin, e.g. `https://todo.example.com`. |
| `SIGNUP_ENABLED` | var | `"true"` lets anyone create an account. Otherwise the login screen only signs in. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK` | secret | Push notifications. `pnpm push:keys` makes a pair. |
| `VAPID_SUBJECT` | var | A `mailto:` or `https:` contact for push services. |
| `GATEWAY_URL` | var | The AI gateway the assistant talks to. |
| `GATEWAY_KEY` | secret | The gateway key. Without it the assistant panel says it isn't set up. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | Google Calendar on Today. The [Google Calendar docs](https://todo.zakiego.com/docs/google-calendar) cover the OAuth client. |

Development only: `CHAT_FAKE_MODEL=1` swaps the assistant for a scripted stand-in, and `GOOGLE_CALENDAR_FAKE=1` (or `worst`) for a made-up calendar day.

Better Auth trusts the `BETTER_AUTH_URL` origin by itself. Any other origin that has to sign in goes in `STATIC_TRUSTED_ORIGINS` in `src/lib/trusted-origins.ts`, spelled out in full, never as a `*` pattern.

## Deployment

```bash
# 1. Create the D1 database and put its id in cloudflare.config.ts (the DB binding)
#    and in wrangler.jsonc (d1_databases[0].database_id)
wrangler d1 create oslo

# 2. Apply the migrations
wrangler d1 migrations apply oslo --remote

# 3. Set BETTER_AUTH_URL and your domain in cloudflare.config.ts (and BETTER_AUTH_URL in
#    wrangler.jsonc), then the secret, then deploy
wrangler secret put BETTER_AUTH_SECRET
pnpm run deploy
```

To deploy on every push to `main`, connect the Worker to your repo with Cloudflare Workers Builds. Set its deploy command to `npx wrangler d1 migrations apply oslo --remote && npx cf deploy --prebuilt --mode production`, so a failing build never migrates production and the migrations land before the new code.

The Worker's settings live in `cloudflare.config.ts`, since the Cloudflare Vite plugin 2 no longer reads `wrangler.jsonc`. `wrangler.jsonc` stays for Wrangler's D1 commands and `pnpm cf-typegen`, so keep the two in step.

Personal tokens for MCP and REST clients, and for the desktop app, come from Settings → Personal tokens (`/app/settings/tokens`), or from the CLI:

```bash
pnpm mcp:token --email you@example.com --remote                       # a full token
pnpm mcp:token --email you@example.com --scope changes:read --remote  # the changes feed only
```

The database keeps only each token's SHA-256 hash, so copy it when it's printed. The [MCP docs](https://todo.zakiego.com/docs/mcp) list every tool.

## Development

| Command | Does |
| --- | --- |
| `pnpm dev` | Vite dev server on port 3000 |
| `pnpm preview` | Build and preview the production Worker. Use it for anything touching SSR or the Worker entry, since `pnpm dev` doesn't catch a crash in the Worker's global scope. |
| `pnpm check` | Typecheck (`tsc --noEmit`) |
| `pnpm test` | Unit and service tests (vitest, with an in-memory SQLite built from the migrations) |
| `pnpm build` / `pnpm run deploy` | Build, or build and `cf deploy --prebuilt` |
| `pnpm cf-typegen` | Regenerate `worker-configuration.d.ts` |
| `pnpm db:generate` | Write a migration after changing `src/db/schema.ts` |
| `pnpm db:migrate:local` / `db:reset:local` | Apply or reset the local D1 |
| `pnpm db:pull` | Copy the production D1 into the local one (read-only on production) and print a login snippet |
| `pnpm db:login` | Mint a local session again |
| `pnpm mcp:token` | Mint, list (`--list`), revoke (`--revoke`) or hash (`--hash-existing`) personal tokens |
| `pnpm push:keys` | Generate a VAPID key pair |
| `bash scripts/check-style.sh` | Check the writing rules |

In development, http://localhost:3000/api/dev-login signs you in with one navigation (it 404s in production builds). `pnpm db:pull` uses your wrangler login; set `WRANGLER_CONFIG_DIR` to use a login kept in another config dir.

`AGENTS.md` has the architecture and the conventions in full.

## Contributing

Bug reports and small fixes are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the conventions, and the [code of conduct](CODE_OF_CONDUCT.md) applies. Report a vulnerability privately, the way [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
