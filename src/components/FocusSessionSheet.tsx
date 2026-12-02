import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { BottomSheet } from '@/components/BottomSheet'
import { FocusTaskChip, FocusTaskPicker } from '@/components/FocusTaskPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTasks } from '@/hooks/queries'
import { useFocusActions } from '@/hooks/useFocusActions'
import { useFocusNotes } from '@/hooks/useFocusNotes'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { FOCUS_NOTES_MAX } from '@/lib/constants'
import { formatDayShort, toISODate } from '@/lib/date'
import { focusTitles, formatDuration, timerSetFor } from '@/lib/focus'
import type { FocusSession } from '@/lib/types'

const RANGE = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' })
/** The longest a session can be set to run. */
const MAX_MINUTES = 24 * 60

// One finished session, to put right: its notes, what it was for, and how
// long it ran (a timer left going all afternoon becomes the 45 minutes it
// really was). A Timer run has only its name and notes to put right. Delete hides
// it at once behind an Undo. A sheet on a phone, a dialog on desktop.
export function FocusSessionSheet({
  session,
  open,
  onOpenChange,
}: {
  session: FocusSession | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const desktop = useIsDesktop()
  const body = session && <Body session={session} close={() => onOpenChange(false)} />
  const title = session?.kind === 'timer' ? 'Timer' : 'Focus session'
  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="gap-0 p-0 sm:max-w-md">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {body}
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={title}>
      {open && body}
    </BottomSheet>
  )
}

function Body({ session, close }: { session: FocusSession; close: () => void }) {
  const actions = useFocusActions()
  const { tasks } = useTasks()
  const notes = useFocusNotes(session)
  // Whole minutes, as typed; only a change goes out.
  const initial = Math.round(session.focusedSeconds / 60)
  const [minutes, setMinutes] = useState(String(initial))
  const titles = focusTitles(session, (id) => tasks.find((t) => t.id === id)?.title)

  function saveLength() {
    const n = Math.round(Number(minutes))
    if (!Number.isFinite(n) || n < 0 || n > MAX_MINUTES) {
      setMinutes(String(initial))
      return
    }
    if (n !== initial) actions.setDuration(session, n * 60)
  }

  return (
    <div className="flex flex-col gap-5 px-4 pb-2 pt-1 md:p-6">
      <p className="num text-[13px] font-medium text-muted-foreground">
        {formatDayShort(toISODate(new Date(session.startedAt)))} ·{' '}
        {RANGE.formatRange(session.startedAt, session.endedAt ?? session.startedAt)}
      </p>

      {session.kind === 'timer' ? (
        <div className="-mt-2 flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-[15px] font-medium">{session.label || 'Timer'}</p>
          <p className="num shrink-0 text-[13px] text-muted-foreground">
            Ran {formatDuration(session.focusedSeconds)} · {timerSetFor(session)}
          </p>
        </div>
      ) : (
        <>
          <FocusTaskPicker
            taskIds={session.tasks.map((t) => t.id)}
            label={session.label}
            onPick={(taskIds, label) => actions.setTasks(session, taskIds, label)}
          >
            <FocusTaskChip
              titles={titles}
              onTasks={session.tasks.length > 0}
              placeholder="No task"
              className="-mt-2 self-start"
            />
          </FocusTaskPicker>

          <label className="flex items-center gap-3">
            <span className="flex-1 text-[15px] md:text-sm">Focused for</span>
            <Input
              type="number"
              inputMode="numeric"
              enterKeyHint="done"
              min={0}
              max={MAX_MINUTES}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              onBlur={saveLength}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              className="num w-24 text-right"
            />
            <span className="text-sm text-muted-foreground">min</span>
          </label>
        </>
      )}

      <Textarea
        value={notes.text}
        onChange={(e) => notes.setText(e.target.value)}
        onBlur={notes.save}
        placeholder="Notes: what got done, what's next"
        aria-label="Notes"
        dir="auto"
        maxLength={FOCUS_NOTES_MAX}
        className="max-h-[45dvh] min-h-24"
      />

      <Button
        variant="ghost"
        className="self-start text-destructive hover:text-destructive"
        onClick={() => {
          close()
          actions.remove(session)
        }}
      >
        <Trash2 className="size-4" />
        Delete session
      </Button>
    </div>
  )
}
