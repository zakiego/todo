import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  deleteRuleMutation,
  deleteTaskMutation,
  deleteTasksMutation,
  runMutation,
  setParentMutation,
  setStatusMutation,
  updateTaskMutation,
  updateTasksMutation,
  type SetParentVars,
  type SetStatusVars,
} from '@/hooks/queries'
import { relativeDayLabel, relativeWeekLabel } from '@/lib/date'
import { haptic } from '@/lib/haptics'
import { markArriving } from '@/lib/arriving-rows'
import { getPendingDeletes, hideTasks, unhideTasks } from '@/lib/pending-deletes'
import { hideRule, unhideRule } from '@/lib/pending-rule-deletes'
import { forgetCompleted, getCompleted, markCompleted } from '@/lib/recently-completed'
import type { DueValue } from '@/components/DatePicker'
import type { Priority, Task } from '@/lib/types'
import type { TaskUpdateInput } from '@/server/services/tasks'

// The quick edits a task row offers, each one optimistic. Complete, cancel,
// reschedule and move raise a toast whose Undo puts the previous fields back.
// Delete hides the row at once and only reaches the server when its toast
// closes (src/lib/pending-deletes.ts). Stopping a repeat works the same way
// (src/lib/pending-rule-deletes.ts).
//
// The writes run through the QueryClient rather than a component's
// useMutation: an Undo or a delayed delete often fires after the row that
// started it has unmounted.
export function useTaskActions() {
  const qc = useQueryClient()
  return useMemo(() => {
    const setStatus = (vars: SetStatusVars) => runMutation(qc, setStatusMutation, vars)
    const update = (vars: TaskUpdateInput) => runMutation(qc, updateTaskMutation, vars)
    const updateMany = (patches: TaskUpdateInput[]) => runMutation(qc, updateTasksMutation, patches)
    const setParent = (vars: SetParentVars) => runMutation(qc, setParentMutation, vars)
    // A failed write already rolled back and raised its own toast (router.tsx),
    // so its Undo has nothing left to undo.
    const withUndo = (message: string, write: Promise<void>, undo: () => void) => {
      const id = toast(message, { action: { label: 'Undo', onClick: undo } })
      write.catch(() => toast.dismiss(id))
    }
    const quietly = (write: Promise<void>) => void write.catch(() => {})
    // An Undo that brings back a row that had already folded away plays it
    // back in (lib/arriving-rows.ts). One still on screen, inside its grace or
    // mid-fold, just stays.
    const undeleted = (ids: string[]) => markArriving(ids.filter((id) => getPendingDeletes().has(id)))
    const uncompleted = (ids: string[]) => markArriving(ids.filter((id) => !getCompleted().has(id)))

    return {
      toggle(task: Task, completed: boolean) {
        if (!completed) {
          forgetCompleted(task.id)
          quietly(setStatus({ id: task.id, status: 'open' }))
          return
        }
        // The row stays a moment with its check showing before it goes.
        markCompleted(task.id, task.status)
        haptic()
        withUndo('Completed', setStatus({ id: task.id, status: 'done' }), () => {
          uncompleted([task.id])
          forgetCompleted(task.id)
          quietly(setStatus({ id: task.id, status: task.status, reason: task.cancelReason }))
        })
      },

      // Start or stop the task you're working on. Silent like setPriority: the
      // row stays put and the same menu reverts it.
      setInProgress(task: Task, inProgress: boolean) {
        quietly(setStatus({ id: task.id, status: inProgress ? 'in_progress' : 'open' }))
      },

      cancel(task: Task, reason: string | null = null) {
        withUndo('Task cancelled', setStatus({ id: task.id, status: 'cancelled', reason }), () =>
          quietly(setStatus({ id: task.id, status: task.status, reason: task.cancelReason })),
        )
      },

      reschedule(task: Task, due: DueValue) {
        if (due.date === task.dueDate && due.week === task.dueWeek) return
        const label = dueLabel(due)
        withUndo(
          label ? `Moved to ${label}` : 'Date removed',
          update({ id: task.id, dueDate: due.date, dueWeek: due.week }),
          () => quietly(update({ id: task.id, dueDate: task.dueDate, dueTime: task.dueTime, dueWeek: task.dueWeek })),
        )
      },

      move(task: Task, projectId: string | null, projectName: string) {
        if (projectId === task.projectId) return
        withUndo(`Moved to ${projectName}`, update({ id: task.id, projectId }), () =>
          quietly(update({ id: task.id, projectId: task.projectId })),
        )
      },

      // Attach a task under another as its sub-task. Attaching also pulls the
      // task into the parent's project, so the Undo puts both back.
      nest(task: Task, parent: Task) {
        if (task.parentId === parent.id) return
        withUndo(
          `Sub-task of ${parent.title}`,
          setParent({ id: task.id, parentId: parent.id, projectId: parent.projectId }),
          () => quietly(setParent({ id: task.id, parentId: task.parentId, projectId: task.projectId })),
        )
      },

      // One request for the lot, and one Undo that puts every old date back.
      rescheduleMany(tasks: Task[], due: DueValue) {
        const moving = tasks.filter((t) => t.dueDate !== due.date || t.dueWeek !== due.week)
        if (!moving.length) return
        const count = `${moving.length} task${moving.length === 1 ? '' : 's'}`
        const label = dueLabel(due)
        withUndo(
          label ? `${count} moved to ${label}` : `${count} unscheduled`,
          updateMany(moving.map((t) => ({ id: t.id, dueDate: due.date, dueWeek: due.week }))),
          () =>
            quietly(
              updateMany(
                moving.map((t) => ({ id: t.id, dueDate: t.dueDate, dueTime: t.dueTime, dueWeek: t.dueWeek })),
              ),
            ),
        )
      },

      completeMany(tasks: Task[], completed = true) {
        const changing = tasks.filter((t) => t.completed !== completed)
        if (!changing.length) return
        if (completed) for (const t of changing) markCompleted(t.id, t.status)
        const count = `${changing.length} task${changing.length === 1 ? '' : 's'}`
        withUndo(
          `${count} ${completed ? 'completed' : 'reopened'}`,
          updateMany(changing.map((t) => ({ id: t.id, completed }))),
          () => {
            if (completed) uncompleted(changing.map((t) => t.id))
            for (const t of changing) forgetCompleted(t.id)
            // Each row goes back to the status it actually had, not a blanket
            // open/done: an undone bulk complete restores an in-progress task as
            // in progress, and a cancelled one as cancelled.
            quietly(
              updateMany(changing.map((t) => ({ id: t.id, status: t.status, cancelReason: t.cancelReason }))),
            )
          },
        )
      },

      moveMany(tasks: Task[], projectId: string | null, projectName: string) {
        const moving = tasks.filter((t) => t.projectId !== projectId && !t.parentId)
        if (!moving.length) return
        const count = `${moving.length} task${moving.length === 1 ? '' : 's'}`
        withUndo(`${count} moved to ${projectName}`, updateMany(moving.map((t) => ({ id: t.id, projectId }))), () =>
          quietly(updateMany(moving.map((t) => ({ id: t.id, projectId: t.projectId })))),
        )
      },

      removeMany(tasks: Task[]) {
        const ids = tasks.map((t) => t.id)
        if (!ids.length) return
        // Folded away like a ticked row, unless one has sub-tasks: they move up
        // to the top level when it goes, which would jump mid-fold.
        hideTasks(ids, { fold: tasks.every((t) => t.childTotal === 0) })
        let settled = false
        const send = () => {
          if (settled) return
          settled = true
          void runMutation(qc, deleteTasksMutation, ids)
            .catch(() => {})
            .finally(() => unhideTasks(ids))
        }
        toast(`${ids.length} task${ids.length === 1 ? '' : 's'} deleted`, {
          action: {
            label: 'Undo',
            onClick: () => {
              settled = true
              undeleted(ids)
              unhideTasks(ids)
            },
          },
          onDismiss: send,
          onAutoClose: send,
        })
      },

      setPriority(task: Task, priority: Priority) {
        if (priority !== task.priority) quietly(update({ id: task.id, priority }))
      },

      remove(task: Task) {
        hideTasks([task.id], { fold: task.childTotal === 0 })
        let settled = false
        const send = () => {
          if (settled) return
          settled = true
          // Unhidden either way: once deleted there's no row left to show, and a
          // failed delete rolls back into view next to its Retry toast.
          void runMutation(qc, deleteTaskMutation, { id: task.id })
            .catch(() => {})
            .finally(() => unhideTasks([task.id]))
        }
        toast('Task deleted', {
          action: {
            label: 'Undo',
            onClick: () => {
              settled = true
              undeleted([task.id])
              unhideTasks([task.id])
            },
          },
          onDismiss: send,
          onAutoClose: send,
        })
      },

      // Delete the rule that made this task. The task stays, and so does every
      // other one the rule already made; only the next ones won't come.
      stopRepeating(task: Task) {
        const ruleId = task.recurringId
        if (!ruleId) return
        hideRule(ruleId)
        let settled = false
        const send = () => {
          if (settled) return
          settled = true
          // Only a failure brings the repeat back, next to its Retry toast. Once
          // the rule is gone its id stays hidden, so a late write that still
          // carries it can't show the repeat again. Rule ids are never reused.
          void runMutation(qc, deleteRuleMutation, { id: ruleId }).catch(() => unhideRule(ruleId))
        }
        toast('Stopped repeating', {
          action: {
            label: 'Undo',
            onClick: () => {
              settled = true
              unhideRule(ruleId)
            },
          },
          onDismiss: send,
          onAutoClose: send,
        })
      },
    }
  }, [qc])
}

// What a pick moved the task to: "Today", "This week", "Sun, Jul 27", or
// nothing at all when the pick cleared the date.
function dueLabel(due: DueValue): string {
  if (due.date) return relativeDayLabel(due.date)
  if (due.week) return relativeWeekLabel(due.week)
  return ''
}

export type TaskActions = ReturnType<typeof useTaskActions>
