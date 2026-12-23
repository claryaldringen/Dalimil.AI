import { TURN_RUNNING_CODE } from "@/lib/turn-running";
import {
  isPaymentRequired,
  PAYMENT_REQUIRED_CODE,
  type PaymentRequired,
} from "@/lib/chronicle-chat";

export const CHAT_ERROR_FALLBACK =
  "Odpověď se nepodařilo dokončit. Zkontrolujte připojení a zkuste to znovu.";

/** The page waited for Dalimil's answer but could not load it. */
export const CHAT_LOAD_FAILED =
  "Dalimilovu odpověď se nepodařilo načíst. Zkontrolujte připojení a zkuste to znovu.";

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

/**
 * The payment a message was refused for: the chronicle chat's 402 (the
 * transport passes its JSON body as the message), or null for any other error.
 */
export function paymentRequiredOf(error: Error): PaymentRequired | null {
  try {
    const body = JSON.parse(error.message) as {
      code?: unknown;
      reason?: unknown;
      priceHaler?: unknown;
    };
    if (body?.code !== PAYMENT_REQUIRED_CODE) return null;
    const payment = {
      paymentRequired: true,
      reason: body.reason,
      priceHaler: body.priceHaler,
    };
    return isPaymentRequired(payment) ? payment : null;
  } catch {
    return null;
  }
}

/**
 * The page lost the answer, but Dalimil's turn may run on on the server: the
 * server was still answering the previous message (its 409), or the
 * connection dropped (browsers fail fetch with a TypeError: "Failed to
 * fetch", "network error", "NetworkError…", Safari's "Load failed"). Then the
 * page waits for the turn instead of showing the error.
 */
export function turnMayRunOn(error: Error): boolean {
  if (error instanceof TypeError) {
    return /fetch|network|load failed/i.test(error.message);
  }
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return body?.code === TURN_RUNNING_CODE;
  } catch {
    return false;
  }
}
