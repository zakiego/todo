import { createFileRoute } from '@tanstack/react-router'
import { Tokens } from '@/screens/Tokens'

// /settings/tokens, beside Settings rather than inside it (the trailing _ keeps
// it out of /settings's layout).
export const Route = createFileRoute('/_app/settings_/tokens')({
  component: Tokens,
})
