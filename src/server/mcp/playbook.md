# Todo playbook

Read this once per conversation before your first write. It's served by the app itself, so it always matches the deployed tools. Tool names here are bare: through a gateway they may carry a prefix (like `todo-app__agenda`).

## Hard rules

1. Every write changes the user's real to-do list right away. Reads are free. Unless the user asked for that exact change, say what you'll change and wait for a yes. Deletes always need a yes.
2. Never invent an id. Project ids look like `proj_…`, task ids like `task_…`. Resolve a name with `list_projects`, `list_tasks` or `search_tasks` first. If several match, show them and ask.
3. Inputs are strict. Unknown keys are rejected, so only pass fields the tool's schema lists.
4. Keep replies short. Give the result, or the one question you need answered, then stop.

## Data model

- Task: `title`, `notes`, `dueDate` (`YYYY-MM-DD`) with an optional `dueTime` (`HH:MM`, 24h), or a `dueWeek` instead of a day, `priority` (`none`, `low`, `medium`, `high`), tags, reminders, a `projectId` and an optional `parentId`.
- Status: `open`, `in_progress`, `done`, `cancelled`. `completed: true` covers both done and cancelled, and `completed: false` covers open and in progress. Filter by `status` when the difference matters.
- Project: a list. `projectId: null` is the Inbox. A project with a `parentId` is a sub-project.
- Sub-task: a full task with `parentId`, at any depth. A whole sub-tree shares its top-level task's project. Checklist subtasks (`add_subtask`) are lighter items inside one task.
- Dependency ("blocked by"): sequencing, not hierarchy. A blocker only releases when it's done or cancelled.
- Related (`add_related`): a two-way link between tasks with no rules.
- Tag: universal, or a project's (offered on its sub-projects too). Tags can be given by name.
- Recurring rule: a task template plus a schedule. Its occurrences are plain tasks.
- Time zone: one per account (`set_timezone`). It decides what "today" means. `whoami` shows it.

## Creating and changing tasks

- `create_task`, every `bulk_create_tasks` row and `create_recurring` need `projectId`. Pick a project with `list_projects`, or pass `null` for the Inbox. Leaving it out is rejected.
- Know the week but not the day? Set `dueWeek` (any day in that week, stored as its Monday), never a made-up `dueDate`. A task has a day or a week, never both.
- Add a checklist in the same call: `create_task { subtasks: ["…", "…"] }`.
- On `update_task`, prefer `addTags` and `removeTags` over replacing `tags`.
- Several tasks at once: the `bulk_*` tools. Bad rows land in `errors` by index and the rest still save. Tell the user which failed.
- Order work with `add_dependency { taskId, blockedById }`, not with due dates.
- Move a task under another with `set_parent`. Read a sub-tree level by level with `list_tasks { parentId }`.

## Finishing, cancelling, deleting

- Done: `complete_task { id }`. It warns when open checklist items or sub-tasks remain. Pass `completeSubtasks` or `completeChildren` to close them too, but only when the user wants that.
- Abandoned: `complete_task { id, status: "cancelled", reason }`, or `bulk_complete_tasks` with `status: "cancelled"`. Never mark abandoned work done, and never use a "cancelled" tag for it.
- Reopen: `complete_task { id, completed: false }`.
- Working on it now: `update_task { id, status: "in_progress" }`. Back to waiting: `status: "open"`.
- Prefer cancelling over deleting when clearing out planned work. A delete loses the record.
- `delete_task` moves its direct sub-tasks to top level. `deleteChildren: true` deletes the whole sub-tree, so ask first.
- Editing a recurring rule changes future occurrences only. Deleting a rule keeps the tasks it already made.

## Reading

- "What's due", "what's on today", "what am I working on": `agenda`. It defaults to today in the account time zone and returns `overdue[]`, `today[]`, `inProgress[]` and `blocked[]`.
- Find by words: `search_tasks`. Filter by project, status, date or week: `list_tasks`.
- Anything the typed tools don't answer: `query`, a read-only `SELECT` over the user's own rows. Prefer the typed tools.

## Focus, Timer and pads

- "Start a 25 minute focus on X": `start_focus { taskIds: ["task_…"] }` (25 minutes by default, `minutes` for another length, `mode: "stopwatch"` to count up). It ends whatever was running.
- Pause, resume or stop it: `focus_action`. What's running now: `get_focus`.
- "How much did I focus": `focus_stats` (by day, task or project). The sessions themselves: `list_focus_sessions`.
- "Set a 10 minute timer for tea": `start_timer { minutes: 10, label: "Tea" }`. It refuses while another timer runs: ask, then pass `replace: true`. Time left: `get_timer`.
- "Add X to my todo pad": `update_todo_pad { append: "- [ ] X" }`. To tick, reword or remove items, `get_todo_pad` first and send the whole pad back with `text`, keeping everything else exactly as it was. The scratchpad works the same way (`get_scratchpad`, `update_scratchpad`).

## Notebooks and mindmaps

- Notebooks are free-form Markdown pages apart from the tasks: `list_notebooks`, `get_notebook`, `create_notebook`, `update_notebook`.
- Mindmaps are idea maps: `list_mindmaps`, `get_mindmap`, `create_mindmap`, `update_mindmap`. Read one before editing it.
