/**
 * `code` of the 409 a chat answers while Dalimil is still answering the
 * previous message: the page waits for that turn instead of failing.
 */
export const TURN_RUNNING_CODE = "turn-running";

/**
 * What a chat's Stop did (`{ stopped }` of its `stop` endpoint):
 * - `turn`: stopped the running turn;
 * - `early`: nothing runs yet; the named message's turn begins stopped once
 *   its request comes (and keeps the message);
 * - `other-turn`: another message's turn runs and goes on; the named message
 *   gets refused (409), so its page puts it back into the box. Should that
 *   turn end before the message's request comes, its turn begins stopped;
 * - `none`: nothing to stop.
 */
export type StopOutcome = "turn" | "early" | "other-turn" | "none";

/**
 * How long a Stop that came before its message's turn waits for that turn
 * (`early`): a turn of the message begun within this time begins stopped.
 */
export const PENDING_STOP_MS = 10_000;
