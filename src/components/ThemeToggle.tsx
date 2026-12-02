import type { ComponentProps } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { setTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

// Compact light/dark toggle. Reads the live state from the <html> class (set
// before paint by the init script), so no hydration flicker.
// Spreads the rest so a TooltipTrigger can wrap it.
export function ThemeToggle({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      variant="ghost"
      size="icon"
      aria-label="Toggle theme"
      className={cn('text-muted-foreground', className)}
      onClick={() => {
        const isDark = document.documentElement.classList.contains('dark')
        setTheme(isDark ? 'light' : 'dark')
      }}
    >
      <Sun className="size-4 dark:hidden" />
      <Moon className="hidden size-4 dark:block" />
    </Button>
  )
}
