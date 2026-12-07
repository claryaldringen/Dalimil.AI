export const CHAT_ERROR_FALLBACK =
  "Odpověď se nepodařilo dokončit. Zkontrolujte připojení a zkuste to znovu.";

/**
 * Text for a failed chat turn. The transport passes the server's JSON body
 * (`{ error }`) as the message; a broken stream carries Dalimil's apology.
 * Anything else (network errors) is technical English and gets a fallback.
 */
export function chatErrorText(error: Error): string {
  try {
    const body = JSON.parse(error.message) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error;
  } catch {
    if (error.message.startsWith("Omlouvám se")) return error.message;
  }
  return CHAT_ERROR_FALLBACK;
}
