import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  deleteFocusMutation,
  focusCommandMutation,
  runMutation,
  startFocusMutation,
  updateFocusMutation,
  type FocusStartVars,
  type FocusUpdateVars,
} from '@/hooks/queries'
import { unlockAudio } from '@/lib/chime'
import { focusCollection, taskCollection } from '@/lib/collections'
import { nextPhase, wholeSecond } from '@/lib/focus'
import type { FocusCommandType, FocusRhythm } from '@/lib/focus'
import { getFocusPrefs } from '@/lib/focus-prefs'
import { newId } from '@/lib/id'
import { hideTasks, unhideTasks } from '@/lib/pending-deletes'
import type { FocusMode, FocusSession, Task } from '@/lib/types'

// The Focus timer's taps. Each is optimistic and costs one request, and each
// command carries the moment it was tapped, floored to the second the server
// stores. Cancel and delete hide the session at once and only reach the server
// when their toast closes.
//
// Like useTaskActions, the writes run through the QueryClient rather than a
// component's useMutation: a delete behind an Undo toast goes out after the
// screen that started it may be gone.
export function useFocusActions() {
  const qc = useQueryClient()
  return useMemo(() => {
    // A failed write already rolled back and raised its Retry toast (router.tsx).
    const quietly = (write: Promise<void>) => void write.catch(() => {})
    const command = (s: FocusSession, type: FocusCommandType) =>
      quietly(runMutation(qc, focusCommandMutation, { id: s.id, type, at: wholeSecond(Date.now()) }))
    const update = (vars: FocusUpdateVars) => quietly(runMutation(qc, updateFocusMutation, vars))

    // Undo is only forgetting the id (src/lib/pending-deletes.ts). A live
    // session keeps running on the server meanwhile, so Undo puts it back as
    // if nothing had happened.
    const removeWithUndo = (s: FocusSession, message: string) => {
      hideTasks([s.id])
      let settled = false
      const send = () => {
        if (settled) return
        settled = true
        void runMutation(qc, deleteFocusMutation, { id: s.id })
          .catch(() => {})
          .finally(() => unhideTasks([s.id]))
      }
      toast(message, {
        action: {
          label: 'Undo',
          onClick: () => {
            settled = true
            unhideTasks([s.id])
          },
        },
        onDismiss: send,
        onAutoClose: send,
      })
    }

    /** Start a session, now unless `startedAt` says otherwise. Ends whatever was live. Returns its id. */
    const start = (input: Omit<FocusStartVars, 'id' | 'startedAt'> & { startedAt?: number }): string => {
      const id = newId('focus')
      const startedAt = wholeSecond(input.startedAt ?? Date.now())
      quietly(runMutation(qc, startFocusMutation, { ...input, id, startedAt }))
      return id
    }

    return {
      start,
      /**
       * The break a finished focus earns: short, or long every so often.
       * `pomodoros` counts today's, the one just finished included.
       */
      startBreak(rhythm: FocusRhythm, pomodoros: number, startedAt?: number) {
        const phase = nextPhase('focus', pomodoros, rhythm)
        return start({
          kind: 'break',
          mode: 'timer',
          plannedSeconds: phase.seconds,
          taskIds: [],
          label: phase.label,
          startedAt,
        })
      },
      /**
       * Back to work after a break, on whatever the last focus session was for:
       * its tasks that are still open, or its words.
       */
      startFocus(prefs: FocusRhythm & { mode: FocusMode }, last?: Pick<FocusSession, 'tasks' | 'label'>) {
        return start({
          kind: 'focus',
          mode: prefs.mode,
          plannedSeconds: prefs.mode === 'timer' ? prefs.focusMinutes * 60 : null,
          taskIds: (last?.tasks ?? []).map((t) => t.id).filter((id) => taskCollection.get(id)?.completed === false),
          label: last?.label ?? '',
        })
      },
      pause: (s: FocusSession) => command(s, 'pause'),
      resume: (s: FocusSession) => command(s, 'resume'),
      stop: (s: FocusSession) => command(s, 'end'),
      /** Five more minutes of a break. */
      extend: (s: FocusSession) => command(s, 'extend'),
      /** The first minute's way out: no record of a session that barely began. */
      cancel: (s: FocusSession) => removeWithUndo(s, 'Session cancelled'),
      remove: (s: FocusSession) => removeWithUndo(s, 'Session deleted'),
      setNotes(s: FocusSession, notes: string) {
        if (notes !== s.notes) update({ id: s.id, notes })
      },
      /** Put the session on these tasks, or with none on a free label (or nothing). */
      setTasks(s: FocusSession, taskIds: string[], label = '') {
        if (taskIds.length) {
          const same = taskIds.length === s.tasks.length && taskIds.every((id, i) => id === s.tasks[i].id)
          if (!same) update({ id: s.id, taskIds })
        } else if (s.tasks.length || label !== s.label) {
          update({ id: s.id, taskIds: [], label })
        }
      },
      /** How long an ended session ran, for a timer left running by mistake. */
      setDuration(s: FocusSession, seconds: number) {
        if (seconds !== s.focusedSeconds) update({ id: s.id, focusedSeconds: seconds })
      },
    }
  }, [qc])
}

export type FocusActions = ReturnType<typeof useFocusActions>

/**
 * "Focus" in a task's menus: start a session on it with this device's timer
 * settings (which starts the task too, if it's open), then go to the timer.
 * It waits for the sessions to load first, so a session already live on
 * another device is ended with its time, not missed.
 */
export function useFocusOnTask() {
  const actions = useFocusActions()
  const navigate = useNavigate()
  return useCallback(
    (task: Task) => {
      // Inside the tap, as iOS wants, for the chime at the end.
      unlockAudio()
      void (async () => {
        if (!focusCollection.isReady()) await focusCollection.preload().catch(() => {})
        const prefs = getFocusPrefs()
        actions.start({
          kind: 'focus',
          mode: prefs.mode,
          plannedSeconds: prefs.mode === 'timer' ? prefs.focusMinutes * 60 : null,
          taskIds: [task.id],
          label: '',
        })
        void navigate({ to: '/focus' })
      })()
    },
    [actions, navigate],
  )
}
