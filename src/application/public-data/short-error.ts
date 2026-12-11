const MAX_ERROR_CHARS = 200;

/**
 * The error as the model and the user get it: a short message as it is, a
 * long technical one (e.g. a failed SQL query) only in the server log under
 * `logTag`.
 */
export function shortError(logTag: string, source: string, e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (message.length <= MAX_ERROR_CHARS) return message;
  console.error(`${logTag} ${source} failed:`, e);
  return "Technická chyba – podrobnosti jsou v logu serveru.";
}
