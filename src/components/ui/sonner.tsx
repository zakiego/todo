import type * as React from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"

import { useResolvedTheme } from "@/hooks/useResolvedTheme"

// shadcn's sonner wrapper, minus next-themes: the theme comes from the `.dark`
// class on <html>. Colors map onto the popover tokens, so a toast looks like the
// app's menus in both themes. The rest of the dressing (radius, shadow, font,
// the action button) is the `.toaster` block in app.css, because sonner's own
// stylesheet is injected unlayered and outranks any class we'd put here.
function Toaster({ ...props }: ToasterProps) {
  const theme = useResolvedTheme()
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
