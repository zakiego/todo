// Where an MCP client's first authorize request asks you to allow it
// (`consentPage` in src/lib/mcp-oauth.ts). Signed-in only: Better Auth sends a
// signed-out request to /login first.
import { createFileRoute } from '@tanstack/react-router'
import { ConsentScreen } from '@/screens/Consent'

export const Route = createFileRoute('/consent')({
  component: ConsentScreen,
})
