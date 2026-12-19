# AGENTS.md

Todo is a mobile-first to-do app on TanStack Start and Cloudflare Workers (D1), with Better Auth, Drizzle,
TanStack Query and DB, an MCP server, and a Tailwind v4 + shadcn design system. One account per user, every
row scoped by `user_id`; tasks group into projects or the Inbox. The human-facing tour is `README.md`.
`CLAUDE.md` links here.

## Layout

- `src/routes/`: thin routes (file-based, TanStack Router), including server routes under `api/` and
  OAuth discovery under `[.]well-known/`.
- `src/screens/`: the real UI for each route. `src/components/`: shared UI, with shadcn parts in `ui/`.
- `src/server/`: server functions, `services/` (the shared business logic), `mcp/`, `assistant/`, `api/`.
- `src/lib/`: code shared by client and server, mostly pure and tested. `src/hooks/`: React hooks.
- `src/db/schema.ts` and `drizzle/migrations/`: the D1 schema and its generated migrations.
- `src/worker.ts`: the Worker entry (fetch, legacy redirects, cron). `src/sw.js`: the service worker.
- `apps/desktop/`: the desktop app, native Go UI on MyGo (`apps/desktop/README.md`). It talks to `/api/mcp` with a personal token, so a tool rename there breaks it.
- `apps/site/`: the docs (Next.js + Fumadocs) and the changelog. The landing page at `/` is the app's own
  (`src/screens/Welcome.tsx`).
- `docs/style/`: the shared writing, code, UI and git rules. `scripts/`: dev, token, release and style scripts.

## Rules

- pnpm only. Never npm or yarn.
- Business logic lives in `src/server/services/`, used by both the server functions and the MCP tools. Don't
  duplicate it into a route, screen or hook.
- Every user action costs one server round trip. Never add a refetch after a write (see Data access under
  Architecture).
- An MCP tool change (add, rename, remove, or a schema change in `src/server/mcp/tools.ts`) updates the
  README's tool list in the same change, and any agent skill you keep that documents the tools.
  The in-app assistant (`src/server/assistant/`) gets every MCP tool automatically, so a new tool also needs
  a place there: add it to `READ_ONLY_TOOLS` in `src/server/assistant/tools.ts` if it only reads, to
  `CONFIRM_TOOLS` if it deletes something (the user then confirms it in the panel), to `OUTBOUND_TOOLS` if it
  makes the server fetch a URL the call names (confirmed the same way under the default permission, since the
  model picks the URL), and give it a chip label in `labels.ts`. `labels.test.ts` fails while a tool has no label or a delete isn't in `CONFIRM_TOOLS`.
- `pnpm dev` doesn't catch a crash in the Worker's global scope. For anything touching SSR or the Worker
  entry, check with `pnpm preview` (`vite build --mode preview` + `vite preview`).
- D1 rejects a statement with more than 100 bound parameters. Match a growing id list with `inIds()` and
  split long inserts with `chunks()` (see Database).
- Text fields need a 16px font on touch screens (`text-base pointer-fine:text-sm`; the shadcn `Input` and
  `Textarea` already do this), or iOS Safari zooms the page on focus.
- TypeScript is strict with `noUnusedLocals`, `noUnusedParameters` and `verbatimModuleSyntax`: remove dead
  imports and use `import type` for type-only imports. `@/*` and `#/*` both map to `src/*`.
- Match the surrounding code's comment density, naming and idiom. Keep UI working in light and dark mode
  and down to a 375px viewport.

## Commands

```bash
pnpm install
pnpm cf-typegen            # generate worker-configuration.d.ts (gitignored) from wrangler.jsonc
pnpm db:migrate:local      # create and migrate the local D1 under .wrangler/
pnpm dev                   # http://localhost:3000
pnpm check                 # tsc --noEmit
pnpm test                  # vitest
pnpm preview               # production build + vite preview
pnpm build                 # vite build, including the Worker
bash scripts/check-style.sh
node scripts/release.ts check
```

`.dev.vars` (gitignored) holds `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`. `scripts/setup-worktree.sh` sets up
a new git worktree (copies the local env and `.dev.vars` files from the main checkout, installs, runs
`cf-typegen`), and `scripts/clean-worktree.sh` deletes a finished one's `node_modules` and build output.

Before starting a dev server, check whether one is already on the port and reuse it. Any localhost port is a
trusted origin in development (`src/lib/trusted-origins.ts`).

- **Browser login for local testing:** open `http://localhost:$PORT/api/dev-login` (dev-only
  route; 404s in prod), one navigation and you land on `/app` logged in. The cookie persists per-origin
  across tabs, so log in once per browser profile, not per tab/viewport.

## Versions and changelog

- SemVer. The version lives only in the root `package.json` `"version"`. It is `0.0.0` until the first release, which is `0.1.0`.
- The changelog is `apps/site/content/docs/changelog.mdx` (https://todo.zakiego.com/docs/changelog). Every user-visible PR adds one short line under `## Unreleased` in the same PR, ending with its PR link once the PR is open. `node scripts/release.ts check` fails when the changelog and the version disagree.
- A release is a PR from `release/vX.Y.Z`, opened with `node scripts/release.ts open <bump>`. Merging it is the maintainer's yes, and `node scripts/release.ts tag-merged` tags it after. Other PRs never bump the version. Never bump it by hand.
- `docs/style/git.md` has the full rules.

## Style

- `docs/style/writing.md`: every piece of text. `bash scripts/check-style.sh` checks it.
- `docs/style/code.md`: every code change.
- `docs/style/ui.md`: the public site's shared look.
- `docs/style/git.md`: branches, commits, pull requests, changelog entries and releases.

In this repo:

- Merging to `main` deploys the app through Cloudflare Workers Builds. A release only adds the version, the changelog heading and the tag.

## Skills

Repo workflows live in `.agents/skills/` (`.claude/skills` links there). Use them instead of improvising:

- `todo-changelog`: add an Unreleased entry for a user-visible change.
- `todo-release`: tag the merged release, open the next release PR.
- `todo-pr`: checks and conventions before opening a PR against `main`.

## Architecture

- **pnpm only.** Never npm/yarn.
- **Business logic lives in `src/server/services/{tasks,projects,focus}.ts`**, the shared CRUD/query layer
  used by *both* the server functions (`src/server/{tasks,projects,focus}.ts`) and the MCP tools
  (`src/server/mcp/tools.ts`). One source of truth; don't duplicate it into a route, screen, or hook.
- **Projects nest** (`projects.parent_id`, any depth) and the whole hierarchy is walked in one place:
  `src/lib/project-tree.ts` (`buildProjectTree` + `subtreeIds` / `ancestorsOf` / `rollUpCounts` /
  `visibleRows`), used by the client (`useProjectTree`, sidebar, Browse, pickers, the project page) and the
  services (parent validation, `projectSubtreeIds`). There's no DB FK: the service rejects a missing parent
  and any cycle, a project whose parent is gone renders as top-level, and deleting one moves its
  sub-projects up a level.
- **Sub-tasks nest too** (`tasks.parent_id`, any depth), built into a tree by the same walker
  (`buildTaskTree` in `src/lib/task-tree.ts`). A whole sub-tree shares its top-level task's project, and
  every cascade walks all of it: a project move, `set_parent`, `deleteChildren`, `completeChildren`
  (`subtreeOf` in the tasks service, `carryProject` in the collection). A plain delete still orphans only
  the direct children. Lists indent `MAX_TASK_INDENT` (3) levels; deeper rows line up with the third and
  show a parent breadcrumb.
- **Tags are rows** (`tags`: name, color, `project_id` null = universal), linked by id through
  `task_tags.tag_id` and `recurring_rules.tag_ids`. A project's tags are offered on its sub-projects too,
  but the scope only decides where a tag is offered and listed: nothing is blocked or removed when a task
  moves. The rules live in `src/lib/tags.ts`, shared by server and client: `normTagName`, `tagKey` (ASCII
  case folding only, like SQLite's `lower()`, which the per-scope unique indexes use), `scopeChain`, and
  `resolveTagNames` (a name goes to the tag the row carries, then the nearest scope, then a new universal
  tag). Writes drop unknown tag ids instead of failing. The editor creates new tags on save in one
  `createTags` request, and a task or rule write waits for them with `afterRows()`. Deleting a project
  moves its tags up a level (merging a same-name tag) and returns `tagMoves`/`tagMerges`, which the client
  applies as they are. Every MCP result names its tags next to each `tagIds` (`src/server/mcp/tag-names.ts`,
  skipped for `query`). `task_tags.tag_id` keeps its `''` default: dropping it would rebuild the table.
- **Routes are thin** (`src/routes/`) and wrap **screens** (`src/screens/`). Put real UI in screens. The
  app lives under the `_app` pathless layout (`src/routes/_app.tsx` → `AppShell` + `TaskEditorProvider`);
  `src/routes/__root.tsx` `beforeLoad` gates auth (anything in the app redirects a signed-out visit to
  `/login`). The landing page is the `/welcome` route, `src/screens/Welcome.tsx` with stageshow demos in
  `src/components/landing/`. Public paths: `/welcome`, `/login`, `/signup`, `/api/auth`, `/api/mcp`,
  `/.well-known`.
- **The app lives under `/app` in the address bar, and nowhere else.** Routes, links and
  `location.pathname` keep their short paths (`/`, `/focus`); the router's `rewrite` (`src/router.tsx`)
  maps them with `src/lib/app-paths.ts`: the app's `/` is `/app`, `/focus` is `/app/focus`, the
  `/welcome` route is served at `/`, and sign-in, `/consent`, `/api` and `/.well-known` keep their own URLs. Server
  routes match on the rewritten path too. A URL that leaves the router (a push's `url`, a feed link, Better
  Auth's `callbackURL`) goes through `appPath` / `appUrl`. Old links (`/focus`, `/?task=…`, `/welcome`)
  get a 308 from `src/worker.ts` (`legacyRedirect`). The gate reads a cached session (`sessionQuery`
  in `src/hooks/queries.ts`) so navigations skip the server; anything that signs in or out must update
  that cache (`useSignOut`, `login.tsx`).
- **Data access** goes through `src/hooks/queries.ts`. Tasks, projects and tags are **TanStack DB**
  collections (`src/lib/collections.ts`): reads are reactive `useLiveQuery` hooks (`useTasks` /
  `useProjects`) that screens filter client-side; writes are the collection's optimistic
  `insert`/`update`/`delete`, which sync to the server through the collection's `on*` handlers (calling the
  existing server functions). The mutation hooks keep a `useMutation`-shaped API so call sites are
  unchanged. Collections are **client-only**, the `_app` route is `ssr: false` and preloads them via
  `preloadData()` in its loader; each has an explicit `id` (Workers forbid `crypto.randomUUID()` in
  module-eval scope). The checklist, links and task detail stay on plain TanStack Query (`taskDetailQuery`).
  Keep new task/project/tag mutations on the collection; put shared client sort order in
  `src/lib/task-sort.ts`. `TaskRow` is memoized, and each read is one shared live query with one derived list
  (`shared` and `deriveTasks` in `queries.ts`), so a write renders the row it changed: keep a row's props
  stable. **Every user action costs one server round trip**, so never add a refetch after a
  write:
  1. Collection handlers write the server's response back (`utils.writeUpsert` / `writeDelete`) and return
     `{ refetch: false }`. A server-side cascade onto other rows (a deleted project's tasks going to the
     Inbox and its tags moving up, a top-level task's move carrying its whole sub-tree, a deleted tag coming
     off every task) is mirrored with `patchSynced`.
  2. Cross-row fields (`childTotal`/`childDone`, `blocks`, `blocked`, a sub-task's `projectId`, the project
     badge counts) are derived on read (`deriveRelations` in `src/lib/task-relations.ts`,
     `useOpenTaskCounts`), so a write never has to fix them up on other rows. `related` is the exception: a
     link is two-way and both rows carry it, so relating is one optimistic action that patches both rows and
     one request (`sendRelated`), queued behind both rows' earlier writes (`inOrder([a, b])`), whose two rows
     are written back. It never goes through `onUpdate`.
  3. Plain-Query writes (checklist, links) put the response into the cache with `setQueryData` and copy the
     row's counts onto the task collection. They don't invalidate and refetch.
  4. Changes from other writers (MCP, the hourly cron) arrive through the background refetch on window
     focus or reconnect, not as a side effect of a local write. The assistant is the one writer in the
     same tab: the panel refetches the lists (`refetchLists`) as each of its changes lands.
  5. **Offline writes.** Mutations run with `networkMode: 'always'` (`src/router.tsx`) so the optimistic
     collection update still applies with no signal, and every server call goes through `sendWhenOnline()`
     (`src/lib/collections.ts`), which waits for the connection and retries a dropped one with a backoff.
     A server-side error still throws at once, rolls the transaction back and raises the failure toast
     (`src/lib/errors.ts`: only a failed connection blames the connection or offers Retry).
     **The wait is in memory:** killing the app before a held write goes through loses it. A durable
     outbox (`@tanstack/offline-transactions`) would fix that and is a separate change.
- **Loading.** `preloadData()` seeds the collections from a localStorage snapshot (`todo:cache`) before
  they sync, so repeat visits paint instantly and refetch in the background. The snapshot is versioned by
  a hash of `src/lib/types.ts` (`__TYPES_HASH__`, from `vite.config.ts`) plus the user id, and sign-out
  clears it. The `_app` pending UI (`<AppShell loading>` + `ScreenSkeleton`) is also the server render, so
  nothing in it may read a collection; data-bound chrome gets a placeholder (see `ProjectsNavSkeleton`).
- **Server functions** authenticate with `requireUserId()` (`src/server/session.ts`) and delegate to the
  services. Validate inputs with the services' Zod schemas.
- **Design tokens** live in `src/styles/app.css` (shadcn convention: `:root` / `.dark`, oklch,
  `@theme inline`). Dark mode is the `.dark` class, applied before paint by the init script in
  `__root.tsx`. Use semantic tokens (`bg-background`, `text-muted-foreground`, `bg-brand`), not raw
  colors or manual `dark:` overrides. shadcn-styled components are in `src/components/ui/` (base = ui-sdk, `@ui-sdk/react`; change a part's element with `render`, not `asChild`).
- **Dates** are the user's local calendar strings ("YYYY-MM-DD" / "HH:MM"); helpers in `src/lib/date.ts`.
  A date outside this year shows its year, and a list's Overdue and Later rows always show their date.
  Compute "today" client-side: `useToday()` (`src/hooks/useToday.ts`) when rendering, so a page left open
  past midnight moves on, and `todayISO()` in an event handler or a mutation. The server accepts explicit
  date strings. Turning one into a
  real instant (reminders) needs the account timezone, that's `src/lib/reminders.ts`, server-side only.
  A task carries either a `dueDate` (+ optional `dueTime`) or a `dueWeek` (that week's Monday, weeks
  running Monday to Sunday), never both: the services layer enforces it, `useUpdateTask` mirrors it
  optimistically, and `bucketFor` never files a week-level task under the Today bucket. Clearing a date
  clears its `dueTime` too, unless the same write sets one (`scheduleFields`, mirrored by `applyFields` and
  the task collection's `onUpdate`); a time with no date is allowed, since quick add makes one. The Today
  screen still lists the current week's (`onToday` in `src/lib/screen-filters.ts`, a This week section),
  but only `dueByToday` counts as due: the app badge and "All done for today". One whose week has ended is
  overdue.
- **Phone vs desktop.** Anything that would be a dropdown or a submenu is a **bottom sheet** on a phone
  (`src/components/BottomSheet.tsx`, chosen with `useIsDesktop()`): the row's action sheet, the View menu,
  the date picker, the editor's pickers. Long-press is ours (`useLongPress`, 450ms).
  `ActionMenu` (a button's menu) and `PressMenu` (a thing's right-click or long-press menu) in
  `src/components/ActionMenu.tsx` give both branches from one list of actions. A rotated phone stays a
  phone: `md:` is redefined in `app.css` to mean wide and at least 500px tall, and `DESKTOP_QUERY` asks the
  same from JS. So a field's size and a row's touch target go by `pointer-fine:`, not by a width.
  Rows also swipe (`SwipeRow`). Keep both branches when you touch one.
- **The Simple interface** (Settings → Appearance → Interface) is one screen: a field to add a to-do over
  every open to-do as a plain checkbox and title (`src/screens/SimpleList.tsx`, the `/` route's component
  while it's on). The `_app` route's `beforeLoad` sends anything but `/` and `/settings` home
  (`simpleAllows`), there's no sidebar, tab bar, search, assistant, Focus or Timer chrome, the task form is
  the title and notes, and a row's menus and swipes keep open, complete and delete. A task's other fields are
  left as they are for Standard. It's per device, like the theme: the `todo.ui` cookie, which the `__root`
  init script reads to put `.ui-simple` on `<html>` before first paint (`src/lib/interface.ts`). Chrome the
  server renders hides with the `simple:` variant from `app.css`; client-only pieces read
  `useSimpleInterface()`.
- **Small UI state that several screens share** lives in a tiny external store read with
  `useSyncExternalStore`, not context: just-completed ids (`lib/recently-completed.ts`), tasks hidden
  behind an Undo toast (`lib/pending-deletes.ts`), repeats being stopped behind one
  (`lib/pending-rule-deletes.ts`), the multi-select set (`lib/selection.ts`), the collapsing screen
  title (`lib/screen-title.ts`).
- **Undo, not confirm.** Quick edits go through `useTaskActions`, which raises a toast whose Undo restores
  the previous fields; a delete hides the row and only reaches the server when its toast closes. Failed
  writes raise a toast from the `MutationCache` in `router.tsx`, with Retry if the connection failed, opt a call site out with
  `meta.inlineError` when it shows the error itself.
- **The task editor keeps drafts.** Every change to its form is saved to localStorage
  (`src/lib/task-drafts.ts`, per account, cleared on sign-out) and restored when that editor opens again,
  including after a reload. A new field on the form belongs in `TaskFormValues` (with a validator), or
  it won't come back with the rest.
- **The Focus timer** (`/focus`, history at `/focus/history`) is the `focus_sessions` table and a third
  collection, `focusCollection`: the last 60 days plus the live session, loaded beside the other two
  without holding the app up (`preloadFocus` in the screens' loaders waits for it). The timer math is one
  pure reducer, `src/lib/focus.ts` (`applyCommand`), which the client runs optimistically and the service
  runs for real, so a tap settles the same way on both: pause, resume, end and a break's +5 min (`extend`)
  carry the tap's own time, an ended session ignores every command, and an overdue break ends at its end
  with its full length, whoever notices. **A focus countdown never ends by itself**: past its end it runs on as overtime ("+04:12") until
  you stop it or start a break or another session, and the stop counts the overtime too. One session is
  live per user (a partial unique index). A start is one optimistic action
  and one batch: it ends the old live session with its time so far, clears the break rows and starts an
  open tasks (`startTaskIfOpen`, built on `statusPatch`). Breaks are rows only so the cron can say "Break's
  over"; anything that lists or counts reads `kind = 'focus'`. `FocusRunner` (in `_app.tsx`) acts on a
  countdown's end on time (it ends a break, and rings "Time's up" for focus), but only on a page that's on
  screen, leaving a hidden one to the cron. Timer prefs
  (`lib/focus-prefs.ts`) are per device, like the view prefs, and the Focus screens have no sidebar on
  desktop. One of them is how the time is drawn (`timerFace`: ring, ticks, bar or digits), which
  `FocusRing` reads itself, so Focus and the Timer both follow it. One of them is how the time is drawn (`timerFace`: ring, ticks, bar or digits), which
  `FocusRing` reads itself, so Focus and the Timer both follow it. The scratchpad behind the Focus header's notepad button (`FocusScratchpad`) is one note per
  account (`scratchpads` table): `lib/scratchpad.ts` keeps it in localStorage on every
  keystroke and sends it after a pause, a blur or the pad closing, and pulls the server's copy when
  `/focus` opens or regains focus. An edit still to send beats the server's copy (the last save wins),
  and saves and pulls run one at a time so a pull never lands older than a save. **A focus session takes
  the pad with it when it ends** (a stop, or the start of another focus session): the text goes
  into its notes (`addScratchpadNotes`, below any already there) and the pad starts empty, which is how
  History shows each session's notes. A break never takes it, not even the start of one that ends a focus
  session, so the pad stays up through the break and its lines go with the next focus session that
  ends. It rides on the tap's one request: `handOffPads` empties the pad at once and
  sends the pad's unsaved edit as `scratchpad` (left out, the server takes its saved copy), and that
  request takes its turn among the pad's saves and pulls, so the server sees them in order. The server
  writes the notes and empties the pad in one batch, and only if the session write lands. A saved copy
  that changed after it was read stays for the next session. **Its Todo tab is a second pad**
  (`todo_pads` table, same store shape: `scratchpad` and `todoPad` in `lib/scratchpad.ts`), for the next
  session: a stop leaves it alone, and **a focus session's start brings it over onto the scratchpad**
  (`addTodoPad`, below whatever's left there, after the session it ends has taken the pad) and empties it.
  Both ride the start's one request (`handOffPads({ takes, starts })`, which holds both pads' saves and
  pulls): the Todo pad's unsaved edit goes as `todoPad` and the server saves it first, then
  `bringTodoPad` moves it in the same batch, each write guarded on the other pad still holding what was
  read, so another device's save leaves both as they are, and so does a list that won't fit. The start
  answers with both pads (`pads`), which the device settles on. A break moves neither. The tab is per
  device (`padTab` in the focus prefs) and a focus start switches it back to the scratchpad. MCP reads
  and writes both pads (`get_scratchpad`, `update_scratchpad`, `get_todo_pad`, `update_todo_pad`), and the
  assistant panel pulls them after a change.
  On desktop it docks
  down the right side and stays open until closed (`scratchpadOpen` in the focus prefs); while it's
  open it sets `--scratchpad-w` on `<html>`, which AppShell reads to centre the timer beside it. A
  phone gets a bottom sheet. Each pad is `MarkdownEditor` (CodeMirror 6): it holds the markdown exactly
  as typed and draws it as it reads. A list marker becomes a bullet, a number or a round checkbox you
  tick in place (the TaskCheckbox look: `[ ]` open, `[x]` done, `[/]` in progress as a gold ring and
  dot, with a light lapping the ring like a task row's live border, every box on the pad in step and
  still under Reduce Motion, and `[-]` cancelled as a muted fill with an ✕), a sub-item gets a ↳ curving in from under its parent's marker, a heading
  shows in size with its `#`s hidden off the line being edited, and `**bold**`, `_italic_`,
  `` `code` `` and `~~strike~~` show as such. Each line's
  look is worked out by `lib/markdown-preview.ts`; the edits are pure functions in
  `lib/markdown-edit.ts`: Tab and Shift+Tab move lines a level (a real tab), Enter carries a `-`,
  `1.` or `- [ ]` list on and numbers it again (a nested list from 1), an empty item steps out,
  Backspace takes a marker off, `[] ` makes a checkbox (`[/] ` one in progress, `[-] ` a cancelled one), Cmd+Enter makes or
  ticks a task, Cmd+Shift+Enter marks it in progress, Cmd+Alt+Enter cancels it, and Cmd+B/I/E and Cmd+Shift+X format. A right-click opens all of that as a menu; Shift+right-click and
  a phone's long press keep the browser's own. Tapping a checkbox doesn't focus the editor, so a
  phone's keyboard stays down. Escape, then Tab, moves focus on (CodeMirror's tab focus mode).
  A heading, a numberTicks label ("Acme:") or a list item with sub-items folds: a chevron shows on
  hover (on a touch screen, on the caret's line), Cmd+Alt+[ and ] fold and unfold the caret's line,
  and a folded line ends in a "…" that opens it. What folds is `lib/markdown-fold.ts`; the folds
  themselves are a `StateField` in `MarkdownEditor` that never touches the text. With a `foldKey` (each
  notebook, each Focus pad) which lines are folded is kept per device (`lib/fold-memory.ts`: a line's
  number and a hash of its text, found again by hash if the text moved) and put back whenever the text
  loads, so a reload keeps them; sign-out clears it. A delete from the caret that would take a whole folded section opens it instead.
- **The Notebook** (`/notebook`, each one at `/notebook/$notebookId`) is as many notebooks as you like, each a
  title and one page of markdown (`notebooks` table, `src/server/services/notebook.ts`). The list is plain
  Query (`notebooksQuery`), patched from each write's answer; each page is a pad (`notebookPad(id)` in
  `src/lib/notebook.ts`, the same store as the Focus pads), and a notebook's other writes go out in order
  ahead of its page saves (`inNotebookOrder`). The header turns pages left and right in the order they
  were made, and its subtitle opens the list; Full screen, New and Delete are in its menu. A save for a
  notebook deleted elsewhere brings it back untitled rather than lose the text. It's only notes: nothing
  in it makes a task.
- **Mindmaps** (`/mindmap`, each one at `/mindmap/$mindmapId`) work like notebooks: as many as you like, each
  a title (the idea in the centre) and a JSON tree of ideas (`mindmaps.nodes`, `src/lib/mindmap-tree.ts`, which
  also has the pure edits and the outline format MCP reads and writes). The list is plain Query
  (`mindmapsQuery`); each map's whole document (`serializeDoc`, one canonical string) is a pad (`mindmapPad(id)`
  in `src/lib/mindmap.ts`), saved whole by `useMindmapDoc` after a pause, last save wins. The canvas
  (`src/components/mindmap/MindmapCanvas.tsx`) measures each idea, lays the map out both sides of the title
  (`src/lib/mindmap-layout.ts`, pure and tested), and pans and zooms by hand (`usePanZoom`: drag, pinch, wheel,
  ⌘-wheel). Keys follow mindmap apps: Tab adds a subtopic, Enter a topic, F2 or Space or just typing edits,
  Delete removes (a branch behind an Undo toast), arrows move the way the map is drawn, Alt+Up/Down reorder,
  ⌘/ folds, ⌘Z undoes; Escape, then Tab, leaves the canvas. A phone gets the same through the bar under a
  picked idea, and tapping a picked idea edits it. The map page takes the full width on desktop
  (`isWideScreen` in `lib/nav.ts`). Like the Notebook, it's only notes: nothing on a map makes a task.
- **The Timer** (`/timer`) is a plain countdown, separate from Focus: it runs beside a focus session, stays
  out of the stats, and stops at zero. One per account, the same on every device: the server keeps it in
  `timers` (the whole `TimerState` as JSON), and each device runs its own copy (`lib/timer.ts`, pure math plus
  a localStorage store), so it works offline. Every tap is sent with the timer it was made on (`base`), and the
  server turns down one made on an out-of-date copy (`sameTimer`, which counts a timer running past its end as
  gone off); its answer is the timer as it stands, which the device takes once nothing newer of its own is still
  to send. A start goes over whatever's there. `TimerRunner` pulls the account's timer on opening, on focus and
  on reconnect, like the task lists. Its header has the same `FocusScratchpad` as
  Focus: the same two pads, handed on the same way unless a focus session or break is live, which owns them. Done
  or Again saves the run as a `kind = 'timer'` row and takes the scratchpad into its notes (a live session keeps the
  pad, and the run is saved with no notes; only a run put away at once on an empty pad leaves no row). The Timer's
  own history (`/timer/history`) lists every run; Focus's lists only the ones with notes, and no focus stat counts
  them. A start brings the Todo pad over, and Cancel and +1 min leave both (`handTimerPads` in the focus
  service, carrying the timer's own change in the same request). A running or paused timer has both: Done finishes
  it early like a focus session's Stop (taking the pad, and saving how long it ran as `ran`), and Cancel drops it
  with no record. A tap goes through `lib/timer-actions.ts`.
  The write that changes the timer also sets its push (`timerWrites`): a running timer keeps its end in
  `timer_alerts`, which a pause, a cancel or a page that rang for it deletes, and the per-minute cron otherwise
  takes and pushes
  (`src/server/services/timers.ts`). `TimerRunner` (in `_app.tsx`) rings on time, in a hidden tab too while its
  audio is running (which also keeps the push). The alarm repeats until a tap or a key, for 30 seconds at most:
  nothing stops it in its first 1.5 seconds, and typing in a field never does.
- **Sounds** are all made with Web Audio, no files: the end sounds in `lib/chime.ts`, and what plays under a
  running focus session or Timer in `lib/soundscapes.ts` (pure samples, tested) and `lib/running-sound.ts`
  (one looping buffer, so a hidden tab's throttled timers can't make the ticking limp). `SoundRunner` (in
  `_app.tsx`) starts and stops it. `sound` in the focus prefs silences all of it, and `SoundToggle` is the
  one-tap way to flip it. iOS needs a tap before audio plays, so anything that starts a countdown calls
  `unlockAudio()`, and while a sound should be playing the next tap brings it back after a reload.
- **The assistant** is a chat with Claude through the AI gateway at
  `GATEWAY_URL` (client in `src/server/assistant/gateway.ts`). The gateway runs
  the model's whole loop: one `POST /v1/chat` is one turn, and the app's tools go along as client tools
  (`assistantTools()`, the MCP tools with Zod's input-side schemas and no `default`s, which the gateway
  would otherwise refuse to see left out). When the model calls one, the Worker runs it (`runTool` in
  `src/server/mcp/server.ts`, shared with the MCP endpoint) and POSTs the result to `/v1/tool-result`
  while the stream stays open. `POST /api/chat` (`src/routes/api/chat.ts`) runs one turn (`runTurn` in
  `src/server/assistant/agent.ts`) and streams it back as server-sent events (`ChatEvent` in
  `src/lib/chat.ts`). **The conversation is stored as Anthropic-style blocks in order** (`chat_threads` /
  `chat_messages`: text, `tool_use`, `tool_result`) and only ever appended to, or its last reply dropped
  to write it again. Each request sends it as UI messages (`toGatewayMessages`): one user message per
  turn the user started, one assistant message per reply, with the thread id as the chat id, so a
  conversation that only grew by a turn lets the gateway resume its session (anything else starts one
  from a transcript). So the system prompt never changes mid-conversation; the date, what's on screen and
  the project list are stored as a `role: "system"` note after each user message and reach the model at
  the end of it, in `<context>` (`src/server/assistant/prompt.ts`). On a notebook, "on screen" names it
  with its id, and text selected there goes along with the next message (the editor's right-click "Ask
  assistant", or ⌘J with a selection): a quote chip over the composer, `quote` on the request, kept in the
  user message's meta and written into its note, so "tidy this" means that text. `update_notebook`'s
  `edits` (exact find and replace) let it change just that part. Each message is stored as it lands,
  so a dropped connection loses nothing written so far; tool calls are stored as running before they run,
  so a result that never got stored still counts as a change. **The model, effort and permission** are
  picked under the message box on desktop and under the chat's title on a phone (`ChatSettings.tsx`), kept per device (`lib/chat-prefs.ts`, default Opus 5.5
  at low effort with full access) and sent with every request; the lists and `parseChatSettings`
  live in `lib/chat.ts`. The permission decides each write (`callPolicy` in `tools.ts`): `read` turns it
  down, `ask` waits on every change, `deletes` waits on `CONFIRM_TOOLS` and `OUTBOUND_TOOLS` (a link the server would fetch), `auto` runs everything, and the
  `<context>` note tells the model which. A call that waits doesn't run when the model makes it: it's
  stored waiting, the model is told so, and the turn ends with the question in the panel. The next request
  runs it on a yes (or tells the model no), and a new message instead counts as no. A reply that changed data can't be regenerated (it would add the same task twice). **One turn
  per thread:** `runTurn` holds a lease on the thread (`claimTurn` / `keepTurn`) and checks in every
  second, which is also how it hears a Stop (a `DELETE /api/chat`, since a closed connection doesn't
  always reach the Worker); stopping aborts the gateway request, which stops the turn there. **Retry
  resends the failed request with the same `requestId`:** a user message stored the first time isn't
  stored again, the turn carries on from where it broke off. A conversation idle for two hours isn't
  reopened by itself. The chat tables are blocked from the `query` tool. The panel's state lives in a
  store (`src/lib/chat-store.ts`), so a reply keeps streaming with the panel closed. On desktop it docks
  on the right (⌘J, or Assistant in the sidebar) and sets `--chat-w`, which the page makes room for from
  `lg`; its left edge drags wider or narrower (double-click resets), kept per device in `lib/chat-width.ts`; a phone gets a sheet from the top bar. `ChatPanel` and the Markdown renderer load lazily. It
  needs the `GATEWAY_KEY` secret (a key for the gateway's `todo` project; `GATEWAY_URL` is a var in
  `cloudflare.config.ts`); without it the panel says it isn't set up. In development, `CHAT_FAKE_MODEL=1` in
  `.dev.vars` swaps in a scripted stand-in (`src/server/assistant/fake-model.ts`, dropped from production
  builds).
  **Other MCP servers** (Settings → MCP servers, `src/components/McpServers.tsx`) give the assistant more
  tools: a remote server's URL and optional bearer token go in `mcp_servers`, the token sealed with
  `BETTER_AUTH_SECRET` (`src/server/secret-box.ts`). `src/server/mcp-client.ts` is a small Streamable HTTP
  client (initialize, then `tools/list` or `tools/call`, JSON or event-stream answers). The tool list is
  fetched on add or refresh and kept on the row, so a turn reads it from D1 (`externalTools` in
  `src/server/services/mcp-servers.ts`, passed to `runTurn` as `externalTools`). Each goes to the model as
  `<slug>__<tool>` (Todo's own names never hold `__`; `isExternalTool`), and `callPolicy` treats it like an
  outbound tool. `mcp_servers` is blocked from the `query` tool.

## Database

Schema is `src/db/schema.ts` (Better Auth tables + `projects`/`tasks`/`tags`/`task_tags`/`subtasks`/
`mcp_tokens` + OAuth-provider tables). After a change: `pnpm db:generate` → `pnpm db:reset:local` (optional)
→ `pnpm db:migrate:local`. Don't hand-edit generated migrations in `drizzle/`. Local D1 lives in the
gitignored `.wrangler/`, so each workspace is isolated.

D1 rejects any statement with more than 100 bound parameters ("too many SQL variables"), and a user's task
list passes that fast. In the services, match a growing id list with `inIds()` (one JSON parameter) rather
than `inArray`, and split long multi-row inserts with `chunks()`. Multi-statement writes go out as one
`runBatch()` (`src/db/batch.ts`); independent reads go out together with `Promise.all`.

**Clone prod → local:** `pnpm db:pull` (`scripts/pull-prod.mjs`) exports the remote D1 and rebuilds the
local one from the dump via `better-sqlite3` (FKs off, `wrangler d1 execute --file` enforces FKs
per-statement and chokes on the dump's deferred-FK ordering), then mints a no-password login snippet
(`scripts/dev-login.mjs`, also `pnpm db:login`). Remote reads use a separate wrangler config dir
(`WRANGLER_PERSONAL_CONFIG`, see the script).

## Reminders, push and the service worker

`src/sw.js` is hand-written: it precaches the bundle on install and serves the app shell from Cache
Storage, so launching from the Home Screen icon paints with no network, and it turns a Web Push message
into a notification. It isn't copied from `public/`, it's generated: the `todo-sw` plugin in
`vite.config.ts` fills in a build id (a hash of the build's asset list) plus the precache list (every
JS/CSS chunk and the latin subset of each font) and emits `sw.js` into the client build. One cache per build,
named `todo-<id>`, and activate deletes the rest. It only registers in a production build, so test it
with `pnpm preview`, not `pnpm dev`.

Delivery is the per-minute Cron Trigger in `cloudflare.config.ts` (the hourly one still materializes recurring
tasks; `src/worker.ts` dispatches on `event.cron`). `src/server/services/reminders.ts` resolves each
task's reminders in the account timezone, sends what came due in the last ten minutes, and records every
send so nothing goes twice. The same minute takes the countdowns whose end has passed
(`sweepDueSessions` in `src/server/services/focus.ts`: an `UPDATE … RETURNING` per kind, so each is taken
once): it closes a break, but only clears a focus countdown's `ends_at`, which keeps running as overtime.
Then it pushes "Time's up" or "Break's over" for the ones it just took, if their time came up in the last
ten minutes, tagged per session and with a ten-minute TTL. A page on screen that rang for a focus end
clears `ends_at` first (`acknowledgeTimeUp`), so that push doesn't repeat the chime. The two sweeps run
side by side (`Promise.allSettled`), and both send through `src/server/services/push.ts`. Push needs
`VAPID_PUBLIC_KEY` + `VAPID_SUBJECT` (vars) and `VAPID_PRIVATE_JWK` (secret); without them the app runs,
breaks still close on time, and Settings says notifications aren't set up. `pnpm push:keys`
generates a pair.

## MCP

Endpoint `/api/mcp` (stateless JSON-RPC 2.0). Two auth paths, both single-user: OAuth (claude.ai
connector, `@better-auth/mcp`, set up in `src/lib/mcp-oauth.ts`) and personal bearer tokens (`todo_live_…` in `mcp_tokens`,
made in Settings → Personal tokens (`src/screens/Tokens.tsx`, `src/server/services/tokens.ts`) or minted by
`pnpm mcp:token`, the same rows either way; `mcp_tokens.token` stores the token's SHA-256 hex, `hashToken` in
`src/server/mcp/tokens.ts`, never the token). Tools delegate to the services layer.
**OAuth:** clients register themselves (`/api/auth/oauth2/register`), and the first authorize for a client
asks on `/consent` (`src/screens/Consent.tsx`); the stored consent lets later ones through. Access tokens
are JWTs bound to `<origin>/api/mcp` and signed with the `jwks` keys, and `requireMcpAuth` checks them in
`src/routes/api/mcp.ts` (the user is `sub`). The issuer is the bare origin, so discovery is at the root:
`src/routes/[.]well-known/$.ts` hands every `/.well-known/*` request to Better Auth, which serves the
authorization-server and protected-resource documents. `/login` and `/consent` send the signed authorize
query back with the sign-in or the answer, read before the router rewrites the address bar
(`src/lib/oauth-query.ts`). The OAuth tables and `jwks` are blocked from the `query` tool.
It speaks two protocol eras on the same endpoint: legacy clients open with `initialize` (spec 2025-11-25
and earlier), and spec 2026-07-28 clients send the version in every request's `_meta` and call
`server/discover` instead. `src/server/mcp/protocol.ts` tells them apart and checks the mirrored
`MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` headers. Both get the same tools and the same output.

## Google Calendar

Read-only: the day's events on Today (`src/components/TodayEvents.tsx`) and a connect card in Settings.
Connecting is Better Auth's `linkSocial` with the Google provider (`src/lib/auth.ts`, only when
`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` are set): it adds a `providerId = 'google'` row to `account`,
tokens encrypted (`encryptOAuthTokens`), and a `before` hook shuts `/sign-in/social` so Google never
signs anyone in. The server functions (`src/server/google-calendar.ts`) get a fresh token from
`auth.api.getAccessToken` (it refreshes) and hand it to the service
(`src/server/services/google-calendar.ts`, `db` and `fetch` passed in, tested with a stubbed fetch).
The client asks for its own local day and the next as instants (`fetchRange`) and filters with `eventsOnDay`;
the last answer is kept in localStorage per account (`todo:gcal`, cleared on sign-out) for the first paint,
which is why it covers tomorrow too. A reconnect with another Google account adds a second row; the newest
(`updatedAt`) is the one used, and Disconnect deletes them all. A failed refresh or
a missing scope reads as `reconnect`, never as an error toast. `GOOGLE_CALENDAR_FAKE=1` (or `worst`) in
`.dev.vars` stands in for Google in development.

## Changes feed (REST)

`GET /api/v1/changes` (`src/routes/api/v1/changes.ts` → `src/server/api/changes.ts` →
`src/server/services/changes.ts`) is a read-only feed for Recall: tasks, projects and deletes in one
stream ordered by `(updated_at, id)`, paged by an opaque cursor. Items are Recall's generic `event`
items (`listFeed` maps each record with `toFeedItem`), so Recall needs no Todo code; README → REST has
the shapes. It takes a personal token of either
scope (`mcp_tokens.scope`: `full`, or `changes:read`, which MCP turns away). Two rules keep it honest:
**any write to a field it shows must bump `updated_at`** (tasks, and `projects.updated_at`, which a
reorder leaves alone), including cascades like a tag rename, a project rename or a project delete;
and **every hard delete of a task or project writes a tombstone** (`tombstoneStatement` in
`src/server/services/tombstones.ts`) in the same batch, before the delete.

## Focus, Timer and pads from outside the app (MCP and REST)

Agents drive the Focus timer and the countdown Timer through MCP tools (`get_focus`, `start_focus`,
`focus_action`, `get_timer`, `start_timer`, `timer_action`, `list_timer_runs`, plus the session edit,
delete and pad tools), and the same tools are REST endpoints under `/api/v1/*` (`src/routes/api/v1/$.ts`
→ `src/server/api/v1.ts`, a table of `{ method, path, tool }` run through `runTool`, `full` tokens only).
Add an endpoint there rather than a second handler, so the two never drift. What isn't a tool (personal tokens, the
assistant's conversations) is `src/server/api/account.ts`, behind the same token check, and `/api/chat`
takes a full token as well as the session, which is how the desktop app reaches the assistant. An agent has no device: its
taps happen at the server's "now" and the pads go as saved. They go through the same writes a tap uses
(`startFocusSession` / `runFocusCommand` for Focus, `putTimer` / `handTimerPads` for the Timer, wrapped in
`startFocusNow` / `runFocusAction` in the focus service and `src/server/services/timer-control.ts`), so the
pads, the push and the history come out the same. A server-side timer running past its end reads as gone
off (`settled`). Devices pick the change up on their next pull; the assistant panel refetches the focus
collection and pulls the Timer and both pads after each change.

## Build and deploy

`pnpm build` (Vite to `.cloudflare/output/`, the Worker and its assets in the Build Output format). The
Worker's settings live in `cloudflare.config.ts`, since the Cloudflare Vite plugin 2 no longer reads
`wrangler.jsonc`. `wrangler.jsonc` stays for Wrangler's D1 commands (`db:*`, the dev scripts) and `wrangler
types` (`pnpm cf-typegen`), so a change to a var, a binding or the D1 database goes in both files. Never run
`wrangler deploy`.

Merging to `main` deploys through Cloudflare Workers Builds: the build command ends with `pnpm build`, and
the deploy command is `CI=true npx wrangler d1 migrations apply oslo --remote && npx cf deploy --prebuilt
--mode production`, so the remote migrations land before the new code. `pnpm run deploy` (`pnpm build` +
`cf deploy --prebuilt --mode production`) deploys by hand. `--mode production` refuses a build that `pnpm
preview` left behind.

In `pnpm dev` and `pnpm preview`, every key in `.dev.vars` reaches the Worker as a secret and wins over the
vars in `cloudflare.config.ts` (see the comment there). A production build ignores `.dev.vars`. The local D1
stays under `.wrangler/state` (`persistState` in `vite.config.ts`), where Wrangler's `--local` commands find it.

First deploy: create the D1 database (`wrangler d1 create oslo`), put its id in `cloudflare.config.ts` and
`wrangler.jsonc`, run `wrangler d1 migrations apply oslo --remote`, set `BETTER_AUTH_URL` (var) and
`BETTER_AUTH_SECRET` (`wrangler secret put`, the deploy fails without it), then deploy. See README,
Deployment. The assistant needs `wrangler secret put GATEWAY_KEY` as well.
Sign-up is shut until the `SIGNUP_ENABLED` var in `cloudflare.config.ts` is `"true"` (`src/server/signup.ts`): Better
Auth refuses new accounts and the login screen only signs in. `SIGNUP_ENABLED=true` in `.dev.vars` opens it locally.
