import { createFileRoute } from '@tanstack/react-router'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { SimpleList } from '@/screens/SimpleList'
import { Today } from '@/screens/Today'

export const Route = createFileRoute('/_app/')({
  component: Home,
})

// The Simple interface's whole app is one list; Standard opens on Today.
function Home() {
  return useSimpleInterface() ? <SimpleList /> : <Today />
}
