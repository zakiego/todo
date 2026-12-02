import { createFileRoute } from '@tanstack/react-router'
import { useToday } from '@/hooks/useToday'
import { CalendarView } from '@/screens/CalendarView'
import { todayISO } from '@/lib/date'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// The selected day lives in the URL (?day=YYYY-MM-DD) rather than in the
// screen, so the + button can add to it and back/forward keeps it. Today is the
// default and leaves the URL clean.
export const Route = createFileRoute('/_app/calendar')({
  validateSearch: (search: Record<string, unknown>): { day?: string } =>
    typeof search.day === 'string' && ISO_DATE.test(search.day) ? { day: search.day } : {},
  component: CalendarRoute,
})

function CalendarRoute() {
  const { day } = Route.useSearch()
  const navigate = Route.useNavigate()
  const today = useToday()
  return (
    <CalendarView
      selected={day ?? today}
      // Replace, so picking days doesn't pile up history entries to step back
      // through, and keep the scroll where it is: the day list sits under the
      // grid, so jumping back to the top would hide the tasks you just asked for.
      onSelect={(iso) =>
        void navigate({
          search: iso === todayISO() ? {} : { day: iso },
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
