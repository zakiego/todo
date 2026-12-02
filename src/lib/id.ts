// Prefixed, URL-safe ids (e.g. task_a1b2…), readable in URLs, logs, and MCP.
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
}
