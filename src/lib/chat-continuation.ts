import {
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from "ai";

/**
 * Whether the last assistant message carries an answer the server has not
 * acted on yet: the user answered an approval card, or the browser answered
 * a client tool (e.g. the location). The chat client then sends the
 * conversation back without the user typing; the server accepts an
 * assistant message from the client only in this state.
 *
 * The SDK's own check would also continue a turn whose last step was a
 * server tool (e.g. one stopped at the step limit), which repeats paid turns
 * on its own — so only steps with a client tool count.
 */
export function shouldSendAutomatically(
  messages: UIMessage[],
  clientTools: readonly string[],
): boolean {
  if (lastAssistantMessageIsCompleteWithApprovalResponses({ messages })) {
    return true;
  }
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant") return false;
  const lastStepStart = last.parts.findLastIndex(
    (p) => p.type === "step-start",
  );
  const hasClientTool = last.parts
    .slice(lastStepStart + 1)
    .some((p) => isToolUIPart(p) && clientTools.includes(getToolName(p)));
  return (
    hasClientTool && lastAssistantMessageIsCompleteWithToolCalls({ messages })
  );
}
