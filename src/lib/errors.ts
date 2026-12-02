// `fetch` rejects with a TypeError when it can't reach the server at all
// ("Failed to fetch" in Chrome, "Load failed" in Safari). An error the server
// itself returned arrives as a plain Error, and has to surface at once so the
// transaction rolls back and its failure shows.
export const isNetworkError = (e: unknown) => e instanceof TypeError

/**
 * What to tell someone whose save failed, for a line beside the form. Only a
 * connection that failed is blamed on the connection. A limit the server states
 * in words is passed on; a failed validation arrives as a dump of JSON, which isn't.
 */
export function saveFailure(e: unknown): string {
  if (isNetworkError(e)) return "Couldn't save. Check your connection and try again."
  const message = e instanceof Error ? e.message : ''
  return message && message.length < 120 && !/^[[{]/.test(message) ? message : "Couldn't save. The server turned it down."
}
