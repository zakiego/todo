import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  ArrowLeftRight,
  Ban,
  Bell,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDot,
  Clock,
  Copy,
  CornerDownRight,
  CornerLeftUp,
  Eraser,
  ExternalLink,
  Fingerprint,
  Flag,
  Hash,
  History,
  Inbox,
  Link2,
  ListChecks,
  ListTree,
  Lock,
  LockOpen,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCwOff,
  Repeat,
  RotateCcw,
  Square,
  SquarePen,
  Timer,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ActionMenu, PressMenu, type MenuAction } from './ActionMenu'
import { SheetHandle, useDragToDismiss } from './BottomSheet'
import { DatePicker, type DueValue } from './DatePicker'
import { LinkFavicon } from './LinkFavicon'
import { OptionPicker } from './OptionPicker'
import { TagPicker, newTagRow } from './TagPicker'
import { TimePicker } from './TimePicker'
import { ProgressCount, ProjectDot } from './pills'
import { TaskCheckbox } from './TaskCheckbox'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useScreenContext, type NewTaskDefaults } from '@/hooks/useScreenContext'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useToday } from '@/hooks/useToday'
import { useFocusOnTask } from '@/hooks/useFocusActions'
import {
  insertTags,
  taskDetailQuery,
  useAddSubtask,
  useAddTaskLink,
  useCreateTask,
  useDeleteSubtask,
  useDeleteTaskLink,
  useFocusSessions,
  useIsRepeating,
  useProjectTree,
  useRenameSubtask,
  useSessionUser,
  useSetBlockedBy,
  useSetParent,
  useSetRelated,
  useSetTaskStatus,
  useTagMap,
  useTags,
  useTasks,
  useToggleSubtask,
  useToggleTask,
  useUpdateTask,
} from '@/hooks/queries'
import { afterRows, sendWhenOnline, tagCollection, taskCollection } from '@/lib/collections'
import { useNow } from '@/lib/clock'
import { formatDuration, isLive, isOnTask } from '@/lib/focus'
import { taskFocus } from '@/lib/focus-stats'
import {
  BUCKET_TONE,
  CANCEL_REASON_MAX,
  NOTES_MAX,
  PRIORITY_META,
  PRIORITY_OPTIONS,
  TITLE_MAX,
  projectColor,
  projectIndent,
} from '@/lib/constants'
import { bucketFor, formatTime, relativeDayLabel, relativeWeekLabel, todayISO } from '@/lib/date'
import { saveFailure } from '@/lib/errors'
import { extractUrls, linkHost, linkTitleFallback, normalizeUrl } from '@/lib/links'
import { ancestorsOf, type ProjectTree } from '@/lib/project-tree'
import { quickParse, type ParsedToken, type TokenType } from '@/lib/quick-parse'
import { FREQUENCIES, type Frequency } from '@/lib/recurrence'
import { REMINDER_PRESETS, reminderLabel } from '@/lib/reminders'
import { TAG_NAME_MAX, normTagName, resolveTagNames, tagKey } from '@/lib/tags'
import {
  NEW_TASK_DRAFT,
  draftOf,
  formValues,
  readDraft,
  readOpenEditor,
  restoreDraft,
  writeDraft,
  writeOpenEditor,
  type NewTag,
  type TaskFormValues,
} from '@/lib/task-drafts'
import { buildTaskTree } from '@/lib/task-tree'
import { newId } from '@/lib/id'
import type { Priority, Project, Subtask, Tag, Task, TaskLink } from '@/lib/types'
import { cn } from '@/lib/utils'
import * as recurringFns from '@/server/recurring'

// A title's limit counts what's left once #tag and date words leave it, so it's
// a counter and a disabled Create rather than a maxLength: this close to the
// limit the counter comes up.
const TITLE_WARN_AT = TITLE_MAX - 20

const REPEAT_LABEL: Record<Frequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
}

interface OpenArgs {
  task?: Task
  defaults?: NewTaskDefaults
}

const Ctx = createContext<{ open: (args?: OpenArgs) => void }>({ open: () => {} })
export const useTaskEditor = () => useContext(Ctx)

export function TaskEditorProvider({ children }: { children: React.ReactNode }) {
  const owner = useSessionUser()?.id ?? null
  // The page can go away with the editor open: a reload, a closed tab, iOS
  // clearing the app from memory. If that editor held a draft, it's back on
  // screen from the first frame.
  const [args, setArgs] = useState<OpenArgs | null>(() => (owner ? reopenedEditor(owner) : null))
  const open = useCallback((a?: OpenArgs) => setArgs(a ?? {}), [])
  const value = useMemo(() => ({ open }), [open])
  // Note which editor is on screen, so the next page load knows what to put back.
  useEffect(() => {
    if (owner) writeOpenEditor(owner, args ? draftKeyOf(args) : null)
  }, [owner, args])
  return (
    <Ctx.Provider value={value}>
      {children}
      <Editor args={args} onClose={() => setArgs(null)} />
    </Ctx.Provider>
  )
}

const draftKeyOf = (args: OpenArgs) => args.task?.id ?? NEW_TASK_DRAFT

// The editor that was on screen when the page went away, if it still has
// something unsaved to show.
function reopenedEditor(owner: string): OpenArgs | null {
  const key = readOpenEditor(owner)
  if (!key) return null
  const task = key === NEW_TASK_DRAFT ? null : taskCollection.get(key)
  if (task === undefined) return null
  const { restored } = restoreDraft(formValues(task), readDraft(owner, key), !task)
  return restored ? (task ? { task } : {}) : null
}

function Editor({ args, onClose }: { args: OpenArgs | null; onClose: () => void }) {
  const desktop = useIsDesktop()
  // Bumped by Discard, which starts the form over.
  const [fresh, setFresh] = useState(0)
  const opened = args !== null
  // The form stays in a closing sheet until the sheet is gone. Dropping it on
  // close would empty the sheet and slide away a bare handle.
  const [lastArgs, setLastArgs] = useState(args)
  if (args && args !== lastArgs) setLastArgs(args)
  const shown = args ?? lastArgs
  const title = shown?.task ? 'Edit task' : 'New task'
  const body = shown && (
    <TaskForm
      key={`${draftKeyOf(shown)}:${fresh}`}
      args={shown}
      onClose={onClose}
      // flushSync: a new task's title takes focus again, and has to inside the
      // tap for iOS to raise the keyboard.
      onDiscard={() => flushSync(() => setFresh((n) => n + 1))}
      // On a phone a focused title raises the keyboard over half the sheet, and
      // you mostly open a task to read it. So there only a new task starts in
      // its title.
      focusTitle={desktop || !shown.task}
    />
  )

  if (desktop) {
    return (
      <Dialog open={opened} onOpenChange={closeUnlessFieldEscape(onClose)}>
        {/* No motion: Enter on a row opens it, many times a day. */}
        <DialogContent instant showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {body}
        </DialogContent>
      </Dialog>
    )
  }
  return <EditorSheet title={title} opened={opened} onClose={onClose} body={body} />
}

// Escape in a field that answers it itself (a list row being renamed) backs out
// of that field, not the whole editor.
function closeUnlessFieldEscape(onClose: () => void) {
  return (open: boolean, details: { reason: string; event?: Event }) => {
    if (open) return
    const target = details.event?.target
    if (details.reason === 'escape-key' && target instanceof Element && target.closest('[data-own-escape]')) return
    onClose()
  }
}

// The phone's editor. Only the handle drags it away: the body is fields, and a
// stray downward swipe over a textarea must not throw the edit out.
function EditorSheet({
  title,
  opened,
  onClose,
  body,
}: {
  title: string
  opened: boolean
  onClose: () => void
  body: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useDragToDismiss(ref, onClose)
  return (
    <Sheet open={opened} onOpenChange={closeUnlessFieldEscape(onClose)}>
      <SheetContent
        ref={ref}
        showCloseButton={false}
        side="bottom"
        className="gap-0 rounded-t-2xl p-0 outline-none"
        // Not the first button (the ⋯ menu): the sheet itself.
        initialFocus="content"
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <SheetHandle {...drag.handleProps} />
        {body}
      </SheetContent>
    </Sheet>
  )
}

// The form reads top to bottom in three blocks, split by dividers: what (title +
// notes), details (one row of chips), and where it goes (project + the save
// button in the footer). An existing task's lists (checklist, sub-tasks, links,
// blockers) stack below the details, but only the ones it uses.
function TaskForm({
  args,
  onClose,
  onDiscard,
  focusTitle,
}: {
  args: OpenArgs
  onClose: () => void
  onDiscard: () => void
  focusTitle: boolean
}) {
  const editing = args.task ?? null
  const projectTree = useProjectTree()
  const { open } = useTaskEditor()
  const { tasks: allTasks } = useTasks()
  // The Simple interface's form is the title and the notes. Whatever else the
  // task carries is kept as it is, for Standard.
  const simple = useSimpleInterface()
  const today = useToday()
  // Read the live collection row so re-parenting (attach/detach) reflects here
  // without waiting on the detail query. A sub-task shows a breadcrumb to its
  // parent and locks its project to the parent's.
  const liveTask = editing ? allTasks.find((t) => t.id === editing.id) : undefined
  const parentId = liveTask ? liveTask.parentId : (editing?.parentId ?? null)
  const parentTask = parentId ? allTasks.find((t) => t.id === parentId) : undefined
  const isChild = parentId !== null
  const status = liveTask?.status ?? editing?.status
  const cancelNote = liveTask ? liveTask.cancelReason : editing?.cancelReason
  const repeating = useIsRepeating(liveTask ?? editing)
  const setParent = useSetParent()

  // What's typed here is kept as a draft until it's saved (src/lib/task-drafts.ts),
  // so closing the editor or losing the page doesn't lose it: the form starts
  // from it the next time this editor opens.
  const owner = useSessionUser()?.id ?? null
  const draftKey = draftKeyOf(args)
  const tagMap = useTagMap()
  const allTags = useTags()
  // A tag deleted since can't go on the task. One made in the picker is
  // waiting for the save, so it stays.
  const knownTags = (ids: string[], made: NewTag[]) =>
    ids.filter((id) => tagMap.has(id) || made.some((t) => t.id === id))
  // The form without a draft: the task as saved, or a blank one with the
  // screen's defaults. An edit's draft is whatever differs from it.
  const [base] = useState(() => {
    const values = formValues(editing, args.defaults)
    return { ...values, tagIds: knownTags(values.tagIds, []) }
  })
  const [initial] = useState(() => {
    const start = restoreDraft(base, owner ? readDraft(owner, draftKey) : null, !editing)
    const { projectId } = start.values
    // A project deleted since can't take the task.
    if (projectId && !projectTree.byId.has(projectId)) start.values.projectId = base.projectId
    start.values.newTags = start.values.newTags.filter((t) => start.values.tagIds.includes(t.id))
    start.values.tagIds = knownTags(start.values.tagIds, start.values.newTags)
    return start
  })

  const [title, setTitle] = useState(initial.values.title)
  const [notes, setNotes] = useState(initial.values.notes)
  const [dueDate, setDueDate] = useState(initial.values.dueDate)
  const [dueWeek, setDueWeek] = useState(initial.values.dueWeek)
  const [dueTime, setDueTime] = useState(initial.values.dueTime)
  const [priority, setPriority] = useState(initial.values.priority)
  const [projectId, setProjectId] = useState(initial.values.projectId)
  const [tagIds, setTagIds] = useState(initial.values.tagIds)
  const [newTags, setNewTags] = useState(initial.values.newTags)
  const [reminders, setReminders] = useState(initial.values.reminders)
  // Repeat is only offered on a new task: it creates a recurring rule, and
  // changing one after the fact is its own screen's worth of choices. A task a
  // rule made shows a read-only chip instead, and stopping the rule is in "⋯".
  const [repeat, setRepeat] = useState(initial.values.repeat)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  // autoFocus leaves the caret at the start of a textarea, where the input this
  // used to be left it at the end. Typing should carry on from the end.
  useEffect(() => {
    const el = titleRef.current
    if (focusTitle && el) el.setSelectionRange(el.value.length, el.value.length)
  }, [focusTitle])
  // Two-step cancel: the footer swaps to an optional "why" before abandoning.
  const [cancelling, setCancelling] = useState(false)
  const [cancelReason, setCancelReason] = useState(editing?.cancelReason ?? '')

  // The footer says when a save fails and the sheet stays open to retry, so no
  // failure toast on top.
  const createTask = useCreateTask({ inlineError: true })
  const updateTask = useUpdateTask({ inlineError: true })
  const setStatus = useSetTaskStatus()
  const actions = useTaskActions()
  const focusOn = useFocusOnTask()
  const screen = useScreenContext()
  const navigate = useNavigate()
  const saveRule = useMutation({ meta: { inlineError: true }, mutationFn: createRule })
  const saving = createTask.isPending || updateTask.isPending || saveRule.isPending
  const saveError = createTask.error ?? updateTask.error ?? saveRule.error
  // The lists wait for the first frame, so the sheet is already moving when
  // they go in, however many rows they hold.
  const [showLists, setShowLists] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => startTransition(() => setShowLists(true)))
    return () => cancelAnimationFrame(frame)
  }, [])

  // What the title says, on a new task: "Call mom tomorrow 7pm #family !high
  // @Home" fills in the chips and keeps only "Call mom" as the title. Tapping a
  // chip drops that match (`dismissed`) and leaves the words in the title.
  const [dismissed, setDismissed] = useState(initial.values.dismissed)
  const parsed = useMemo(
    () =>
      editing
        ? null
        : quickParse(title, { today, projects: projectTree.rows.map((r) => r.project), ignore: dismissed }),
    [editing, title, projectTree, dismissed, today],
  )
  // A parsed value wins over the form's own, until the chip that set it is
  // dismissed, which is what picking a value by hand does.
  const shown = {
    dueDate: parsed?.dueDate ?? dueDate,
    // The title parser only ever reads a day, so a week can only come from the
    // picker, and a parsed day wins over it, as it does over the form's date.
    dueWeek: parsed?.dueDate ? null : dueWeek,
    dueTime: parsed?.dueTime ?? dueTime,
    priority: parsed?.priority ?? priority,
    projectId: parsed?.project ? parsed.project.id : projectId,
  }
  // Setting a field by hand takes the words that set it out of the title, so
  // the title and the chips can't disagree.
  const cutTokens = (type: TokenType) => {
    const hits = parsed?.tokens.filter((t) => t.type === type) ?? []
    if (!hits.length) return
    let next = title
    for (const t of [...hits].sort((a, b) => b.start - a.start)) next = next.slice(0, t.start) + next.slice(t.end)
    setTitle(next.replace(/\s{2,}/g, ' ').trim())
  }
  // Tapping a chip is the other way round: the words stay, the match goes.
  const dismissToken = (token: ParsedToken) => setDismissed((prev) => [...prev, token.key])
  const dueLabel = shown.dueWeek
    ? relativeWeekLabel(shown.dueWeek, today)
    : shown.dueDate
      ? relativeDayLabel(shown.dueDate, today)
      : null
  const DueIcon = shown.dueWeek ? CalendarRange : CalendarDays
  // Everything the chips picked up is gone from the title; a title made of
  // nothing but those words keeps them.
  const finalTitle = (parsed?.title || title).trim()
  const titleTooLong = finalTitle.length > TITLE_MAX
  // A rule has no reminders of its own, so the chip can't promise one.
  const repeats = !editing && repeat !== 'none'

  // A task has a day or a week, never both, and a week has no time of day.
  function pickDue({ date, week }: DueValue) {
    cutTokens('date')
    setDueDate(date)
    setDueWeek(week)
    if (week) {
      cutTokens('time')
      setDueTime(null)
    }
  }
  // The tags on show: the ones picked, plus the title's #names, each finding
  // its tag the way the server would (in the project an @Project sets, or the
  // form's) or else a new universal one. A name that's picked already shows once.
  const titleTags = useMemo(
    () =>
      parsed?.tags.length
        ? resolveTagNames(
            parsed.tags.map((n) => n.slice(0, TAG_NAME_MAX)),
            {
              tags: [...allTags, ...newTags.map(newTagRow)],
              tree: projectTree,
              projectId: shown.projectId,
              current: tagIds,
            },
          )
        : [],
    [parsed, allTags, newTags, projectTree, shown.projectId, tagIds],
  )
  // Ids for the names nobody has yet, made once per set of names, so they hold
  // still between renders.
  const titleNamesKey = titleTags.flatMap((r) => (r.id ? [] : [r.name])).join('\n')
  const titleNewTags = useMemo(
    (): NewTag[] =>
      titleNamesKey ? titleNamesKey.split('\n').map((name) => ({ id: newId('tag'), name, projectId: null })) : [],
    [titleNamesKey],
  )
  const shownNewTags = [...newTags, ...titleNewTags]
  const madeById = new Map(shownNewTags.map((t) => [t.id, t] as const))
  const shownTags = [
    ...new Set([...tagIds, ...titleTags.flatMap((r) => (r.id ? [r.id] : [])), ...titleNewTags.map((t) => t.id)]),
  ].flatMap((id) => {
    const tag = tagMap.get(id)
    const made = madeById.get(id)
    return tag ? [tag] : made ? [newTagRow(made)] : []
  })

  // Picking tags by hand takes the title's #names out of it: they were ticked
  // in the picker, so whatever stayed ticked stays on the task.
  function pickTags(ids: string[], made: NewTag[]) {
    cutTokens('tag')
    setTagIds(ids)
    setNewTags(made)
  }

  function removeTag(tag: Tag) {
    // A tag the title spelled out goes by cutting the word.
    const key = tagKey(tag.name)
    const words = parsed?.tokens.filter((x) => x.type === 'tag' && tagKey(normTagName(x.value ?? '')) === key) ?? []
    if (words.length) {
      let next = title
      for (const w of [...words].sort((a, b) => b.start - a.start)) next = next.slice(0, w.start) + next.slice(w.end)
      setTitle(next.replace(/\s{2,}/g, ' ').trim())
    }
    setTagIds((ids) => ids.filter((id) => id !== tag.id))
    setNewTags((list) => list.filter((t) => t.id !== tag.id))
  }

  const values = useMemo(
    (): TaskFormValues => ({
      title,
      notes,
      dueDate,
      dueWeek,
      dueTime,
      priority,
      projectId,
      tagIds,
      newTags,
      reminders,
      repeat,
      dismissed,
    }),
    [title, notes, dueDate, dueWeek, dueTime, priority, projectId, tagIds, newTags, reminders, repeat, dismissed],
  )
  const draft = useMemo(() => draftOf(values, base, !editing), [values, base, editing])
  // Kept on every change. Closing doesn't clear it: that's the point. Saving,
  // deleting and Discard do.
  useEffect(() => {
    if (owner) writeDraft(owner, draftKey, draft)
  }, [owner, draftKey, draft])
  function forgetDraft() {
    if (owner) writeDraft(owner, draftKey, null)
  }
  // Whether the form opened on a draft. The line saying so goes once there's
  // nothing of it left to discard.
  const [restored, setRestored] = useState(initial.restored)
  if (restored && !draft) setRestored(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || titleTooLong || saving) return
    // Tags made in the picker or named in the title go out first, as one
    // request. The task's own write waits for it.
    const savedTagIds = shownTags.map((t) => t.id)
    insertTags(shownNewTags.filter((t) => savedTagIds.includes(t.id) && !tagCollection.get(t.id)).map(newTagRow))
    const payload = {
      title: finalTitle,
      notes,
      dueDate: shown.dueDate,
      dueWeek: shown.dueWeek,
      dueTime: shown.dueTime,
      priority: shown.priority,
      projectId: shown.projectId,
      tagIds: savedTagIds,
      reminders,
    }
    // It's on its way, so New task starts blank again even while an offline
    // save is still waiting on the network.
    forgetDraft()
    try {
      if (editing) await updateTask.mutateAsync({ id: editing.id, ...payload })
      else if (repeat !== 'none') {
        // A repeating task is a rule, not a task: the rule owns the title and
        // hands out an occurrence per due date, starting with today's.
        await saveRule.mutateAsync({ ...payload, frequency: repeat })
      } else {
        await createTask.mutateAsync(payload)
        if (!screen.shows(payload)) sayWhereItWent(payload.projectId)
      }
      onClose()
    } catch {
      // Stay open: the footer shows the error and the button is ready to retry.
      // What was typed is a draft again, in case the editor closes first (or
      // already has).
      if (owner) writeDraft(owner, draftKey, draft)
    }
  }

  async function createRule(input: {
    title: string
    notes: string
    dueDate: string | null
    dueTime: string | null
    priority: Priority
    projectId: string | null
    tagIds: string[]
    frequency: Frequency
  }) {
    // Like a task's write, it waits for the tags it carries, and for the network.
    await afterRows(input.tagIds)
    // Made once, outside the send, so a send the network retries carries the
    // same id and the rule lands once.
    const id = newId('rec')
    await sendWhenOnline(() =>
      recurringFns.createRecurring({
        data: {
          id,
          title: input.title,
          notes: input.notes,
          dueTime: input.dueTime,
          priority: input.priority,
          projectId: input.projectId,
          tagIds: input.tagIds,
          recurrence: { frequency: input.frequency, interval: 1, startDate: input.dueDate ?? todayISO() },
        },
      }),
    )
    // The rule's first occurrence is a normal task the collection hasn't seen.
    await taskCollection.utils.refetch()
    toast(`Repeats ${REPEAT_LABEL[input.frequency].toLowerCase()}`)
  }

  // Optimistic, with an Undo toast; a failure rolls back and says so.
  function cancelTask() {
    if (!editing) return
    actions.cancel(liveTask ?? editing, cancelReason.trim() || null)
    onClose()
  }

  // A new task that doesn't show on the screen you're on would otherwise seem
  // to vanish, so name the list it went to and offer to go there.
  function sayWhereItWent(toProjectId: string | null) {
    const project = toProjectId ? projectTree.byId.get(toProjectId) : undefined
    toast(`Added to ${project?.name ?? 'Inbox'}`, {
      action: {
        label: 'View',
        onClick: () =>
          void (project
            ? navigate({ to: '/projects/$projectId', params: { projectId: project.id } })
            : navigate({ to: '/inbox' })),
      },
    })
  }

  return (
    // min-w-0: the form is a grid/flex item (Dialog/Sheet); without it a nowrap
    // link title inflates the form past the dialog instead of truncating.
    // The sheet caps its own height by the visible area (--vvh, which shrinks
    // for the keyboard); the dialog on desktop has no such variable and falls
    // back to the viewport. min-h-0: as a flex item under the sheet's handle it
    // has to give that room back, or Save hangs off the bottom of a full sheet.
    <form onSubmit={submit} className="flex max-h-[calc(var(--vvh,100dvh)*0.92)] min-h-0 min-w-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 sm:px-5">
        <span className="text-sm font-semibold text-muted-foreground">
          {editing ? 'Edit task' : 'New task'}
        </span>
        <div className="-mr-1.5 flex items-center">
          {editing && (
            <TaskActions
              task={liveTask ?? editing}
              // flushSync: the reason field's autofocus has to land inside the tap
              // for iOS to raise the keyboard.
              onCancelTask={() => flushSync(() => setCancelling(true))}
              // The draft stays: stopping the repeat didn't save the form.
              onStopped={onClose}
              onDeleted={() => {
                forgetDraft()
                onClose()
              }}
              onFocus={() => {
                onClose()
                focusOn(liveTask ?? editing)
              }}
            />
          )}
          <button type="button" onClick={onClose} className={iconBtnCls} aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5">
        {/* What */}
        <div className="pb-3 pt-2">
          {isChild && (
            <div className="mb-2 flex items-center gap-1">
              <button
                type="button"
                onClick={() => parentTask && open({ task: parentTask })}
                disabled={!parentTask}
                className="inline-flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground hover:text-foreground active:bg-accent disabled:opacity-70"
              >
                <CornerDownRight className="size-3.5 shrink-0" />
                <span className="truncate">Sub-task of {parentTask?.title ?? '…'}</span>
              </button>
              <button
                type="button"
                onClick={() => editing && setParent.mutate({ id: editing.id, parentId: null })}
                className="shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground active:bg-accent"
                title="Detach to top-level"
              >
                Detach
              </button>
            </div>
          )}
          {editing && !simple && status === 'in_progress' && (
            <div className="mb-2 flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
              <CircleDot className="size-3.5 shrink-0 text-in-progress" />
              <span className="min-w-0 flex-1 truncate">In progress</span>
              <button
                type="button"
                onClick={() => actions.setInProgress(liveTask ?? editing, false)}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline active:opacity-60"
              >
                <Square className="size-3" />
                Stop
              </button>
            </div>
          )}
          {editing && !simple && <TaskFocusLine taskId={editing.id} />}
          {editing && status === 'cancelled' && (
            <div className="mb-2 flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
              <Ban className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                Cancelled{cancelNote && ` · ${cancelNote}`}
              </span>
              <button
                type="button"
                onClick={() => setStatus.mutate({ id: editing.id, status: 'open' })}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline active:opacity-60"
              >
                <RotateCcw className="size-3" />
                Reopen
              </button>
            </div>
          )}
          {/* Says why the form isn't blank, or isn't what the task says, and
              offers the way back to that. */}
          {restored && (
            <div className="mb-2 flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
              <History className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {editing ? 'Restored unsaved changes' : 'Restored your draft'}
              </span>
              <button
                type="button"
                onClick={() => {
                  forgetDraft()
                  onDiscard()
                }}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline active:opacity-60"
              >
                <Eraser className="size-3" />
                Discard
              </button>
            </div>
          )}
          {/* A textarea, so a long title wraps on a phone instead of scrolling
              sideways. It still takes one line of text: Enter saves, as it did
              in an input, and a pasted line break turns into a space. */}
          <textarea
            ref={titleRef}
            autoFocus={focusTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value.replace(/\s*\n\s*/g, ' '))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            rows={1}
            dir="auto"
            enterKeyHint="done"
            placeholder="What needs doing?"
            aria-label="Title"
            className="block field-sizing-content w-full resize-none bg-transparent text-lg font-semibold leading-snug outline-none placeholder:text-muted-foreground/60"
          />
          {finalTitle.length >= TITLE_WARN_AT && (
            <p aria-live="polite" className={cn('num mt-0.5 text-xs', titleTooLong ? 'text-destructive' : 'text-muted-foreground')}>
              {finalTitle.length}/{TITLE_MAX}
            </p>
          )}
          {/* Capped with its own scroll, so a long note can't push the date off. */}
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add notes…"
            aria-label="Notes"
            dir="auto"
            maxLength={NOTES_MAX}
            className="mt-1 max-h-[40dvh] min-h-0 resize-none overflow-y-auto border-0 px-0 text-muted-foreground shadow-none placeholder:text-muted-foreground/50 focus-visible:ring-0 dark:bg-transparent"
            rows={2}
          />
        </div>

        {parsed && parsed.tokens.length > 0 && <ParsedChips tokens={parsed.tokens} onDismiss={dismissToken} />}

        {/* Details */}
        {!simple && (
          <div className={sectionCls}>
            <div className="flex flex-wrap gap-1.5">
              <DatePicker value={{ date: shown.dueDate, week: shown.dueWeek }} onChange={pickDue}>
                <button
                  type="button"
                  className={chipCls(!!dueLabel)}
                  aria-label={dueLabel ? `Due ${dueLabel}` : 'Set a date'}
                >
                  <DueIcon
                    className="size-3.5"
                    style={
                      dueLabel
                        ? { color: BUCKET_TONE[bucketFor({ dueDate: shown.dueDate, dueWeek: shown.dueWeek }, today)] }
                        : undefined
                    }
                  />
                  {dueLabel ?? 'Date'}
                </button>
              </DatePicker>

              {/* A week has no time of day, so the chip hides while one is set. */}
              {!shown.dueWeek && (
                <TimePicker
                  value={shown.dueTime}
                  onChange={(time) => {
                    cutTokens('time')
                    setDueTime(time)
                  }}
                >
                  <button
                    type="button"
                    className={chipCls(!!shown.dueTime)}
                    aria-label={shown.dueTime ? `Due at ${formatTime(shown.dueTime)}` : 'Set a time'}
                  >
                    <Clock className="size-3.5" />
                    <span className={cn(shown.dueTime && 'num')}>{formatTime(shown.dueTime) ?? 'Time'}</span>
                  </button>
                </TimePicker>
              )}

              <OptionPicker
                title="Priority"
                value={shown.priority}
                onSelect={(v) => {
                  cutTokens('priority')
                  setPriority(v as Priority)
                }}
                className="w-44"
                options={PRIORITY_OPTIONS.map((p) => ({
                  value: p,
                  label: PRIORITY_META[p].label,
                  icon: (
                    <Flag
                      className={cn('size-4', p === 'none' ? 'text-muted-foreground' : 'fill-current')}
                      style={PRIORITY_META[p].token ? { color: PRIORITY_META[p].token! } : undefined}
                    />
                  ),
                }))}
              >
                <button
                  type="button"
                  className={chipCls(shown.priority !== 'none')}
                  style={PRIORITY_META[shown.priority].token ? { color: PRIORITY_META[shown.priority].token! } : undefined}
                  aria-label={shown.priority === 'none' ? 'Set a priority' : PRIORITY_META[shown.priority].label}
                >
                  <Flag className={cn('size-3.5', shown.priority !== 'none' && 'fill-current')} />
                  {PRIORITY_META[shown.priority].short}
                </button>
              </OptionPicker>

              {!shownTags.length && (
                <TagPicker tagIds={[]} newTags={shownNewTags} projectId={shown.projectId} onPick={pickTags}>
                  <button type="button" className={chipCls(false)} aria-label="Add tags">
                    <Hash className="size-3.5" />
                    Tags
                  </button>
                </TagPicker>
              )}

              {/* A reminder counts back from the due date, so there has to be one. */}
              <OptionPicker
                title="Remind me"
                value={reminders[0]?.type === 'relative' ? String(reminders[0].minutesBefore) : 'none'}
                disabled={!shown.dueDate || repeats}
                onSelect={(v) => setReminders(v === 'none' ? [] : [{ type: 'relative', minutesBefore: Number(v) }])}
                className="w-56"
                options={[
                  { value: 'none', label: 'No reminder' },
                  ...REMINDER_PRESETS.map((p) => ({ value: String(p.minutes), label: p.label })),
                ]}
              >
                <button
                  type="button"
                  disabled={!shown.dueDate || repeats}
                  title={repeats ? "A repeating task can't have a reminder" : shown.dueDate ? undefined : 'Set a date first'}
                  className={cn(chipCls(reminders.length > 0 && !repeats), 'disabled:opacity-50')}
                  aria-label="Remind me"
                >
                  <Bell className="size-3.5" />
                  {(!repeats && reminderLabel(reminders)) || 'Remind me'}
                </button>
              </OptionPicker>

              {editing ? (
                repeating && (
                  <span className={cn(chipCls(true), 'cursor-default')} title="Made by a repeating rule">
                    <Repeat className="size-3.5" />
                    Repeats
                  </span>
                )
              ) : (
                <OptionPicker
                  title="Repeat"
                  value={repeat}
                  onSelect={(v) => setRepeat(v as Frequency | 'none')}
                  className="w-44"
                  options={[
                    { value: 'none', label: "Doesn't repeat" },
                    ...FREQUENCIES.map((f) => ({ value: f, label: REPEAT_LABEL[f] })),
                  ]}
                >
                  <button type="button" className={chipCls(repeat !== 'none')} aria-label="Repeat">
                    <Repeat className="size-3.5" />
                    {repeat === 'none' ? 'Repeat' : REPEAT_LABEL[repeat]}
                  </button>
                </OptionPicker>
              )}
            </div>

            {shownTags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {shownTags.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex h-6 max-w-full min-w-0 items-center gap-0.5 rounded-full bg-muted pl-2 pr-1 text-xs font-medium text-muted-foreground"
                  >
                    <span aria-hidden className="shrink-0" style={{ color: projectColor(t.color).dot }}>
                      #
                    </span>
                    <span dir="auto" className="min-w-0 truncate">
                      {t.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeTag(t)}
                      className="flex size-4 shrink-0 items-center justify-center rounded-full hover:text-foreground active:bg-accent"
                      aria-label={`Remove tag ${t.name}`}
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                <TagPicker
                  tagIds={shownTags.map((t) => t.id)}
                  newTags={shownNewTags}
                  projectId={shown.projectId}
                  onPick={pickTags}
                >
                  <button
                    type="button"
                    className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent"
                    aria-label="Change tags"
                  >
                    <Plus className="size-3" />
                    Tag
                  </button>
                </TagPicker>
              </div>
            )}
          </div>
        )}

        {/* Live row, not the snapshot: counts, blockedBy and related have to
            re-render as soon as an item or an edge is added or removed. */}
        {editing && showLists && !simple && <TaskLists task={liveTask ?? editing} allTasks={allTasks} />}
      </div>

      {/* Footer. "Cancel task" is the abandon action (status to cancelled), so
          nothing here says Cancel for "dismiss": that's the X up top. */}
      {cancelling && editing ? (
        <div className={cn(footerCls, 'flex items-center gap-2')}>
          <input
            autoFocus
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            onKeyDown={(e) => {
              // The same as Cancel task. Not a form submit, which would save the
              // form and close the editor with the task still open.
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                cancelTask()
              }
            }}
            enterKeyHint="done"
            maxLength={CANCEL_REASON_MAX}
            placeholder="Why? (optional)"
            aria-label="Why it's cancelled"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/60 pointer-fine:text-[13px]"
          />
          <Button type="button" variant="ghost" onClick={() => setCancelling(false)}>
            Back
          </Button>
          <Button type="button" onClick={cancelTask}>
            Cancel task
          </Button>
        </div>
      ) : (
        <div className={footerCls}>
          {saveError && (
            <p role="alert" className="pb-2 text-xs text-destructive">
              {saveFailure(saveError)}
            </p>
          )}
          <div className="flex items-center gap-2">
            {!simple && (
              <ProjectPicker value={projectId} onChange={setProjectId} tree={projectTree} locked={isChild} />
            )}
            <Button
              type="submit"
              disabled={!title.trim() || titleTooLong || saving}
              // Busy, not unavailable: keep full strength while the spinner runs.
              className={cn('ml-auto', saving && 'disabled:opacity-100')}
            >
              {saving && <Spinner />}
              {saving ? (editing ? 'Saving…' : 'Creating…') : editing ? 'Save' : 'Create'}
            </Button>
          </div>
        </div>
      )}
    </form>
  )
}

// Where the task lives. It sits in the footer next to the save button, which
// keeps the detail chips to a single row on a phone. Sub-projects are listed
// indented under their parent.
function ProjectPicker({
  value,
  onChange,
  tree,
  locked,
}: {
  value: string | null
  onChange: (id: string | null) => void
  tree: ProjectTree<Project>
  locked: boolean
}) {
  const current = value ? tree.byId.get(value) : undefined
  const name = current?.name ?? (value ? 'Project' : 'Inbox')
  return (
    <OptionPicker
      title="Project"
      value={value ?? 'inbox'}
      onSelect={(v) => onChange(v === 'inbox' ? null : v)}
      disabled={locked}
      side="top"
      className="max-h-(--available-height) max-w-64 min-w-44 overflow-y-auto"
      options={[
        { value: 'inbox', label: 'Inbox', icon: <Inbox className="size-4 text-muted-foreground" /> },
        ...tree.rows.map(({ project: p, depth }) => ({
          value: p.id,
          label: p.name,
          icon: <ProjectDot color={p.color} className="mx-1" />,
          indent: projectIndent(depth, 12),
        })),
      ]}
    >
      <button
        type="button"
        title={locked ? "A sub-task's project follows its parent" : undefined}
        aria-label={`Project: ${name}`}
        className="-ml-2.5 inline-flex h-9 min-w-0 items-center gap-2 rounded-full px-2.5 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent disabled:cursor-default disabled:bg-transparent"
        disabled={locked}
      >
        {current ? (
          <ProjectDot color={current.color} className="mx-0.5" />
        ) : (
          <Inbox className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">{name}</span>
        {locked ? (
          <Lock className="size-3 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        )}
      </button>
    </OptionPicker>
  )
}

// What the title gave away, as chips under it: a date, a time, a tag, a
// priority, a project. Tapping one puts those words back in the title and
// forgets what they set.
function ParsedChips({ tokens, onDismiss }: { tokens: ParsedToken[]; onDismiss: (token: ParsedToken) => void }) {
  const icons: Record<TokenType, LucideIcon> = {
    date: CalendarDays,
    time: Clock,
    tag: Hash,
    priority: Flag,
    project: Inbox,
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 pb-3">
      {tokens.map((t) => {
        const Icon = icons[t.type]
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onDismiss(t)}
            title={`Keep "${t.text}" in the title`}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-accent px-2.5 text-[11px] font-medium text-accent-foreground active:bg-muted"
          >
            <Icon className="size-3" />
            {t.label}
            <X className="size-3 text-muted-foreground" />
          </button>
        )
      })}
    </div>
  )
}

// The focus this task has had from the Focus timer (within the 60 days the
// app holds), counting a session on it that's running now.
function TaskFocusLine({ taskId }: { taskId: string }) {
  const { sessions } = useFocusSessions()
  const live = sessions.find(isLive)
  const now = useNow(!!live && isOnTask(live, taskId) && live.status === 'running')
  const focus = useMemo(() => taskFocus(sessions, taskId, now), [sessions, taskId, now])
  if (!focus.sessions) return null
  return (
    <p className="num mb-2 flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
      <Timer className="size-3.5 shrink-0" />
      Focused {formatDuration(focus.seconds)} · {focus.sessions} {focus.sessions === 1 ? 'session' : 'sessions'}
    </p>
  )
}

// Stop repeating, cancel and delete sit behind "⋯" so they can't be hit by
// accident. Each closes the editor straight away and leaves an Undo toast
// behind.
function TaskActions({
  task,
  onCancelTask,
  onStopped,
  onDeleted,
  onFocus,
}: {
  task: Task
  onCancelTask: () => void
  onStopped: () => void
  onDeleted: () => void
  onFocus: () => void
}) {
  const actions = useTaskActions()
  const repeating = useIsRepeating(task)
  const working = task.status === 'in_progress'
  // The Simple interface keeps Stop repeating and Delete.
  const simple = useSimpleInterface()
  const groups: MenuAction[][] = [
    [
      ...(!task.completed && !simple
        ? [
            {
              label: working ? 'Stop' : 'Start',
              icon: working ? <Square /> : <Play />,
              onSelect: () => actions.setInProgress(task, !working),
            },
            { label: 'Focus', icon: <Timer />, onSelect: onFocus },
          ]
        : []),
      ...(simple
        ? []
        : [
            {
              label: 'Copy ID',
              icon: <Fingerprint />,
              onSelect: () => void navigator.clipboard.writeText(task.id).catch(() => {}),
            },
          ]),
    ],
    [
      ...(repeating
        ? [
            {
              label: 'Stop repeating',
              icon: <RefreshCwOff />,
              onSelect: () => {
                actions.stopRepeating(task)
                onStopped()
              },
            },
          ]
        : []),
      // Hands focus to the reason input.
      ...(task.status !== 'cancelled' && !simple
        ? [{ label: 'Cancel task…', icon: <Ban />, movesFocus: true, onSelect: onCancelTask }]
        : []),
    ],
    [
      {
        label: 'Delete task',
        icon: <Trash2 />,
        destructive: true,
        onSelect: () => {
          // Gone at once, with an Undo toast; the server hears about it when
          // the toast closes.
          actions.remove(task)
          onDeleted()
        },
      },
    ],
  ]
  return (
    <ActionMenu title="Task actions" groups={groups.filter((g) => g.length)}>
      <button type="button" className={iconBtnCls} aria-label="More actions">
        <MoreHorizontal className="size-4" />
      </button>
    </ActionMenu>
  )
}

// Heading for one of an existing task's lists. `busy` shows a spinner while the
// list is loading or has a write in flight. `action` sits at the right end.
function SectionLabel({
  icon: Icon,
  label,
  busy = false,
  action,
  children,
}: {
  icon: LucideIcon
  label: string
  busy?: boolean
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="mb-1 flex h-6 items-center gap-2">
      <Icon className="size-3.5 text-muted-foreground" />
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      {children}
      <span className="ml-auto flex items-center gap-2">
        {busy && <Spinner className="size-3.5 text-muted-foreground" />}
        {action}
      </span>
    </div>
  )
}

// The "+ Add …" line at the end of a list. It's a quiet button until you tap
// it, so a list doesn't carry an empty field around, and then a field. Enter
// adds the item and keeps the field open for the next one. Leaving the field
// adds it too, like the tag field: on a phone the keyboard's ✓ and the Save
// button only blur the field, so an Enter-only field silently dropped what was
// typed.
function AddRow({
  label,
  placeholder,
  onAdd,
  startOpen = false,
  inputProps,
}: {
  label: string
  placeholder: string
  /** Return false to turn the text down. It stays in the field. */
  onAdd: (text: string) => boolean | void
  /** Start as a focused field, for a list that was just opened. */
  startOpen?: boolean
  inputProps?: React.ComponentProps<'input'>
}) {
  const [open, setOpen] = useState(startOpen)
  const [text, setText] = useState('')

  // True once the field is empty, or its text was taken.
  function commit() {
    const value = text.trim()
    if (!value) return true
    if (onAdd(value) === false) return false
    setText('')
    return true
  }

  if (!open) {
    return (
      <button
        type="button"
        // flushSync mounts the field inside this tap, so its autofocus still
        // counts as part of the gesture and iOS raises the keyboard.
        onClick={() => flushSync(() => setOpen(true))}
        className={cn(addRowCls, addRowBtnCls)}
      >
        <Plus className="size-4 shrink-0" />
        {label}
      </button>
    )
  }
  return (
    // A label, so a tap on the + focuses the field.
    <label className={addRowCls}>
      <Plus className="size-4 shrink-0 text-muted-foreground" />
      <input
        autoFocus
        {...inputProps}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          inputProps?.onChange?.(e)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            // Not a form submit: an empty Enter here shouldn't save the task.
            e.preventDefault()
            commit()
          }
        }}
        onBlur={(e) => {
          // Switching to another app or window blurs the field but leaves it
          // focused. That's not leaving it, so a half-typed item stays put.
          if (document.activeElement === e.currentTarget) return
          if (commit()) setOpen(false)
        }}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/60 pointer-fine:text-sm"
      />
    </label>
  )
}

// A list row's title while it's being renamed. Enter or leaving the field keeps
// the new name, Escape keeps the old one. Like the task's own title it wraps
// instead of scrolling sideways, and a pasted line break turns into a space.
// `onDone` gets null when the name didn't change or the field was emptied:
// removing the row is its own action.
function RenameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [text, setText] = useState(title)
  const ref = useRef<HTMLTextAreaElement>(null)
  // Escape and the blur that follows it must not both answer.
  const done = useRef(false)
  // autoFocus leaves the caret at the start. Typing should carry on from the end.
  useLayoutEffect(() => {
    const el = ref.current
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])

  function finish(keep: boolean) {
    if (done.current) return
    done.current = true
    const value = text.trim()
    onDone(keep && value && value !== title ? value : null)
  }

  return (
    <textarea
      ref={ref}
      autoFocus
      data-own-escape
      value={text}
      onChange={(e) => setText(e.target.value.replace(/\s*\n\s*/g, ' '))}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' || e.key === 'Escape') {
          // Not a form submit: Enter here renames the row, it doesn't save the task.
          e.preventDefault()
          finish(e.key === 'Enter')
        }
      }}
      onBlur={(e) => {
        // Switching to another app or window blurs the field but leaves it
        // focused. That's not leaving it.
        if (document.activeElement === e.currentTarget) return
        // A transition, so the field goes only once focus has landed where the
        // tap sent it. Removed mid-blur, it took that focus with it: the dialog
        // pulls focus back to itself when the focused element disappears.
        startTransition(() => finish(true))
      }}
      rows={1}
      dir="auto"
      maxLength={TITLE_MAX}
      enterKeyHint="done"
      aria-label="Rename"
      // select-text: the row is a long-press target, which turns selection off
      // on a phone, and a field still needs it.
      className="block min-w-0 flex-1 field-sizing-content resize-none bg-transparent text-base outline-none select-text pointer-fine:text-sm"
    />
  )
}

// Ids with a request in flight. useMutation only tracks its latest call, so a
// list where several rows can be busy at once keeps its own set.
function useBusyIds() {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set())
  const track = useCallback((id: string, request: Promise<unknown>) => {
    setIds((prev) => new Set(prev).add(id))
    request
      .catch(() => {})
      .finally(() =>
        setIds((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        }),
      )
  }, [])
  return [ids, track] as const
}

// A long list shows this many and offers the rest, so a task with 50 items
// doesn't start as 50 rows of scrolling. Adding to it opens it up.
const LIST_PEEK = 20

function useLongList<T>(items: T[]) {
  const [all, setAll] = useState(false)
  const long = items.length > LIST_PEEK && !all
  return { shown: long ? items.slice(0, LIST_PEEK) : items, hidden: long, showAll: () => setAll(true) }
}

function ShowAll({ total, onClick }: { total: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(addRowCls, addRowBtnCls, 'active:bg-accent')}>
      Show all {total}
    </button>
  )
}

type ListKind = 'checklist' | 'subtasks' | 'links' | 'blockers' | 'related'

// In the order the lists show. `add` labels the button that opens an empty one.
const LISTS: { kind: ListKind; add: string }[] = [
  { kind: 'checklist', add: 'Checklist' },
  { kind: 'subtasks', add: 'Sub-task' },
  { kind: 'links', add: 'Link' },
  { kind: 'blockers', add: 'Blocker' },
  { kind: 'related', add: 'Related task' },
]

// An existing task's lists. Only the ones with something in them show. The rest
// wait behind one row of "+" buttons, so a plain task isn't a stack of empty
// sections. A list stays once it's on screen, so emptying it doesn't pull it out
// from under you.
function TaskLists({ task, allTasks }: { task: Task; allTasks: Task[] }) {
  const detail = useQuery(taskDetailQuery(task.id))
  const childTasks = allTasks.filter((t) => t.parentId === task.id)
  // The row's counts are there before the detail loads, so the right lists show
  // from the first frame.
  const filled: Record<ListKind, boolean> = {
    checklist: task.subtaskTotal > 0 || !!detail.data?.subtasks.length,
    subtasks: childTasks.length > 0,
    links: task.linkCount > 0 || !!detail.data?.links.length,
    blockers: task.blockedBy.length > 0,
    related: task.related.length > 0,
  }
  const [kept, setKept] = useState<ReadonlySet<ListKind>>(
    () => new Set(LISTS.filter((l) => filled[l.kind]).map((l) => l.kind)),
  )
  // The list just opened from the "+" row. It starts with its field focused.
  const [opened, setOpened] = useState<ListKind | null>(null)
  const shows = (kind: ListKind) => filled[kind] || kept.has(kind)

  function openList(kind: ListKind) {
    // flushSync mounts the list inside this tap, so its field's autofocus still
    // counts as part of the gesture and iOS raises the keyboard.
    flushSync(() => {
      setKept((prev) => new Set(prev).add(kind))
      setOpened(kind)
    })
  }

  const closed = LISTS.filter((l) => !shows(l.kind))
  return (
    <>
      {detail.isError && (
        <p role="alert" className={cn(sectionCls, 'flex items-center gap-2 text-xs text-destructive')}>
          Couldn't load the checklist and links.
          <button type="button" onClick={() => void detail.refetch()} className="font-medium underline active:opacity-60">
            Retry
          </button>
        </p>
      )}
      {shows('checklist') && (
        <Checklist
          taskId={task.id}
          subtasks={detail.data?.subtasks ?? []}
          loading={detail.isPending}
          startAdding={opened === 'checklist'}
        />
      )}
      {shows('subtasks') && (
        <ChildTasks
          task={task}
          childTasks={childTasks}
          allTasks={allTasks}
          startAdding={opened === 'subtasks'}
        />
      )}
      {shows('links') && (
        <TaskLinks
          taskId={task.id}
          links={detail.data?.links ?? []}
          loading={detail.isPending}
          startAdding={opened === 'links'}
        />
      )}
      {shows('blockers') && (
        <Blockers task={task} allTasks={allTasks} startAdding={opened === 'blockers'} />
      )}
      {shows('related') && (
        <Related task={task} allTasks={allTasks} startAdding={opened === 'related'} />
      )}
      {closed.length > 0 && (
        <div className={sectionCls}>
          {/* -ml-2 lines the first + up with the text above. */}
          <div className="-ml-2 flex flex-wrap gap-x-1 gap-y-0.5">
            {closed.map((l) => (
              <button
                key={l.kind}
                type="button"
                onClick={() => openList(l.kind)}
                aria-label={`Add a ${l.add.toLowerCase()}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[13px] font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent"
              >
                <Plus className="size-4" />
                {l.add}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

// Sub-tasks (child issues). Each is a real task you can open and schedule, and
// can hold sub-tasks of its own. Create one inline, or attach any other open task
// as a child, its own sub-tasks coming along. The tasks this one sits under are
// the exception: attaching one would close a cycle.
function ChildTasks({
  task,
  childTasks,
  allTasks,
  startAdding,
}: {
  task: Task
  childTasks: Task[]
  allTasks: Task[]
  startAdding: boolean
}) {
  const { open } = useTaskEditor()
  const today = useToday()
  const create = useCreateTask()
  const update = useUpdateTask()
  const setParent = useSetParent()
  const toggle = useToggleTask()
  const setStatus = useSetTaskStatus()
  const [attaching, setAttaching] = useState(false)
  // Tapping a sub-task opens it, so renaming one in place is in its menu.
  const [renamingId, setRenamingId] = useState<string | null>(null)

  const childIds = new Set(childTasks.map((c) => c.id))
  const doneCount = childTasks.filter((c) => c.completed).length
  const list = useLongList(childTasks)

  function addChild(title: string) {
    list.showAll()
    // Server locks the child to the parent's project regardless; pass it so the
    // optimistic row lands in the right place too.
    create.mutate({ title, projectId: task.projectId, parentId: task.id })
  }

  function rename(id: string, title: string | null) {
    setRenamingId(null)
    if (title) update.mutate({ id, title })
  }

  // What "Attach existing" offers: any open task but this one, its children, and
  // the tasks it sits under. Worked out only while the picker is open.
  function attachable(): Task[] {
    const above = new Set(ancestorsOf(buildTaskTree(allTasks), task.id).map((t) => t.id))
    return allTasks.filter((t) => t.id !== task.id && !t.completed && !childIds.has(t.id) && !above.has(t.id))
  }

  return (
    <div className={sectionCls}>
      <SectionLabel
        icon={ListTree}
        label="Sub-tasks"
        busy={create.isPending || update.isPending || setParent.isPending || toggle.isPending || setStatus.isPending}
        action={
          !attaching && (
            <button
              type="button"
              // flushSync: see AddRow.
              onClick={() => flushSync(() => setAttaching(true))}
              className={labelActionCls}
            >
              Attach existing
            </button>
          )
        }
      >
        {childTasks.length > 0 && (
          <ProgressCount done={doneCount} total={childTasks.length} label="sub-tasks" />
        )}
      </SectionLabel>
      <div className="flex flex-col">
        {list.shown.map((c) => (
          <RowMenu
            key={c.id}
            heading={c.title}
            disabled={renamingId === c.id}
            groups={[
              [
                { label: 'Open', icon: <SquarePen />, onSelect: () => open({ task: c }) },
                {
                  label: 'Rename',
                  icon: <Pencil />,
                  movesFocus: true,
                  // flushSync: see AddRow.
                  onSelect: () => flushSync(() => setRenamingId(c.id)),
                },
                {
                  label: c.completed ? 'Reopen' : 'Complete',
                  icon: c.completed ? <RotateCcw /> : <CircleCheck />,
                  onSelect: () => toggle.mutate({ id: c.id, completed: !c.completed }),
                },
                ...(!c.completed
                  ? [
                      {
                        label: c.status === 'in_progress' ? 'Stop' : 'Start',
                        icon: c.status === 'in_progress' ? <Square /> : <Play />,
                        onSelect: () =>
                          setStatus.mutate({ id: c.id, status: c.status === 'in_progress' ? 'open' : 'in_progress' }),
                      },
                    ]
                  : []),
              ],
              [
                {
                  label: 'Detach from parent',
                  icon: <CornerLeftUp />,
                  onSelect: () => setParent.mutate({ id: c.id, parentId: null }),
                },
              ],
            ]}
          >
            <div className={cn('group flex items-center gap-2.5', listRowCls, rowMenuCls)}>
              <TaskCheckbox
                checked={c.completed}
                inProgress={c.status === 'in_progress'}
                tint={PRIORITY_META[c.priority].token}
                className="size-[18px] after:size-8"
                dotClassName="size-[45%]"
                onCheckedChange={(v) => toggle.mutate({ id: c.id, completed: v })}
              />
              {renamingId === c.id ? (
                <RenameField title={c.title} onDone={(title) => rename(c.id, title)} />
              ) : (
                <button
                  type="button"
                  onClick={() => open({ task: c })}
                  dir="auto"
                  className={cn(
                    'min-w-0 flex-1 truncate text-left text-sm hover:underline active:opacity-60',
                    c.completed && 'text-muted-foreground line-through',
                  )}
                >
                  {c.title}
                </button>
              )}
              {c.childTotal > 0 && (
                <ProgressCount done={c.childDone} total={c.childTotal} label="sub-tasks" className="shrink-0" />
              )}
              {c.dueDate && (
                <span className="num shrink-0 text-[11px] text-muted-foreground">
                  {relativeDayLabel(c.dueDate, today)}
                </span>
              )}
              {c.dueWeek && (
                <span className="num inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                  <CalendarRange className="size-3" />
                  {relativeWeekLabel(c.dueWeek, today)}
                </span>
              )}
              {renamingId !== c.id && (
                <button
                  type="button"
                  onClick={() => setParent.mutate({ id: c.id, parentId: null })}
                  className={cn('shrink-0 text-muted-foreground', rowRemoveCls)}
                  aria-label={`Detach ${c.title}`}
                  title="Detach to top-level"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </RowMenu>
        ))}
        {list.hidden && <ShowAll total={childTasks.length} onClick={list.showAll} />}
        <AddRow
          label="Add sub-task"
          placeholder="Add a sub-task…"
          onAdd={addChild}
          startOpen={startAdding}
          inputProps={{ maxLength: TITLE_MAX }}
        />
      </div>

      {attaching && (
        <TaskPicker
          candidates={attachable()}
          placeholder="Search a task to attach…"
          empty="No open tasks to attach."
          onPick={(m) => {
            setAttaching(false)
            setParent.mutate({ id: m.id, parentId: task.id, projectId: task.projectId })
          }}
          onClose={() => setAttaching(false)}
        />
      )}
    </div>
  )
}

// "Blocked by": the tasks that have to close before this one can start.
// Sequencing, not hierarchy: a blocker can live in any project and is never
// nested here. Once a blocker is done or cancelled it stops holding this task.
function Blockers({ task, allTasks, startAdding }: { task: Task; allTasks: Task[]; startAdding: boolean }) {
  const { open } = useTaskEditor()
  const setBlockedBy = useSetBlockedBy()
  const [picking, setPicking] = useState(startAdding)

  const byId = new Map(allTasks.map((t) => [t.id, t] as const))
  const blockers = task.blockedBy.map((id) => byId.get(id)).filter((t): t is Task => !!t)

  function save(ids: string[]) {
    setBlockedBy.mutate({ id: task.id, blockedBy: ids })
  }

  return (
    <div className={sectionCls}>
      <SectionLabel icon={Lock} label="Blocked by" busy={setBlockedBy.isPending} />
      <div className="flex flex-col">
        {blockers.map((b) => (
          <RowMenu
            key={b.id}
            heading={b.title}
            groups={[
              [{ label: 'Open', icon: <SquarePen />, onSelect: () => open({ task: b }) }],
              [
                {
                  label: 'Remove blocker',
                  icon: <LockOpen />,
                  onSelect: () => save(task.blockedBy.filter((id) => id !== b.id)),
                },
              ],
            ]}
          >
            <div className={cn('group flex items-center gap-2.5', listRowCls, rowMenuCls)}>
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  !b.completed ? 'bg-muted-foreground' : 'bg-muted-foreground/30',
                )}
              />
              <button
                type="button"
                onClick={() => open({ task: b })}
                dir="auto"
                className={cn(
                  'min-w-0 flex-1 truncate text-left text-sm hover:underline active:opacity-60',
                  b.completed && 'text-muted-foreground line-through',
                )}
              >
                {b.title}
              </button>
              <button
                type="button"
                onClick={() => save(task.blockedBy.filter((id) => id !== b.id))}
                className={cn('shrink-0 text-muted-foreground', rowRemoveCls)}
                aria-label={`Stop waiting on ${b.title}`}
                title="Remove this blocker"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </RowMenu>
        ))}
        {!picking && (
          <button
            type="button"
            // flushSync: see AddRow.
            onClick={() => flushSync(() => setPicking(true))}
            className={cn(addRowCls, addRowBtnCls)}
          >
            <Plus className="size-4 shrink-0" />
            Add blocker
          </button>
        )}
      </div>

      {picking && (
        <TaskPicker
          candidates={allTasks.filter(
            (t) =>
              t.id !== task.id &&
              !t.completed &&
              !task.blockedBy.includes(t.id) &&
              // Skip anything this task already blocks: that edge would be a
              // cycle, and the server would reject it anyway.
              !task.blocks.includes(t.id),
          )}
          placeholder="Search a task that blocks this…"
          empty="No open tasks left to wait on."
          onPick={(m) => {
            setPicking(false)
            save([...task.blockedBy, m.id])
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

// "Related": tasks that belong with this one. It's two-way, so each of them
// lists this task too and the link comes off from either end, and it carries no
// rules: nothing blocks, moves or completes. Any task can be related, in any
// project, a closed one included.
function Related({ task, allTasks, startAdding }: { task: Task; allTasks: Task[]; startAdding: boolean }) {
  const { open } = useTaskEditor()
  const setRelated = useSetRelated()
  const [picking, setPicking] = useState(startAdding)

  const byId = new Map(allTasks.map((t) => [t.id, t] as const))
  const related = task.related.map((id) => byId.get(id)).filter((t): t is Task => !!t)

  function unrelate(other: Task) {
    setRelated.mutate({ id: task.id, relatedId: other.id, related: false })
  }

  return (
    <div className={sectionCls}>
      <SectionLabel icon={ArrowLeftRight} label="Related" busy={setRelated.isPending} />
      <div className="flex flex-col">
        {related.map((r) => (
          <RowMenu
            key={r.id}
            heading={r.title}
            groups={[
              [{ label: 'Open', icon: <SquarePen />, onSelect: () => open({ task: r }) }],
              [{ label: 'Remove related', icon: <Unlink />, onSelect: () => unrelate(r) }],
            ]}
          >
            <div className={cn('group flex items-center gap-2.5', listRowCls, rowMenuCls)}>
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  !r.completed ? 'bg-muted-foreground' : 'bg-muted-foreground/30',
                )}
              />
              <button
                type="button"
                onClick={() => open({ task: r })}
                dir="auto"
                className={cn(
                  'min-w-0 flex-1 truncate text-left text-sm hover:underline active:opacity-60',
                  r.completed && 'text-muted-foreground line-through',
                )}
              >
                {r.title}
              </button>
              <button
                type="button"
                onClick={() => unrelate(r)}
                className={cn('shrink-0 text-muted-foreground', rowRemoveCls)}
                aria-label={`Remove ${r.title} from related`}
                title="Remove related"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </RowMenu>
        ))}
        {!picking && (
          <button
            type="button"
            // flushSync: see AddRow.
            onClick={() => flushSync(() => setPicking(true))}
            className={cn(addRowCls, addRowBtnCls)}
          >
            <Plus className="size-4 shrink-0" />
            Add related task
          </button>
        )}
      </div>

      {picking && (
        <TaskPicker
          // Open tasks come first: the list is in agenda order.
          candidates={allTasks.filter((t) => t.id !== task.id && !task.related.includes(t.id))}
          placeholder="Search a task to relate…"
          empty="No other tasks to relate."
          onPick={(m) => {
            setPicking(false)
            setRelated.mutate({ id: task.id, relatedId: m.id, related: true })
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

// A search for another task: one to attach as a sub-task, a blocker to wait
// on, or one to relate. `candidates` is already narrowed to the tasks that can
// be picked. Enter picks the top match. A closed one shows struck through.
function TaskPicker({
  candidates,
  placeholder,
  empty,
  onPick,
  onClose,
}: {
  candidates: Task[]
  placeholder: string
  empty: string
  onPick: (task: Task) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const matches = candidates.filter((t) => !q || t.title.toLowerCase().includes(q)).slice(0, 6)
  return (
    <div className="mt-1.5 rounded-lg border border-border p-1.5">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            // Not a form submit, which would save and close the editor.
            e.preventDefault()
            if (matches[0]) onPick(matches[0])
          }
        }}
        type="search"
        enterKeyHint="go"
        autoCapitalize="none"
        autoCorrect="off"
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full bg-transparent px-1.5 py-1 text-base outline-none placeholder:text-muted-foreground/60 pointer-fine:text-sm"
      />
      <div className="mt-1 flex flex-col">
        {matches.length ? (
          matches.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onPick(m)}
              className={cn(
                'truncate rounded-md px-1.5 py-2 text-left text-sm hover:bg-accent active:bg-accent pointer-fine:py-1.5',
                m.completed && 'text-muted-foreground line-through',
              )}
            >
              {m.title}
            </button>
          ))
        ) : (
          <p className="px-1.5 py-1.5 text-xs text-muted-foreground">{empty}</p>
        )}
      </div>
      <button
        type="button"
        onClick={onClose}
        className="mt-0.5 px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground active:opacity-60"
      >
        Close
      </button>
    </div>
  )
}

// Checklist writes aren't optimistic, so a new item shows as a pending row and a
// row being toggled, renamed or removed swaps its checkbox for a spinner until
// the server's answer is in the list. An item's text does nothing else on a
// tap, so tapping it renames the item.
function Checklist({
  taskId,
  subtasks,
  loading,
  startAdding,
}: {
  taskId: string
  subtasks: Subtask[]
  loading: boolean
  startAdding: boolean
}) {
  const add = useAddSubtask()
  const toggle = useToggleSubtask(taskId)
  const rename = useRenameSubtask(taskId)
  const remove = useDeleteSubtask(taskId)
  // Items on their way to the server. One that fails stays here with its text,
  // and a way to send it again.
  const [adding, setAdding] = useState<{ key: number; title: string; error?: unknown }[]>([])
  const nextKey = useRef(0)
  const [busy, track] = useBusyIds()
  const [editingId, setEditingId] = useState<string | null>(null)
  // New names still on their way to the server, shown in place of the old ones.
  const [renamed, setRenamed] = useState<ReadonlyMap<string, string>>(() => new Map())
  const doneCount = subtasks.filter((s) => s.completed).length
  const list = useLongList(subtasks)

  function addItem(title: string) {
    list.showAll()
    const key = ++nextKey.current
    setAdding((a) => [...a, { key, title }])
    sendItem(key, title)
  }

  function sendItem(key: number, title: string) {
    add.mutateAsync({ taskId, title }).then(
      () => setAdding((a) => a.filter((x) => x.key !== key)),
      (error) => setAdding((a) => a.map((x) => (x.key === key ? { ...x, error } : x))),
    )
  }

  function resendItem(key: number, title: string) {
    setAdding((a) => a.map((x) => (x.key === key ? { key, title } : x)))
    sendItem(key, title)
  }

  function startRename(id: string) {
    // flushSync: see AddRow.
    flushSync(() => setEditingId(id))
  }

  function renameItem(id: string, title: string | null) {
    setEditingId(null)
    if (!title) return
    setRenamed((m) => new Map(m).set(id, title))
    const request = rename.mutateAsync({ id, title }).finally(() =>
      setRenamed((m) => {
        const next = new Map(m)
        next.delete(id)
        return next
      }),
    )
    track(id, request)
  }

  return (
    <div className={sectionCls}>
      <SectionLabel icon={ListChecks} label="Checklist" busy={loading}>
        {subtasks.length > 0 && (
          <ProgressCount done={doneCount} total={subtasks.length} label="checklist items" />
        )}
      </SectionLabel>
      <div className="flex flex-col">
        {list.shown.map((s) => {
          const pending = busy.has(s.id)
          const editing = editingId === s.id
          return (
            <RowMenu
              key={s.id}
              heading={renamed.get(s.id) ?? s.title}
              disabled={editing}
              groups={[
                [
                  {
                    label: s.completed ? 'Uncheck' : 'Check',
                    icon: s.completed ? <Circle /> : <CircleCheck />,
                    disabled: pending,
                    onSelect: () => track(s.id, toggle.mutateAsync({ id: s.id, completed: !s.completed })),
                  },
                  {
                    label: 'Rename',
                    icon: <Pencil />,
                    disabled: pending,
                    movesFocus: true,
                    onSelect: () => startRename(s.id),
                  },
                ],
                [
                  {
                    label: 'Delete',
                    icon: <Trash2 />,
                    destructive: true,
                    disabled: pending,
                    onSelect: () => track(s.id, remove.mutateAsync({ id: s.id })),
                  },
                ],
              ]}
            >
              {/* items-start and the small top margins: a long item wraps, and its
                  checkbox stays on the first line (18px beside 20px type). */}
              <div className={cn('group flex items-start gap-2.5', listRowCls, rowMenuCls)}>
                {pending ? (
                  <span className="mt-px flex size-[18px] shrink-0 items-center justify-center">
                    <Spinner className="size-3.5 text-muted-foreground" />
                  </span>
                ) : (
                  <TaskCheckbox
                    checked={s.completed}
                    className="mt-px size-[18px] after:size-8"
                    onCheckedChange={(c) => track(s.id, toggle.mutateAsync({ id: s.id, completed: c }))}
                  />
                )}
                {editing ? (
                  <RenameField title={s.title} onDone={(title) => renameItem(s.id, title)} />
                ) : (
                  <button
                    type="button"
                    onClick={() => !pending && startRename(s.id)}
                    aria-label={`Rename ${renamed.get(s.id) ?? s.title}`}
                    dir="auto"
                    className={cn(
                      'min-w-0 flex-1 cursor-text text-left text-sm [overflow-wrap:anywhere] active:opacity-60',
                      (s.completed || pending) && 'text-muted-foreground',
                      s.completed && 'line-through',
                      pending && 'cursor-default',
                    )}
                  >
                    {renamed.get(s.id) ?? s.title}
                  </button>
                )}
                {!pending && !editing && (
                  <button
                    type="button"
                    onClick={() => track(s.id, remove.mutateAsync({ id: s.id }))}
                    className={cn('mt-[3px] text-muted-foreground', rowRemoveCls)}
                    aria-label="Delete subtask"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </RowMenu>
          )
        })}
        {adding.map((a) => (
          <div key={a.key} className={cn('flex items-start gap-2.5', listRowCls)}>
            {a.error ? (
              <button
                type="button"
                onClick={() => resendItem(a.key, a.title)}
                className="mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full text-destructive active:bg-accent"
                aria-label={`Try adding ${a.title} again`}
              >
                <RotateCcw className="size-3.5" />
              </button>
            ) : (
              <span className="mt-px flex size-[18px] shrink-0 items-center justify-center">
                <Spinner className="size-3.5 text-muted-foreground" />
              </span>
            )}
            <span className="min-w-0 flex-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {a.title}
              {!!a.error && <span className="block text-xs text-destructive">{saveFailure(a.error)}</span>}
            </span>
            {!!a.error && (
              <button
                type="button"
                onClick={() => setAdding((all) => all.filter((x) => x.key !== a.key))}
                className="mt-[3px] shrink-0 text-muted-foreground active:opacity-60"
                aria-label={`Forget ${a.title}`}
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        ))}
        {list.hidden && <ShowAll total={subtasks.length} onClick={list.showAll} />}
        <AddRow
          label="Add item"
          placeholder="Add a checklist item…"
          onAdd={addItem}
          startOpen={startAdding}
          inputProps={{ maxLength: TITLE_MAX }}
        />
      </div>
    </div>
  )
}

// Linear-style link attachments: paste one or more URLs, the server resolves
// each page's title + favicon for the preview row; rows open in a new tab.
function TaskLinks({
  taskId,
  links,
  loading,
  startAdding,
}: {
  taskId: string
  links: TaskLink[]
  loading: boolean
  startAdding: boolean
}) {
  const add = useAddTaskLink(taskId)
  const remove = useDeleteTaskLink(taskId)
  // URLs still resolving, and link rows being removed. Tracked per item because
  // a multi-URL paste puts several in flight at once.
  const [adding, trackAdd] = useBusyIds()
  const [removing, trackRemove] = useBusyIds()
  const [invalid, setInvalid] = useState(false)
  const list = useLongList(links)

  function attach(urls: string[]) {
    const fresh = urls.filter((u) => !adding.has(u) && !links.some((l) => l.url === u))
    setInvalid(false)
    list.showAll()
    for (const url of fresh) trackAdd(url, add.mutateAsync({ url }))
  }

  return (
    <div className={sectionCls}>
      <SectionLabel icon={Link2} label="Links" busy={loading} />
      <div className="flex flex-col">
        {list.shown.map((l) => (
          <LinkRow
            key={l.id}
            link={l}
            busy={removing.has(l.id)}
            onRemove={() => trackRemove(l.id, remove.mutateAsync({ id: l.id }))}
          />
        ))}
        {[...adding].map((url) => (
          <div key={url} className={cn('flex min-w-0 items-center gap-2.5', listRowCls)}>
            <Spinner className="text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {linkTitleFallback(url)}
            </span>
          </div>
        ))}
        {list.hidden && <ShowAll total={links.length} onClick={list.showAll} />}
        <AddRow
          label="Add link"
          placeholder="Paste or type a link…"
          startOpen={startAdding}
          onAdd={(text) => {
            const urls = extractUrls(text)
            if (!urls.length) {
              setInvalid(true)
              return false
            }
            attach(urls)
          }}
          inputProps={{
            // The URL keyboard, and no capital on "Github.com".
            inputMode: 'url',
            autoCapitalize: 'none',
            autoCorrect: 'off',
            spellCheck: false,
            onChange: () => setInvalid(false),
            onPaste: (e) => {
              // Attach instantly when the clipboard is nothing but URLs.
              const pasted = e.clipboardData.getData('text')
              const parts = pasted.split(/[\s,]+/).filter(Boolean)
              if (parts.length && parts.every((p) => normalizeUrl(p))) {
                e.preventDefault()
                attach(extractUrls(pasted))
              }
            },
          }}
        />
      </div>
      {invalid && <p className="mt-1 text-xs text-destructive">That doesn't look like a URL.</p>}
      {add.isError && <p className="mt-1 text-xs text-destructive">{saveFailure(add.error)}</p>}
    </div>
  )
}

function LinkRow({ link, busy, onRemove }: { link: TaskLink; busy: boolean; onRemove: () => void }) {
  return (
    <RowMenu
      heading={link.title}
      groups={[
        [
          { label: 'Open link', icon: <ExternalLink />, href: link.url, onSelect: () => {} },
          {
            label: 'Copy link',
            icon: <Copy />,
            onSelect: () => void navigator.clipboard.writeText(link.url).catch(() => {}),
          },
        ],
        [{ label: 'Remove', icon: <Trash2 />, destructive: true, disabled: busy, onSelect: onRemove }],
      ]}
    >
      <div className={cn('group flex min-w-0 items-center gap-2.5', listRowCls, rowMenuCls, busy && 'opacity-60')}>
        <LinkFavicon link={link} className="size-4" />
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          title={link.url}
          className="flex min-w-0 flex-1 items-baseline gap-2"
        >
          <span dir="auto" className="min-w-0 truncate text-sm group-hover:underline">
            {link.title}
          </span>
          {/* Never more than a share of the row, so a long host leaves the title room. */}
          <span className="hidden max-w-[40%] shrink-0 truncate text-[11px] text-muted-foreground sm:inline">
            {linkHost(link.url)}
          </span>
        </a>
        {busy ? (
          <Spinner className="size-3.5 text-muted-foreground" />
        ) : (
          <button
            type="button"
            onClick={onRemove}
            className={cn('text-muted-foreground', rowRemoveCls)}
            aria-label={`Remove link ${link.title}`}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </RowMenu>
  )
}

// A row in one of the edit-only lists, with its actions on right-click (or a
// long press). On a phone that's the only way to the ones behind hover-only
// buttons. Give the row `rowMenuCls` so it stays lit while the menu is open.
// `disabled` leaves right-click to the browser while the row's title is a
// field, for its copy and paste.
function RowMenu({
  heading,
  groups,
  disabled = false,
  children,
}: {
  heading: string
  groups: MenuAction[][]
  disabled?: boolean
  children: React.ReactElement
}) {
  return (
    <PressMenu title={heading} heading={heading} groups={groups} disabled={disabled}>
      {children}
    </PressMenu>
  )
}

// The lit background gets a little room on each side, without moving the row.
const rowMenuCls = '-mx-1.5 rounded-md px-1.5 data-open:bg-accent'

// A list row, a little taller on a phone so it's easier to hit.
const listRowCls = 'py-1.5 pointer-fine:py-1'

// A row's ✕ (remove, detach) shows on hover. A touch screen can't hover, so
// there it's gone and the row's long-press menu has the action: the old
// see-through ✕ was still there to hit by accident.
const rowRemoveCls =
  'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden'

// The "+ Add …" line at the end of a list, as a button and as a field. It's the
// same box both ways, so nothing moves when it opens.
const addRowCls = '-mx-1.5 flex h-8 items-center gap-2 rounded-md px-1.5 pointer-fine:h-7'
const addRowBtnCls =
  'text-left text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground active:bg-accent'

// A small text button at the right end of a list's heading.
const labelActionCls =
  '-my-1 -mr-1.5 inline-flex h-8 items-center rounded-md px-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent'

// Each block after the title gets a dashed rule on top (the list's divider
// style), so the form reads as distinct sections.
const sectionCls = 'border-t border-dashed border-border py-3'

// The bottom padding clears the iPhone home indicator.
// pb-safe-footer: clears the home indicator, but not while the keyboard is up.
const footerCls = 'border-t border-border px-4 pt-3 pb-safe-footer sm:px-5'

// The after: overlay grows these 32px buttons to a 44px touch target.
const iconBtnCls =
  'relative flex size-8 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1.5 hover:bg-accent hover:text-foreground active:bg-accent'

// Detail chips share one shape: outlined while unset, filled once they hold a
// value, so what's been set reads at a glance.
const chipCls = (active: boolean) =>
  cn(
    'inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
    active
      ? 'border-transparent bg-accent text-foreground'
      : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent disabled:bg-transparent',
  )
