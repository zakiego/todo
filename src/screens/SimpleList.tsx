import { useMemo, useState } from 'react'
import { CircleCheck, Plus } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { TaskList } from '@/components/TaskList'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useCreateTask, useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { withGrace } from '@/lib/recently-completed'
import { TITLE_MAX } from '@/lib/constants'

const isOpen = (t: { completed: boolean; status: string }) => !t.completed && t.status !== 'cancelled'

// The Simple interface's one screen: a field to add a to-do over every open
// to-do, in the app's usual order (what's late or due first). A ticked row
// stays for its check and then folds away, as on Today. A new to-do has no
// date and no project: it's a line on a list, and the editor has the rest.
export function SimpleList() {
  const { tasks, isLoading } = useTasks()
  const recent = useRecentlyCompleted()
  const { list, leaving } = useMemo(() => withGrace(tasks, isOpen, recent), [tasks, recent])
  const create = useCreateTask()
  const [title, setTitle] = useState('')

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const text = title.trim()
    if (!text) return
    create.mutate({ title: text, projectId: null })
    setTitle('')
  }

  return (
    <div>
      <h1 className="sr-only">To-do</h1>
      <form onSubmit={add} className="mb-4">
        <InputGroup className="h-11">
          <InputGroupAddon>
            <Plus />
          </InputGroupAddon>
          <InputGroupInput
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            placeholder="Add a to-do"
            aria-label="Add a to-do"
            enterKeyHint="done"
            autoComplete="off"
          />
        </InputGroup>
      </form>
      {list.length > 0 ? (
        <TaskList tasks={list} mode="none" showProject={false} leaving={leaving} />
      ) : (
        !isLoading && <EmptyState icon={CircleCheck} title="Nothing to do" description="Add a to-do above." />
      )}
    </div>
  )
}
