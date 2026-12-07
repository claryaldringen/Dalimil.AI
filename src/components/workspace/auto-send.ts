import {
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from "ai";

/**
 * Whether the chat should send the conversation back to the server without
 * the user typing: after the user answered an approval card, or after the
 * browser answered a client tool (e.g. the location).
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
