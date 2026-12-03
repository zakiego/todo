# Todo desktop

A native desktop app for Todo, built with [MyGo](https://mygo.run). The UI is drawn in Go (package `ui`), with no webview and no JavaScript. It runs on macOS, Windows and Linux and uses about 40 MB of memory signed out and about 115 MB with a full account loaded.

It draws the web app's desktop layout 1:1: the same tokens (`palette.go` holds `src/styles/app.css`'s oklch values), the same fonts (Inter and JetBrains Mono, in `fonts/`), the same Lucide icons (in `icons/`) and the same type sizes and spacing. Every screen in the web's sidebar is here: Today, Upcoming, Calendar, Notebook, Mindmaps, Inbox, All tasks, Tags, Completed, Focus (with its history, settings, scratchpad and Todo pads, timer faces and sounds), the Timer, projects, Settings and the Simple interface. The task dialog has the web's chips and lists and saves on Save. The assistant panel (⌘J) and Settings → Personal tokens are native too: they use `/api/chat` and the account endpoints under `/api/v1` (`tokens`, `chat/threads`), which take the same personal token.

## How it talks to the server

Every read and write goes through the MCP endpoint (`/api/mcp`) as a JSON-RPC `tools/call`, authenticated with a personal token (`todo_live_…`). Create one in the web app under Settings → Personal tokens (the sign-in screen's "Create a token" opens it), or from the repo root:

```bash
pnpm mcp:token --email you@example.com
```

The server URL and token are saved in the user config directory (`~/Library/Application Support/Todo Desktop/config.json` on macOS), readable only by your user.

The tools it calls are `whoami`, `list_projects`, `list_tags`, `create_tag`, `update_tag`, `rename_tag`, `delete_tag`, `list_tasks`, `get_task`, `create_task`, `update_task`, `bulk_update_tasks`, `complete_task`, `delete_task`, `add_subtask`, `complete_subtask`, `add_task_link`, `delete_task_link`, `add_dependency`, `remove_dependency`, `add_related`, `remove_related`, `get_focus`, `start_focus`, `focus_action`, `delete_focus_session`, `list_focus_sessions`, `get_timer`, `start_timer`, `timer_action`, `list_timer_runs`, `get_scratchpad`, `update_scratchpad`, `get_todo_pad`, `update_todo_pad`, `list_notebooks`, `get_notebook`, `create_notebook`, `update_notebook`, `delete_notebook`, `list_mindmaps`, `get_mindmap`, `create_mindmap`, `update_mindmap` and `delete_mindmap`. Renaming one of them, or changing its input, breaks this app.

## Matching the web's pixels

Three things make text and spacing land where a browser puts them:

- **No font smoothing** (`smoothing_darwin.go`): the web sets `-webkit-font-smoothing: antialiased`, so the app registers `AppleFontSmoothing = 0` for itself at launch (in memory, nothing written), which MyGo's text engine reads.
- **CSS line boxes and baselines** (`baseline.go`): each text element takes the line height Tailwind gives its size, and `cssBaseline` moves it by the pixel Chrome's rounding differs from MyGo's.
- **The page gutter**: the web's `html { scrollbar-gutter: stable }` keeps 15px on the right of every page when macOS shows classic scroll bars, so the app does too (`pageGutter`).

`TODO_LIVE_URL`, `TODO_LIVE_TOKEN` and `TODO_SHOT_DIR` make `go test -run TestLiveShot` draw every screen from a real server, for a pixel diff against the web app's own screenshots.

## Layout

- `client.go`: the MCP client and the `Task`, `Project` and `Tag` types
- `app.go`: state and actions. Writes are optimistic, one request each, and roll back on failure
- `lists.go`: what each list shows and how it groups, ported from `src/lib/task-group.ts`
- `dates.go`: the date rules and labels, ported from `src/lib/date.ts`, `screen-filters.ts` and `task-sort.ts`
- `palette.go`: the web's design tokens, converted from oklch
- `assets.go`, `fonts/`, `icons/`: the embedded fonts and icons
- `view.go`: the sidebar, list screens and rows. `editor.go`: the task dialog and search
- `screens.go`: Completed, Tags, a tag's page, Settings and Calendar. `simple.go`: the Simple interface
- `focus.go`, `focusextras.go`: Focus, the Timer, their histories, settings, pads and faces. `sound.go`: the chimes and soundscapes, synthesized as the web does
- `notes.go`: Notebook and Mindmaps. `mdeditor.go`: the live-preview markdown editor the notebook and pads use
- `extras.go`: data and actions for the screens beyond the task lists
- `chat.go`: the assistant panel. `tokens.go`: Settings → Personal tokens
- `smoothing_darwin.go`, `smoothing_other.go`, `baseline.go`: text rendering and the page gutter, to match the web's pixels
- `main.go`: the window and the menu bar

## Commands

MyGo needs Go 1.27+. `GOTOOLCHAIN=auto` downloads it if your Go is older.

```bash
GOTOOLCHAIN=auto go test ./...          # headless UI tests, no window
GOTOOLCHAIN=auto go tool mygo dev       # run with live reload
GOTOOLCHAIN=auto go tool mygo build     # Todo.app and a .dmg in build/darwin-arm64/
GOTOOLCHAIN=auto go tool mygo build -platform darwin/universal,windows/amd64,linux/amd64
```

`TODO_SHOT_DIR=/tmp/shots go test -run TestShot` writes PNG screenshots of the main screens, to set beside the web app's. With `TODO_LIVE_URL` and `TODO_LIVE_TOKEN` too, `go test -run 'TestLive'` checks the client against a real server and draws Today and Inbox from its data.

To regenerate an icon, take its node from `node_modules/lucide-react/dist/esm/icons/<name>.mjs` at the repo root and write it as a 24×24 stroke SVG. The fonts are the latin `wght` files from `@fontsource-variable`, converted with `uvx --with brotli --from fonttools fonttools ttLib.woff2 decompress`.

MyGo's docs for the pinned version live in the module: `go list -m -f '{{.Dir}}' github.com/egoist/mygo`, then look in `docs/`.
