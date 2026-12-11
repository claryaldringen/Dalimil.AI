/**
 * Whether a reader's error says the year's data is not published – not yet,
 * or not for that year at all: nothing for the year, not an outage. The
 * infrastructure's errors carry the HTTP status (404) and are duck-typed
 * here, as the application does not import them.
 */
export function isNotPublished(e: unknown): boolean {
  return (e as { status?: unknown } | null)?.status === 404;
}
