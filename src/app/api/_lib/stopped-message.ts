/**
 * The message the Stop button was pressed for, from the body of a chat's
 * `stop` request (`{ messageId }`); undefined when it names none. Its turn
 * may not have begun yet when the Stop comes.
 */
export async function stoppedMessageId(
  request: Request,
): Promise<string | undefined> {
  try {
    const body = (await request.json()) as { messageId?: unknown };
    return typeof body?.messageId === "string" && body.messageId
      ? body.messageId
      : undefined;
  } catch {
    return undefined;
  }
}
