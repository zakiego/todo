import { useSyncExternalStore } from 'react'
import { isSidebarCollapsed, subscribeSidebar } from '@/lib/sidebar'

/** Whether the desktop sidebar is folded to its icon rail. Change it with setSidebarCollapsed. */
export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribeSidebar, isSidebarCollapsed, () => false)
}
