import { ogImage } from "@/lib/og"
import { headline } from "@/lib/shared"

// Exported as out/og/home.png. The app already serves its own /og.png.
export const dynamic = "force-static"

export function GET() {
  return ogImage({
    kicker: "by Zakiego",
    title: headline,
    description: "Quick add, a focus timer, notes and an assistant over MCP",
  })
}
