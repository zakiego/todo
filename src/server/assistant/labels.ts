// What each tool call reads as in the chat panel: "Adding “Buy milk”" while it
// runs, "Added “Buy milk”" once it has. Labels come from the call's input and
// result; a delete's come from the names looked up before it runs (see
// confirmations.ts), since afterwards there's nothing left to name.

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** A name in curly quotes, on one line and cut short: “Buy milk”. */
export function quoted(name: string): string {
  const line = name.replace(/\s+/g, ' ').trim()
  return `“${line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line}”`
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "Added “Buy milk”", or "Added a task" when there's no name to give. */
const named = (verb: string, name: unknown, fallback: string) => {
  const s = str(name)
  return `${verb} ${s ? quoted(s) : fallback}`
}

const titleOf = (input: Obj, result: unknown) => str(obj(result).title) ?? str(input.title)

// complete_task and bulk_complete_tasks: where the call takes the task.
function statusVerbs(input: Obj): [running: string, done: string] {
  const status = str(input.status) ?? (input.completed === false ? 'open' : 'done')
  if (status === 'cancelled') return ['Cancelling', 'Cancelled']
  if (status === 'open') return ['Reopening', 'Reopened']
  if (status === 'in_progress') return ['Starting', 'Started']
  return ['Completing', 'Completed']
}

const count = (result: unknown, key: string) => list(obj(result)[key]).length
const failed = (result: unknown) => {
  const n = count(result, 'errors')
  return n ? ` (${n} failed)` : ''
}

// start_focus: "a 25 min focus session", "a stopwatch", "a 5 min break".
function focusWhat(i: Obj): string {
  if (i.kind === 'break') return `a ${Number(i.minutes ?? 5)} min break`
  if (i.mode === 'stopwatch') return 'a stopwatch'
  return `a ${Number(i.minutes ?? 25)} min focus session`
}

// start_timer: "a 10 min timer", "a 1 min 30 s timer for “Tea”".
function timerWhat(i: Obj): string {
  const minutes = Number(i.minutes ?? 0)
  const seconds = Number(i.seconds ?? 0)
  const length = [minutes ? `${minutes} min` : '', seconds ? `${seconds} s` : ''].filter(Boolean).join(' ')
  const label = str(i.label)
  return `a ${length ? `${length} ` : ''}timer${label ? ` for ${quoted(label)}` : ''}`
}

const FOCUS_VERBS: Record<string, [string, string]> = {
  pause: ['Pausing', 'Paused'],
  resume: ['Resuming', 'Resumed'],
  stop: ['Stopping', 'Stopped'],
  extend: ['Extending', 'Extended'],
}

const TIMER_VERBS: Record<string, [string, string]> = {
  pause: ['Pausing', 'Paused'],
  resume: ['Resuming', 'Resumed'],
  add_minute: ['Adding a minute to', 'Added a minute to'],
  done: ['Finishing', 'Finished'],
  cancel: ['Cancelling', 'Cancelled'],
}

interface Labeler {
  running: (input: Obj) => string
  done: (input: Obj, result: unknown) => string
}

const fixed = (running: string, done: string): Labeler => ({ running: () => running, done: () => done })

const LABELS: Record<string, Labeler> = {
  whoami: fixed('Checking your account', 'Checked your account'),
  get_playbook: fixed('Reading the playbook', 'Read the playbook'),
  set_timezone: {
    running: (i) => `Setting your timezone to ${str(i.timezone) ?? 'yours'}`,
    done: (i) => `Set your timezone to ${str(i.timezone) ?? 'yours'}`,
  },
  list_projects: {
    running: () => 'Looking at your projects',
    done: (_, r) => `Looked at ${plural(list(r).length, 'project')}`,
  },
  create_project: {
    running: (i) => named('Creating project', i.name, 'a project'),
    done: (i, r) => named('Created project', str(obj(r).name) ?? i.name, 'a project'),
  },
  update_project: {
    running: () => 'Updating a project',
    done: (i, r) => named('Updated project', str(obj(r).name) ?? i.name, 'a project'),
  },
  list_tasks: {
    running: () => 'Looking through your tasks',
    done: (_, r) => `Looked through ${plural(list(r).length, 'task')}`,
  },
  get_task: { running: () => 'Reading a task', done: (_, r) => named('Read', obj(r).title, 'a task') },
  create_task: {
    running: (i) => named('Adding', i.title, 'a task'),
    done: (i, r) => named('Added', titleOf(i, r), 'a task'),
  },
  update_task: {
    running: () => 'Updating a task',
    done: (i, r) => named('Updated', titleOf(i, r), 'a task'),
  },
  complete_task: {
    running: (i) => `${statusVerbs(i)[0]} a task`,
    done: (i, r) => named(statusVerbs(i)[1], obj(r).title, 'a task'),
  },
  set_parent: {
    running: () => 'Moving a task',
    done: (i, r) => named(i.parentId === null ? 'Made top-level:' : 'Moved', obj(r).title, 'a task'),
  },
  add_dependency: {
    running: () => 'Linking two tasks',
    done: (_, r) => `${str(obj(r).title) ? quoted(str(obj(r).title)!) : 'The task'} now waits on another task`,
  },
  remove_dependency: {
    running: () => 'Unlinking two tasks',
    done: (_, r) => `${str(obj(r).title) ? quoted(str(obj(r).title)!) : 'The task'} no longer waits on it`,
  },
  add_related: { running: () => 'Relating two tasks', done: (_, r) => named('Related', obj(r).title, 'two tasks') },
  remove_related: {
    running: () => 'Unrelating two tasks',
    done: (_, r) => named('Unrelated', obj(r).title, 'two tasks'),
  },
  bulk_create_tasks: {
    running: (i) => `Adding ${plural(list(i.tasks).length, 'task')}`,
    done: (_, r) => `Added ${plural(count(r, 'created'), 'task')}${failed(r)}`,
  },
  bulk_update_tasks: {
    running: (i) => `Updating ${plural(list(i.tasks).length, 'task')}`,
    done: (_, r) => `Updated ${plural(count(r, 'updated'), 'task')}${failed(r)}`,
  },
  bulk_complete_tasks: {
    running: (i) => `${statusVerbs(i)[0]} ${plural(list(i.ids).length, 'task')}`,
    done: (i, r) => `${statusVerbs(i)[1]} ${plural(count(r, 'completed'), 'task')}${failed(r)}`,
  },
  bulk_move_tasks: {
    running: (i) => `Moving ${plural(list(i.ids).length, 'task')}`,
    done: (_, r) => `Moved ${plural(count(r, 'moved'), 'task')}${failed(r)}`,
  },
  reorder_tasks: fixed('Reordering tasks', 'Reordered tasks'),
  reorder_projects: fixed('Reordering your projects', 'Reordered your projects'),
  add_subtask: {
    running: (i) => named('Adding checklist item', i.title, 'a checklist item'),
    done: (i, r) => named('Added checklist item', titleOf(i, r), 'a checklist item'),
  },
  complete_subtask: {
    running: (i) => (i.completed === false ? 'Unchecking a checklist item' : 'Checking off a checklist item'),
    done: (i, r) => named(i.completed === false ? 'Unchecked' : 'Checked off', obj(r).title, 'a checklist item'),
  },
  add_task_link: { running: () => 'Attaching a link', done: (_, r) => named('Attached', obj(r).title, 'a link') },
  delete_task_link: fixed('Removing a link', 'Removed a link'),
  create_recurring: {
    running: (i) => named('Setting up', i.title, 'a repeating task'),
    done: (i, r) => `${titleOf(i, r) ? quoted(titleOf(i, r)!) : 'The task'} now repeats`,
  },
  list_recurring: {
    running: () => 'Looking at your repeating tasks',
    done: (_, r) => `Looked at ${plural(list(r).length, 'repeating task')}`,
  },
  update_recurring: {
    running: () => 'Updating a repeating task',
    done: (i, r) => named('Updated repeating task', titleOf(i, r), ''),
  },
  run_recurring: {
    running: () => 'Creating due repeats',
    done: (_, r) => `Created ${plural(count(r, 'created'), 'repeat')}`,
  },
  list_tags: { running: () => 'Looking at your tags', done: (_, r) => `Looked at ${plural(list(r).length, 'tag')}` },
  create_tag: {
    running: (i) => named('Creating tag', i.name, 'a tag'),
    done: (i, r) => named('Created tag', str(obj(r).name) ?? i.name, 'a tag'),
  },
  update_tag: {
    running: () => 'Updating a tag',
    done: (i, r) => named('Updated tag', str(obj(r).name) ?? i.name, 'a tag'),
  },
  rename_tag: {
    running: (i) => `Renaming tag ${quoted(str(i.from) ?? '')}`,
    done: (i) => `Renamed tag ${quoted(str(i.from) ?? '')} to ${quoted(str(i.to) ?? '')}`,
  },
  search_tasks: {
    running: (i) => named('Searching for', i.query, 'tasks'),
    done: (i, r) => `Found ${plural(list(r).length, 'task')}${str(i.query) ? ` for ${quoted(str(i.query)!)}` : ''}`,
  },
  agenda: fixed('Checking your agenda', 'Checked your agenda'),
  list_focus_sessions: {
    running: () => 'Looking at your focus sessions',
    done: (_, r) => `Looked at ${plural(Number(obj(r).count ?? list(obj(r).sessions).length), 'focus session')}`,
  },
  focus_stats: fixed('Adding up your focus time', 'Added up your focus time'),
  get_focus: fixed('Checking your focus timer', 'Checked your focus timer'),
  start_focus: {
    running: (i) => `Starting ${focusWhat(i)}`,
    done: (i) => `Started ${focusWhat(i)}`,
  },
  focus_action: {
    running: (i) => `${FOCUS_VERBS[str(i.action) ?? '']?.[0] ?? 'Updating'} your focus session`,
    done: (i) => `${FOCUS_VERBS[str(i.action) ?? '']?.[1] ?? 'Updated'} your focus session`,
  },
  update_focus_session: fixed('Updating a focus session', 'Updated a focus session'),
  get_timer: fixed('Checking your timer', 'Checked your timer'),
  start_timer: {
    running: (i) => `Starting ${timerWhat(i)}`,
    done: (i) => `Started ${timerWhat(i)}`,
  },
  timer_action: {
    running: (i) => `${TIMER_VERBS[str(i.action) ?? '']?.[0] ?? 'Updating'} your timer`,
    done: (i) => `${TIMER_VERBS[str(i.action) ?? '']?.[1] ?? 'Updated'} your timer`,
  },
  list_timer_runs: {
    running: () => 'Looking at your timer history',
    done: (_, r) => `Looked at ${plural(Number(obj(r).count ?? list(obj(r).runs).length), 'timer run')}`,
  },
  get_scratchpad: fixed('Reading your scratchpad', 'Read your scratchpad'),
  update_scratchpad: {
    running: (i) => (i.append !== undefined ? 'Adding to your scratchpad' : 'Updating your scratchpad'),
    done: (i) => (i.append !== undefined ? 'Added to your scratchpad' : 'Updated your scratchpad'),
  },
  get_todo_pad: fixed('Reading your Todo pad', 'Read your Todo pad'),
  update_todo_pad: {
    running: (i) => (i.append !== undefined ? 'Adding to your Todo pad' : 'Updating your Todo pad'),
    done: (i) => (i.append !== undefined ? 'Added to your Todo pad' : 'Updated your Todo pad'),
  },
  list_notebooks: fixed('Looking at your notebooks', 'Looked at your notebooks'),
  get_notebook: fixed('Reading a notebook', 'Read a notebook'),
  create_notebook: fixed('Starting a notebook', 'Started a notebook'),
  update_notebook: {
    running: (i) =>
      i.edits !== undefined
        ? 'Editing a notebook'
        : i.append !== undefined
          ? 'Adding to a notebook'
          : i.text !== undefined
            ? 'Rewriting a notebook'
            : 'Renaming a notebook',
    done: (i) =>
      i.edits !== undefined
        ? 'Edited a notebook'
        : i.append !== undefined
          ? 'Added to a notebook'
          : i.text !== undefined
            ? 'Rewrote a notebook'
            : 'Renamed a notebook',
  },
  delete_notebook: fixed('Deleting a notebook', 'Deleted a notebook'),
  list_mindmaps: fixed('Looking at your mindmaps', 'Looked at your mindmaps'),
  get_mindmap: fixed('Reading a mindmap', 'Read a mindmap'),
  create_mindmap: fixed('Starting a mindmap', 'Started a mindmap'),
  update_mindmap: {
    running: (i) =>
      i.outline !== undefined
        ? 'Rewriting a mindmap'
        : i.add !== undefined
          ? 'Adding to a mindmap'
          : [i.edit, i.move, i.remove].some((x) => x !== undefined)
            ? 'Editing a mindmap'
            : 'Renaming a mindmap',
    done: (i) =>
      i.outline !== undefined
        ? 'Rewrote a mindmap'
        : i.add !== undefined
          ? 'Added to a mindmap'
          : [i.edit, i.move, i.remove].some((x) => x !== undefined)
            ? 'Edited a mindmap'
            : 'Renamed a mindmap',
  },
  delete_mindmap: fixed('Deleting a mindmap', 'Deleted a mindmap'),
  query: {
    running: () => 'Running a query',
    done: (_, r) => `Ran a query (${plural(Number(obj(r).rowCount ?? 0), 'row')})`,
  },
  // Deletes are named by their confirmation (confirmations.ts); these only
  // show while the call is still being written.
  delete_task: fixed('Deleting a task', 'Deleted a task'),
  bulk_delete_tasks: {
    running: (i) => `Deleting ${plural(list(i.ids).length, 'task')}`,
    done: (_, r) => `Deleted ${plural(count(r, 'deleted'), 'task')}${failed(r)}`,
  },
  delete_project: fixed('Deleting a project', 'Deleted a project'),
  delete_tag: fixed('Deleting a tag', 'Deleted a tag'),
  delete_recurring: fixed('Stopping a repeating task', 'Stopped a repeating task'),
  delete_focus_session: fixed('Deleting a focus session', 'Deleted a focus session'),
}

// A tool this file doesn't know yet still reads as words: "Ran list widgets".
// Another MCP server's tool says which one: "Ran create issue on github".
function words(name: string): string {
  const at = name.indexOf('__')
  if (at === -1) return name.replace(/_/g, ' ')
  return `${name.slice(at + 2).replace(/_/g, ' ').trim()} on ${name.slice(0, at)}`
}

export function runningLabel(name: string, input: unknown): string {
  return LABELS[name]?.running(obj(input)) ?? `Running ${words(name)}`
}

export function doneLabel(name: string, input: unknown, result: unknown): string {
  return LABELS[name]?.done(obj(input), result).trim() ?? `Ran ${words(name)}`
}

// The running label's first word as the panel asks it: "Adding “Buy milk”"
// becomes "Add “Buy milk”?".
const ASK_VERBS: Record<string, string> = {
  Adding: 'Add',
  Attaching: 'Attach',
  Cancelling: 'Cancel',
  Checking: 'Check',
  Completing: 'Complete',
  Creating: 'Create',
  Deleting: 'Delete',
  Editing: 'Edit',
  Extending: 'Extend',
  Finishing: 'Finish',
  Linking: 'Link',
  Moving: 'Move',
  Pausing: 'Pause',
  Relating: 'Relate',
  Removing: 'Remove',
  Renaming: 'Rename',
  Reopening: 'Reopen',
  Reordering: 'Reorder',
  Resuming: 'Resume',
  Rewriting: 'Rewrite',
  Running: 'Run',
  Setting: 'Set',
  Starting: 'Start',
  Stopping: 'Stop',
  Unchecking: 'Uncheck',
  Unlinking: 'Unlink',
  Unrelating: 'Unrelate',
  Updating: 'Update',
}

/** What a change reads as while it waits on a yes: "Add “Buy milk”". */
export function askLabel(name: string, input: unknown): string {
  const running = runningLabel(name, input)
  const [first, ...rest] = running.split(' ')
  return [ASK_VERBS[first] ?? first, ...rest].join(' ')
}

const RESULT_LISTS: Record<string, string> = {
  bulk_create_tasks: 'created',
  bulk_update_tasks: 'updated',
  bulk_complete_tasks: 'completed',
  bulk_move_tasks: 'moved',
}
const SINGLE_TASK = new Set([
  'create_task',
  'update_task',
  'complete_task',
  'set_parent',
  'add_dependency',
  'remove_dependency',
  'add_related',
  'remove_related',
])

/** The tasks a call made or changed, for its chip to open. */
export function touchedTaskIds(name: string, result: unknown): string[] | undefined {
  const key = RESULT_LISTS[name]
  const ids = key
    ? list(obj(result)[key]).flatMap((row) => str(obj(row).id) ?? [])
    : SINGLE_TASK.has(name) && str(obj(result).id)
      ? [str(obj(result).id)!]
      : []
  return ids.length ? ids : undefined
}
